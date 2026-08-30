import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";

const root = mkdtempSync(join(tmpdir(), "studio-ref-schema-"));
const install = join(root, "install");
mkdirSync(join(install, "modules"), { recursive: true });
mkdirSync(join(install, "bin", "scripts", "wow", "wotlk", "std"), { recursive: true });
const configPath = join(root, "studio.json");
writeFileSync(configPath, JSON.stringify({ installPath: install, dataset: "", openBrowser: false }), "utf8");
process.env.STUDIO_CONFIG = configPath;

const { createModule, saveEntity } = await import("../server/project.mjs");
const { buildLocalReferenceIndex, indexEntityLocalReferences, previewEntityRename } = await import("../server/refs.mjs");

const ref = (local, id) => ({ local, id });
const entity = (kind, recipe, id, params = {}, extra = {}) => ({
    kind,
    recipe,
    id,
    name: { ru: id, en: "" },
    params,
    enabled: true,
    ...extra,
});

function compactReferences(result) {
    return result.references.map((entry) => ({ pointer: entry.pointer, kind: entry.target.kind, id: entry.target.id }));
}

function referenceAt(result, pointer) {
    return result.references.find((entry) => entry.pointer === pointer);
}

after(() => rmSync(root, { recursive: true, force: true }));

describe("schema-driven index локальных ссылок", () => {
    it("индексирует common-поля и прямые recipe-поля, канонизируя target slug", () => {
        const result = indexEntityLocalReferences(
            entity("item", "consumable", "source-item", { spell: ref("spell", "  Fire Über  ") }, { parent: ref("item", " Café Blade ") }),
        );

        assert.deepEqual(result.diagnostics, []);
        assert.deepEqual(compactReferences(result), [
            { pointer: "/parent", kind: "item", id: "cafe-blade" },
            { pointer: "/params/spell", kind: "spell", id: "fire-uber" },
        ]);
    });

    it("индексирует составные списки по их объявленной схеме", () => {
        const startKit = indexEntityLocalReferences(entity("classkit", "start-kit", "starter", {
            items: [{ item: ref("item", "bag-item"), count: 2 }],
            gear: [{ item: ref("item", "helmet"), slot: "HEAD" }],
            spells: [{ spell: ref("spell", "first-spell") }],
        }));
        const vendor = indexEntityLocalReferences(entity("creature", "vendor", "merchant", {
            goods: [{ item: ref("item", "sale-item"), token: ref("item", "token-item"), tokenCount: 3 }],
        }));
        const enemy = indexEntityLocalReferences(entity("creature", "enemy", "enemy", {
            loot: [{ item: ref("item", "loot-item"), chance: 100, min: 1, max: 1 }],
        }));
        const talents = indexEntityLocalReferences(entity("classkit", "talent-tree", "tree", {
            talents: [{ spell: ref("spell", "talent-spell"), ranks: 3, row: 0, column: 0 }],
        }));
        const legacyQuest = indexEntityLocalReferences(entity("quest", "kill", "legacy-kill", {
            // Ранние версии Studio хранили kill objective так. Такие уже
            // сохранённые записи должны участвовать в rename graph до миграции.
            targets: [{ creature: ref("creature", "legacy-wolf"), count: 4 }],
        }));
        const legacyCreature = indexEntityLocalReferences(entity("creature", "enemy", "legacy-parent", {
            // До переноса common-поля в корень parent жил внутри params.
            parent: ref("creature", "legacy-parent"),
        }));

        for (const result of [startKit, vendor, enemy, talents, legacyQuest, legacyCreature]) assert.deepEqual(result.diagnostics, []);
        assert.deepEqual(compactReferences(startKit), [
            { pointer: "/params/items/0/item", kind: "item", id: "bag-item" },
            { pointer: "/params/gear/0/item", kind: "item", id: "helmet" },
            { pointer: "/params/spells/0/spell", kind: "spell", id: "first-spell" },
        ]);
        assert.deepEqual(compactReferences(vendor), [
            { pointer: "/params/goods/0/item", kind: "item", id: "sale-item" },
            { pointer: "/params/goods/0/token", kind: "item", id: "token-item" },
        ]);
        assert.deepEqual(compactReferences(enemy), [
            { pointer: "/params/loot/0/item", kind: "item", id: "loot-item" },
        ]);
        assert.deepEqual(compactReferences(talents), [
            { pointer: "/params/talents/0/spell", kind: "spell", id: "talent-spell" },
        ]);
        assert.deepEqual(compactReferences(legacyQuest), [
            { pointer: "/params/targets/0/creature", kind: "creature", id: "legacy-wolf" },
        ]);
        assert.deepEqual(compactReferences(legacyCreature), [
            { pointer: "/params/parent", kind: "creature", id: "legacy-parent" },
        ]);
    });

    it("следует discriminator-схеме achievement criteria", () => {
        const result = indexEntityLocalReferences(entity("achievement", "achievement", "criteria-probe", {
            criteria: [
                { type: "kill", params: { creature: ref("creature", "wolf"), count: 5 } },
                { type: "cast", params: { spell: ref("spell", "fireball"), count: 2 } },
                { type: "loot", params: { item: ref("item", "pelt"), count: 3 } },
            ],
        }));

        assert.deepEqual(result.diagnostics, []);
        assert.deepEqual(compactReferences(result), [
            { pointer: "/params/criteria/0/params/creature", kind: "creature", id: "wolf" },
            { pointer: "/params/criteria/1/params/spell", kind: "spell", id: "fireball" },
            { pointer: "/params/criteria/2/params/item", kind: "item", id: "pelt" },
        ]);
    });

    it("следует discriminator-схеме событий и действий creature behaviors", () => {
        const result = indexEntityLocalReferences(entity("creature", "enemy", "behavior-probe", {
            behaviors: [
                { event: "spellHit", action: "cast", params: { spell: ref("spell", "counterspell") }, target: "victim" },
                { event: "aggro", action: "summon", params: { creature: ref("creature", "helper") }, target: "self" },
            ],
        }));

        assert.deepEqual(result.diagnostics, []);
        assert.deepEqual(compactReferences(result), [
            { pointer: "/params/behaviors/0/params/spell", kind: "spell", id: "counterspell" },
            { pointer: "/params/behaviors/1/params/creature", kind: "creature", id: "helper" },
        ]);
    });

    it("использует FIELD_META для полей custom spell effects", () => {
        const result = indexEntityLocalReferences(entity("spell", "custom", "effect-probe", {
            effects: [
                {
                    type: "TRIGGER_SPELL",
                    triggerSpell: ref("spell", "raw-trigger-spell"),
                    fields: {
                        TriggeredSpell: ref("spell", "triggered-spell"),
                        Item: ref("item", "created-item"),
                        SummonedCreature: ref("creature", "summoned-creature"),
                        GOTemplate: ref("gameobject", "placed-object"),
                    },
                },
            ],
        }));

        assert.deepEqual(result.diagnostics, []);
        assert.deepEqual(compactReferences(result), [
            { pointer: "/params/effects/0/triggerSpell", kind: "spell", id: "raw-trigger-spell" },
            { pointer: "/params/effects/0/fields/TriggeredSpell", kind: "spell", id: "triggered-spell" },
            { pointer: "/params/effects/0/fields/Item", kind: "item", id: "created-item" },
            { pointer: "/params/effects/0/fields/SummonedCreature", kind: "creature", id: "summoned-creature" },
            { pointer: "/params/effects/0/fields/GOTemplate", kind: "gameobject", id: "placed-object" },
        ]);
    });

    it("индексирует generic createExtra, dotted values и list rows по runtime registry", () => {
        const registry = {
            name: "ProbeRegistry",
            createExtra: [{ name: "owner", kind: "ref", target: "CreatureTemplate" }],
            fields: [
                { name: "Spell", kind: "ref", target: "Spell" },
                { name: "Skill", kind: "ref", target: "SkillLine" },
                { name: "Nested", kind: "struct", fields: [{ name: "Reward", kind: "ref", target: "ItemTemplate" }] },
                {
                    name: "Rows",
                    kind: "list",
                    supported: true,
                    params: [{ name: "object", kind: "ref", target: "GameObjectTemplate" }],
                },
            ],
        };
        const result = indexEntityLocalReferences(
            entity("generic", "", "registry-probe", {
                createExtra: { owner: ref("creature", "owner") },
                values: {
                    Spell: ref("spell", "registry-spell"),
                    Skill: ref("profession", "registry-profession"),
                    "Nested.Reward": ref("item", "registry-item"),
                },
                lists: { Rows: [{ object: ref("gameobject", "registry-object") }] },
            }, { registry: registry.name }),
            { registry },
        );

        assert.deepEqual(result.diagnostics, []);
        assert.equal(result.references.length, 5);
        assert.deepEqual(referenceAt(result, "/params/createExtra/owner")?.target, { kind: "creature", id: "owner" });
        assert.deepEqual(referenceAt(result, "/params/values/Spell")?.target, { kind: "spell", id: "registry-spell" });
        assert.deepEqual(referenceAt(result, "/params/values/Skill")?.target, { kind: "profession", id: "registry-profession" });
        assert.deepEqual(referenceAt(result, "/params/values/Nested.Reward")?.target, { kind: "item", id: "registry-item" });
        assert.deepEqual(referenceAt(result, "/params/lists/Rows/0/object")?.target, { kind: "gameobject", id: "registry-object" });
    });

    it("индексирует Spells effectOverrides generic-записи через FIELD_META", () => {
        const registry = { name: "Spells", createExtra: [], fields: [] };
        const result = indexEntityLocalReferences(
            entity("generic", "", "spell-override", {
                createExtra: {},
                values: {},
                lists: {},
                effectOverrides: [
                    {
                        mode: "replace",
                        index: 0,
                        effect: {
                            triggerSpell: ref("spell", "override-trigger"),
                            fields: { Item: ref("item", "override-item") },
                        },
                    },
                    {
                        mode: "value",
                        index: 1,
                        value: 25,
                        effect: {
                            triggerSpell: ref("spell", "stale-override-trigger"),
                            fields: { GOTemplate: ref("gameobject", "stale-override-object") },
                        },
                    },
                ],
            }, { registry: registry.name }),
            { registry },
        );

        assert.deepEqual(result.diagnostics, []);
        assert.deepEqual(compactReferences(result), [
            { pointer: "/params/effectOverrides/0/effect/triggerSpell", kind: "spell", id: "override-trigger" },
            { pointer: "/params/effectOverrides/0/effect/fields/Item", kind: "item", id: "override-item" },
            { pointer: "/params/effectOverrides/1/effect/triggerSpell", kind: "spell", id: "stale-override-trigger" },
            { pointer: "/params/effectOverrides/1/effect/fields/GOTemplate", kind: "gameobject", id: "stale-override-object" },
        ]);
    });

    it("не выбрасывает ссылки выключенной записи из графа", () => {
        const result = indexEntityLocalReferences(entity("spell", "learn", "disabled-source", {
            spell: ref("spell", "still-referenced"),
        }, { enabled: false }));

        assert.deepEqual(result.diagnostics, []);
        assert.deepEqual(compactReferences(result), [
            { pointer: "/params/spell", kind: "spell", id: "still-referenced" },
        ]);
    });

    it("индексирует union-known stale slots после смены discriminator", () => {
        const criteria = indexEntityLocalReferences(entity("achievement", "achievement", "stale-criteria", {
            criteria: [{
                type: "level",
                params: {
                    creature: ref("creature", "stale-creature"),
                    spell: ref("spell", "stale-spell"),
                    item: ref("item", "stale-item"),
                },
            }],
        }));
        const behaviors = indexEntityLocalReferences(entity("creature", "enemy", "stale-behavior", {
            behaviors: [{
                event: "aggro",
                action: "say",
                params: {
                    spell: ref("spell", "stale-behavior-spell"),
                    creature: ref("creature", "stale-behavior-creature"),
                },
            }],
        }));
        const gossip = indexEntityLocalReferences(entity("creature", "talker", "stale-gossip", {
            options: [{
                action: "close",
                quest: ref("quest", "stale-quest"),
                spell: ref("spell", "stale-gossip-spell"),
                item: ref("item", "stale-gossip-item"),
            }],
        }));

        for (const result of [criteria, behaviors, gossip]) assert.deepEqual(result.diagnostics, []);
        assert.deepEqual(compactReferences(criteria), [
            { pointer: "/params/criteria/0/params/creature", kind: "creature", id: "stale-creature" },
            { pointer: "/params/criteria/0/params/spell", kind: "spell", id: "stale-spell" },
            { pointer: "/params/criteria/0/params/item", kind: "item", id: "stale-item" },
        ]);
        assert.deepEqual(compactReferences(behaviors), [
            { pointer: "/params/behaviors/0/params/spell", kind: "spell", id: "stale-behavior-spell" },
            { pointer: "/params/behaviors/0/params/creature", kind: "creature", id: "stale-behavior-creature" },
        ]);
        assert.deepEqual(compactReferences(gossip), [
            { pointer: "/params/options/0/quest", kind: "quest", id: "stale-quest" },
            { pointer: "/params/options/0/spell", kind: "spell", id: "stale-gossip-spell" },
            { pointer: "/params/options/0/item", kind: "item", id: "stale-gossip-item" },
        ]);
    });

    it("находит self-reference: rename обязан переписать и ссылку внутри цели", () => {
        const result = indexEntityLocalReferences(entity("spell", "learn", "Fire Mage", {
            spell: ref("spell", " Fire Mage "),
        }));

        assert.deepEqual(result.diagnostics, []);
        assert.equal(result.references.length, 1);
        assert.equal(result.references[0].source.id, "fire-mage");
        assert.deepEqual(result.references[0].target, { kind: "spell", id: "fire-mage" });
        assert.equal(result.references[0].pointer, "/params/spell");
    });

    it("помечает raw local ref вне схемы blocker-диагностикой", () => {
        const result = indexEntityLocalReferences(entity("spell", "damage", "unschematized", {
            hiddenLink: ref("spell", "must-not-be-silently-rewritten"),
        }));

        assert.deepEqual(result.references, []);
        const blocker = result.diagnostics.find((entry) => entry.code === "UNSCHEMATIZED_LOCAL_REF");
        assert.ok(blocker, `diagnostics: ${JSON.stringify(result.diagnostics)}`);
        assert.equal(blocker.severity, "blocker");
        assert.equal(blocker.path, "/params/hiddenLink");
    });

    it("обходит addon screen рекурсивно, но не объявляет Model.creature локальной ссылкой", () => {
        const result = indexEntityLocalReferences(entity("addon", "screen", "addon-probe", {
            screen: {
                type: "Frame",
                children: [
                    {
                        type: "Frame",
                        children: [
                            { type: "ItemButton", itemId: ref("item", "hearthstone"), spellId: ref("spell", "teleport") },
                            { type: "Model", creature: ref("creature", "numeric-only-model") },
                        ],
                    },
                ],
            },
        }));

        assert.deepEqual(compactReferences(result), [
            { pointer: "/params/screen/children/0/children/0/itemId", kind: "item", id: "hearthstone" },
            { pointer: "/params/screen/children/0/children/0/spellId", kind: "spell", id: "teleport" },
        ]);
        const blocker = result.diagnostics.find((entry) => entry.path === "/params/screen/children/0/children/1/creature");
        assert.equal(blocker?.code, "UNSCHEMATIZED_LOCAL_REF");
        assert.equal(blocker?.severity, "blocker");
    });

    it("не завершает индекс успешно, если ссылка лежит глубже traversal guard", () => {
        let screen = { type: "ItemButton", itemId: ref("item", "deep-item"), children: [] };
        for (let depth = 0; depth < 45; depth += 1) {
            screen = { type: "Frame", children: [screen] };
        }
        const result = indexEntityLocalReferences(entity("addon", "screen", "deep-addon", { screen }));
        const indexed = result.references.some((entry) => entry.target.kind === "item" && entry.target.id === "deep-item");
        const blocked = result.diagnostics.some((entry) => entry.code === "REFERENCE_DEPTH_EXCEEDED" && entry.severity === "blocker");

        assert.ok(indexed || blocked, `глубокая ссылка потеряна без blocker: ${JSON.stringify(result)}`);
    });
});

describe("целостность полного индекса и virtual spell ranks", () => {
    it("не строит частичный индекс, если JSON одной записи сломан", () => {
        const moduleName = "broken-ref-index";
        const itemDir = join(install, "modules", moduleName, "content", "item");
        mkdirSync(itemDir, { recursive: true });
        writeFileSync(join(itemDir, "broken.json"), "{ definitely-not-json", "utf8");

        assert.throws(
            () => buildLocalReferenceIndex(moduleName),
            (error) => {
                assert.equal(error.code, "REFERENCE_INDEX_INCOMPLETE");
                assert.equal(error.status, 409);
                assert.ok(error.details?.diagnostics?.some((entry) => entry.code === "BROKEN_ENTITY_JSON" && entry.severity === "blocker"));
                return true;
            },
        );
    });

    it("preview переносит ссылки на virtual ranks по ordinal и обнаруживает коллизию", () => {
        const moduleName = "virtual-rank-rename";
        createModule(moduleName);
        const base = saveEntity(moduleName, entity("spell", "damage", "base-spell", {}, {
            ranks: [{ level: 1, scale: 100 }, { level: 10, scale: 150 }],
        }));
        saveEntity(moduleName, entity("spell", "learn", "rank-consumer", {
            spell: ref("spell", "base-spell-rank-2"),
        }));

        const draft = { ...base, id: "renamed-spell" };
        const impact = previewEntityRename(moduleName, "spell", "base-spell", { newId: draft.id, entity: draft });
        const rankReference = impact.references.find((entry) => entry.before?.id === "base-spell-rank-2");
        assert.ok(rankReference, `impact: ${JSON.stringify(impact)}`);
        assert.equal(rankReference.after.id, "renamed-spell-rank-2");

        const expanded = { ...draft, ranks: [...draft.ranks, { level: 20, scale: 200 }] };
        const expandedImpact = previewEntityRename(moduleName, "spell", "base-spell", { newId: expanded.id, entity: expanded });
        assert.equal(
            expandedImpact.references.find((entry) => entry.before?.id === "base-spell-rank-2")?.after.id,
            "renamed-spell-rank-2",
            "добавление ранга не должно менять ordinal уже существующих aliases",
        );

        const shrunk = { ...draft, ranks: draft.ranks.slice(0, 1) };
        assert.throws(
            () => previewEntityRename(moduleName, "spell", "base-spell", { newId: shrunk.id, entity: shrunk }),
            (error) => {
                assert.equal(error.status, 409);
                assert.equal(error.code, "RENAME_RANK_STRUCTURE_CHANGED");
                assert.ok(error.details?.references?.some((entry) => entry.target?.id === "base-spell-rank-2"));
                return true;
            },
        );

        saveEntity(moduleName, entity("spell", "damage", "renamed-spell-rank-1"));
        assert.throws(
            () => previewEntityRename(moduleName, "spell", "base-spell", { newId: draft.id, entity: draft }),
            (error) => {
                assert.equal(error.status, 409);
                assert.match(error.code, /COLLISION|CONFLICT/);
                return true;
            },
        );
    });
});
