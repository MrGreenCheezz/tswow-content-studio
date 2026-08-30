import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";

const fixtureRoot = mkdtempSync(join(tmpdir(), "studio-b05-plan-"));
const install = join(fixtureRoot, "install");
const wotlk = join(install, "bin", "scripts", "wow", "wotlk");
const std = join(wotlk, "std");
mkdirSync(join(install, "modules"), { recursive: true });
mkdirSync(std, { recursive: true });
writeFileSync(
    join(wotlk, "wotlk.d.ts"),
    [
        "export declare const std: {",
        "    ProbeRegistry: ProbeRegistryClass;",
        "};",
        "",
    ].join("\n"),
    "utf8",
);
writeFileSync(
    join(std, "probe.d.ts"),
    [
        "export declare class RefStatic<T, U> {}",
        "export declare class Spell {}",
        "export declare class ItemTemplate {}",
        "export declare class CreatureTemplate {}",
        "export declare class GameObjectTemplate {}",
        "export declare class ArraySystem<T> {}",
        "export declare class ProbeEntity {",
        "    get Spell(): RefStatic<ProbeEntity, Spell>;",
        "    get Reward(): RefStatic<ProbeEntity, ItemTemplate>;",
        "    get Objects(): ProbeObjectList;",
        "}",
        "export declare class ProbeObjectList extends ArraySystem<ProbeEntity> {",
        "    add(object: RefStatic<ProbeEntity, GameObjectTemplate>): ProbeEntity;",
        "}",
        "export declare class RegistryStaticBase<T> {",
        "    create(mod: string, id: string, owner: RefStatic<T, CreatureTemplate>): T;",
        "}",
        "export declare class ProbeRegistryClass extends RegistryStaticBase<ProbeEntity> {}",
        "",
    ].join("\n"),
    "utf8",
);
const configPath = join(fixtureRoot, "studio.json");
writeFileSync(configPath, JSON.stringify({ installPath: install, dataset: "", openBrowser: false }), "utf8");
process.env.STUDIO_CONFIG = configPath;

const { runKitBatch } = await import("../server/batch.mjs");
const { createModule } = await import("../server/project.mjs");
const { buildEntityCatalog } = await import("../server/catalog/entities.mjs");

const ref = (local, id) => ({ local, id });
const named = (kind, recipe, id, label, params = {}, extra = {}) => ({
    kind,
    recipe,
    id,
    name: { ru: label, en: "" },
    params,
    enabled: true,
    ...extra,
});

const graphKit = {
    id: "schema-graph",
    label: "Schema graph",
    entities: [
        named("spell", "damage", "{p}-base", "base", { damage: 1 }, { ranks: [{ level: 1, scale: 100 }, { level: 10, scale: 150 }] }),
        named("spell", "learn", "{p}-rank-consumer", "rank-consumer", { spell: ref("spell", "{p}-base-rank-2") }),
        named("spell", "learn", "{p}-cycle-a", "cycle-a", { spell: ref("spell", "{p}-cycle-b") }),
        named("spell", "learn", "{p}-cycle-b", "cycle-b", { spell: ref("spell", "{p}-cycle-a") }),
        named("creature", "enemy", "{p}-owner", "owner"),
        named("item", "consumable", "{p}-item", "item"),
        named("gameobject", "chest", "{p}-object", "object"),
        named("addon", "screen", "{p}-screen", "addon", {
            screen: {
                id: "root",
                type: "Frame",
                name: "GraphScreen",
                children: [{
                    id: "nested",
                    type: "Frame",
                    children: [{ type: "ItemButton", itemId: ref("item", "{p}-item"), spellId: ref("spell", "{p}-base-rank-2") }],
                }],
            },
        }),
        {
            kind: "generic",
            id: "{p}-generic",
            registry: "ProbeRegistry",
            name: { ru: "generic", en: "" },
            params: {
                createExtra: { owner: ref("creature", "{p}-owner") },
                values: { Spell: ref("spell", "{p}-cycle-a"), Reward: ref("item", "{p}-item") },
                lists: { Objects: [{ object: ref("gameobject", "{p}-object") }] },
                effectOverrides: [],
            },
            enabled: false,
        },
    ],
};

function byLabel(result, label) {
    return result.entities.find((entry) => entry.name?.ru === label);
}

function runKitWithReport(moduleName, prefix) {
    try {
        return runKitBatch(moduleName, graphKit, prefix);
    } catch (error) {
        const registry = buildEntityCatalog({ reload: true }).registries.find((entry) => entry.name === "ProbeRegistry");
        error.message = `${error.message}\n${JSON.stringify({ report: error.details?.report ?? error.details, registry }, null, 2)}`;
        throw error;
    }
}

after(() => rmSync(fixtureRoot, { recursive: true, force: true }));

describe("B05 graph-aware batch planning", () => {
    it("reserves the complete second graph before rewriting self/cycle/generic/addon/rank references", () => {
        const moduleName = "batch-plan-schema-graph";
        createModule(moduleName);
        const first = runKitWithReport(moduleName, "graph");
        const second = runKitWithReport(moduleName, "graph");
        const firstIds = new Set(first.entities.map((entry) => `${entry.kind}/${entry.id}`));
        const secondIds = new Set(second.entities.map((entry) => `${entry.kind}/${entry.id}`));

        assert.equal([...secondIds].some((key) => firstIds.has(key)), false, "allocator reused an ID from the first graph");
        assert.equal(second.report.mappings.length, graphKit.entities.length);
        assert.equal(second.report.totals.written, graphKit.entities.length);
        assert.equal(second.report.changes.length, second.report.totals.written);

        const base = byLabel(second, "base");
        const rankConsumer = byLabel(second, "rank-consumer");
        const cycleA = byLabel(second, "cycle-a");
        const cycleB = byLabel(second, "cycle-b");
        const owner = byLabel(second, "owner");
        const item = byLabel(second, "item");
        const object = byLabel(second, "object");
        const addon = byLabel(second, "addon");
        const generic = byLabel(second, "generic");
        for (const planned of [base, rankConsumer, cycleA, cycleB, owner, item, object, addon, generic]) assert.ok(planned, "every graph node must be present");

        assert.deepEqual(rankConsumer.params.spell, ref("spell", `${base.id}-rank-2`));
        assert.deepEqual(cycleA.params.spell, ref("spell", cycleB.id));
        assert.deepEqual(cycleB.params.spell, ref("spell", cycleA.id));
        assert.deepEqual(addon.params.screen.children[0].children[0].itemId, ref("item", item.id));
        assert.deepEqual(addon.params.screen.children[0].children[0].spellId, ref("spell", `${base.id}-rank-2`));
        assert.deepEqual(generic.params.createExtra.owner, ref("creature", owner.id));
        assert.deepEqual(generic.params.values.Spell, ref("spell", cycleA.id));
        assert.deepEqual(generic.params.values.Reward, ref("item", item.id));
        assert.deepEqual(generic.params.lists.Objects[0].object, ref("gameobject", object.id));
        assert.equal(generic.enabled, false);

        const firstBase = byLabel(first, "base");
        assert.notEqual(base.id, firstBase.id);
        assert.notEqual(rankConsumer.params.spell.id, `${firstBase.id}-rank-2`);
    });

    it("keeps mappings deterministic for the same occupied inventory", () => {
        const leftModule = "batch-plan-deterministic-left";
        const rightModule = "batch-plan-deterministic-right";
        createModule(leftModule);
        createModule(rightModule);
        runKitWithReport(leftModule, "same");
        runKitWithReport(rightModule, "same");

        const left = runKitWithReport(leftModule, "same");
        const right = runKitWithReport(rightModule, "same");
        assert.deepEqual(
            left.entities.map(({ kind, id }) => ({ kind, id })),
            right.entities.map(({ kind, id }) => ({ kind, id })),
        );
        assert.deepEqual(left.report.mappings, right.report.mappings);
    });
});
