import { strict as assert } from "node:assert";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";

const fixtureRoot = mkdtempSync(join(tmpdir(), "studio-b05-kit-"));
const install = join(fixtureRoot, "install");
mkdirSync(join(install, "modules"), { recursive: true });
mkdirSync(join(install, "bin", "scripts", "wow", "wotlk", "std"), { recursive: true });
const configPath = join(fixtureRoot, "studio.json");
writeFileSync(configPath, JSON.stringify({ installPath: install, dataset: "", openBrowser: false }), "utf8");
process.env.STUDIO_CONFIG = configPath;

const { runKitBatch } = await import("../server/batch.mjs");
const { createModule, modulePath, readEntity } = await import("../server/project.mjs");

const ref = (local, id) => ({ local, id });
const kit = {
    id: "adversarial-linked",
    label: "Adversarial linked fixture",
    entities: [
        {
            kind: "spell",
            recipe: "damage",
            id: "{p}-target",
            name: { ru: "Target", en: "" },
            params: { damage: 1 },
            enabled: true,
        },
        {
            kind: "spell",
            recipe: "learn",
            id: "{p}-consumer",
            name: { ru: "Consumer", en: "" },
            params: { spell: ref("spell", "{p}-target") },
            enabled: true,
        },
        {
            kind: "spell",
            recipe: "learn",
            id: "{p}-self",
            name: { ru: "Self", en: "" },
            params: { spell: ref("spell", "{p}-self") },
            enabled: false,
        },
    ],
};

function snapshotTree(directory) {
    if (!existsSync(directory)) return [];
    const result = [];
    const visit = (current, prefix = "") => {
        for (const entry of readdirSync(current, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name, "en"))) {
            const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
            const path = join(current, entry.name);
            if (entry.isDirectory()) {
                result.push({ path: relative, type: "directory" });
                visit(path, relative);
            } else if (entry.isFile()) result.push({ path: relative, type: "file", bytes: readFileSync(path).toString("base64") });
            else if (entry.isSymbolicLink()) result.push({ path: relative, type: "symlink" });
            else result.push({ path: relative, type: "other" });
        }
    };
    visit(directory);
    return result;
}

after(() => rmSync(fixtureRoot, { recursive: true, force: true }));

describe("B05 transactional kits", () => {
    it("counts every attempted kit member in an invalid zero-write report", () => {
        const moduleName = "kit-invalid-input-count";
        createModule(moduleName);
        const before = snapshotTree(modulePath(moduleName));
        const invalidKit = { ...kit, entities: [kit.entities[0], null] };

        assert.throws(
            () => runKitBatch(moduleName, invalidKit, "invalid"),
            (error) => {
                assert.equal(error.code, "BATCH_PAYLOAD_INVALID");
                assert.equal(error.details?.report?.totals?.input, 2);
                assert.equal(error.details?.report?.totals?.written, 0);
                return true;
            },
        );
        assert.deepEqual(snapshotTree(modulePath(moduleName)), before);
    });

    it("a repeated kit reserves a disjoint generation and rewrites every internal ref to that generation", () => {
        const moduleName = "kit-repeat-self-contained";
        createModule(moduleName);

        const first = runKitBatch(moduleName, kit, "repeat");
        const firstIds = new Set(first.entities.map((entry) => entry.id));
        const firstTarget = first.entities.find((entry) => entry.id.includes("target"));
        const firstConsumer = first.entities.find((entry) => entry.id.includes("consumer"));
        const firstSelf = first.entities.find((entry) => entry.id.includes("self"));
        assert.ok(firstTarget && firstConsumer && firstSelf);
        assert.deepEqual(firstConsumer.params.spell, ref("spell", firstTarget.id));
        assert.deepEqual(firstSelf.params.spell, ref("spell", firstSelf.id));

        const second = runKitBatch(moduleName, kit, "repeat");
        const secondIds = new Set(second.entities.map((entry) => entry.id));
        const secondTarget = second.entities.find((entry) => entry.id.includes("target"));
        const secondConsumer = second.entities.find((entry) => entry.id.includes("consumer"));
        const secondSelf = second.entities.find((entry) => entry.id.includes("self"));

        assert.equal([...secondIds].some((id) => firstIds.has(id)), false, `generations overlap: ${JSON.stringify({ first: [...firstIds], second: [...secondIds] })}`);
        assert.deepEqual(secondConsumer.params.spell, ref("spell", secondTarget.id));
        assert.deepEqual(secondSelf.params.spell, ref("spell", secondSelf.id));
        assert.equal(firstIds.has(secondConsumer.params.spell.id), false, "second consumer points into the first generation");
        assert.equal(firstIds.has(secondSelf.params.spell.id), false, "second self-ref points into the first generation");
        assert.equal(secondSelf.enabled, false, "disabled kit members must still be planned and rewritten");

        assert.equal(first.report.totals.written, kit.entities.length);
        assert.equal(second.report.totals.written, kit.entities.length);
        assert.equal(second.report.changes.length, second.report.totals.written);
        assert.equal(second.report.mappings.length, kit.entities.length);
        for (const entry of second.entities) assert.deepEqual(readEntity(moduleName, entry.kind, entry.id), entry);
    });

    it("does not mutate a prior generation while applying the next one", () => {
        const moduleName = "kit-prior-generation-bytes";
        createModule(moduleName);
        const first = runKitBatch(moduleName, kit, "stable");
        const before = snapshotTree(modulePath(moduleName)).filter((entry) => first.entities.some(({ id }) => entry.path.endsWith(`/${id}.json`)));

        runKitBatch(moduleName, kit, "stable");

        const after = snapshotTree(modulePath(moduleName)).filter((entry) => first.entities.some(({ id }) => entry.path.endsWith(`/${id}.json`)));
        assert.deepEqual(after, before);
    });

    it("rolls back all members and directories after a mid-apply fault", () => {
        const moduleName = "kit-mid-apply-fault";
        createModule(moduleName);
        const marker = join(modulePath(moduleName), "content", "kit-marker.bin");
        writeFileSync(marker, Buffer.from([9, 8, 0, 7]));
        const before = snapshotTree(modulePath(moduleName));
        const injected = Object.assign(new Error("INJECTED_KIT_FAULT"), { code: "INJECTED_KIT_FAULT" });

        assert.throws(
            () => runKitBatch(moduleName, kit, "faulted", {
                faults: {
                    afterChange({ index }) {
                        if (index === 1) throw injected;
                    },
                },
            }),
            (error) => error === injected,
        );
        assert.deepEqual(snapshotTree(modulePath(moduleName)), before);
        assert.equal(readEntity(moduleName, "spell", "faulted-target"), undefined);
        assert.equal(readEntity(moduleName, "spell", "faulted-consumer"), undefined);
    });
});
