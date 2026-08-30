import { strict as assert } from "node:assert";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";

const fixtureRoot = mkdtempSync(join(tmpdir(), "studio-b05-import-"));
const install = join(fixtureRoot, "install");
mkdirSync(join(install, "modules"), { recursive: true });
mkdirSync(join(install, "bin", "scripts", "wow", "wotlk", "std"), { recursive: true });
const configPath = join(fixtureRoot, "studio.json");
writeFileSync(configPath, JSON.stringify({ installPath: install, dataset: "", openBrowser: false }), "utf8");
process.env.STUDIO_CONFIG = configPath;

const { runImportBatch } = await import("../server/batch.mjs");
const { createModule, importModule, modulePath, readEntity } = await import("../server/project.mjs");

const moduleRoot = (moduleName) => modulePath(moduleName);
const spell = (id, extra = {}) => ({
    kind: "spell",
    recipe: "damage",
    id,
    name: { ru: id, en: "" },
    params: { damage: 1 },
    enabled: true,
    ...extra,
});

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
            } else if (entry.isFile()) {
                result.push({ path: relative, type: "file", bytes: readFileSync(path).toString("base64") });
            } else if (entry.isSymbolicLink()) result.push({ path: relative, type: "symlink" });
            else result.push({ path: relative, type: "other" });
        }
    };
    visit(directory);
    return result;
}

after(() => rmSync(fixtureRoot, { recursive: true, force: true }));

describe("B05 transactional import", () => {
    it("invalid import into an unmanaged module creates no content, addon or lock artifacts", () => {
        const moduleName = "import-invalid-unmanaged";
        const root = moduleRoot(moduleName);
        mkdirSync(root, { recursive: true });
        writeFileSync(join(root, "owner.txt"), "unmanaged\r\n", "utf8");
        const before = snapshotTree(root);

        assert.throws(
            () => runImportBatch(moduleName, { entities: { spell: [spell("valid"), null] } }),
            (error) => error.code === "BATCH_PAYLOAD_INVALID",
        );

        assert.deepEqual(snapshotTree(root), before);
        assert.equal(existsSync(join(root, "content")), false);
        assert.equal(existsSync(join(root, "addon")), false);
    });

    it("rejects one invalid member before writing any valid sibling", () => {
        const moduleName = "import-invalid-member";
        createModule(moduleName);
        const before = snapshotTree(moduleRoot(moduleName));
        let caught;

        try {
            runImportBatch(moduleName, {
                tool: "tswow-content-studio",
                format: 1,
                entities: { spell: [spell("would-have-been-valid"), null] },
            });
        } catch (error) {
            caught = error;
        }

        assert.equal(caught?.status, 400);
        assert.equal(caught?.code, "BATCH_PAYLOAD_INVALID");
        assert.equal(caught?.details?.code, "BATCH_PAYLOAD_INVALID");
        assert.ok(caught?.details?.report?.invalid?.length > 0, "error должен вернуть полный invalid report");
        assert.equal(caught?.details?.report?.totals?.input, 2);
        assert.equal(caught?.details?.report?.totals?.written, 0);
        assert.deepEqual(snapshotTree(moduleRoot(moduleName)), before);
        assert.equal(readEntity(moduleName, "spell", "would-have-been-valid"), undefined);
    });

    it("rejects a malformed export envelope with BATCH_PAYLOAD_INVALID and zero writes", () => {
        const moduleName = "import-invalid-envelope";
        createModule(moduleName);
        const before = snapshotTree(moduleRoot(moduleName));

        assert.throws(
            () => runImportBatch(moduleName, { entities: [] }),
            (error) => {
                assert.equal(error.status, 400);
                assert.equal(error.code, "BATCH_PAYLOAD_INVALID");
                assert.equal(error.details?.report?.totals?.written, 0);
                return true;
            },
        );
        assert.deepEqual(snapshotTree(moduleRoot(moduleName)), before);
    });

    it("rejects an ID whose canonical slug is blank before writing valid siblings", () => {
        const moduleName = "import-blank-canonical-id";
        createModule(moduleName);
        const before = snapshotTree(moduleRoot(moduleName));

        assert.throws(
            () => runImportBatch(moduleName, { entities: { spell: [spell("valid-sibling"), spell("   ")] } }),
            (error) => {
                assert.equal(error.code, "BATCH_PAYLOAD_INVALID");
                assert.ok(error.details?.report?.invalid?.some((entry) => entry.code === "ENTITY_ID_REQUIRED"));
                return true;
            },
        );
        assert.deepEqual(snapshotTree(moduleRoot(moduleName)), before);
        assert.equal(readEntity(moduleName, "spell", "valid-sibling"), undefined);
    });

    it("commits the prepared snapshot once and keeps legacy counters equal to the report", () => {
        const moduleName = "import-success-counts";
        createModule(moduleName);
        const result = runImportBatch(moduleName, {
            tool: "tswow-content-studio",
            format: 1,
            entities: { spell: [spell("first"), spell("second")] },
        });

        assert.deepEqual({ added: result.added, replaced: result.replaced, skipped: result.skipped }, { added: 2, replaced: 0, skipped: 0 });
        assert.deepEqual(result.report.totals, { input: 2, added: 2, replaced: 0, skipped: 0, written: 2 });
        assert.equal(result.report.changes.length, result.report.totals.written);
        assert.equal(readEntity(moduleName, "spell", "first")?.id, "first");
        assert.equal(readEntity(moduleName, "spell", "second")?.id, "second");
    });

    it("skips an exact existing entity without evaluating virtual IDs from the unwritten incoming snapshot", () => {
        const moduleName = "import-skip-incoming-ranks";
        createModule(moduleName);
        runImportBatch(moduleName, { entities: { spell: [spell("foo"), spell("foo-rank-1")] } });
        const before = snapshotTree(moduleRoot(moduleName));

        const result = runImportBatch(moduleName, {
            entities: { spell: [spell("foo", { ranks: [{ level: 1, scale: 100 }] })] },
        });

        assert.equal(result.added, 0);
        assert.equal(result.replaced, 0);
        assert.equal(result.skipped, 1);
        assert.equal(result.report.totals.written, 0);
        assert.ok(result.report.conflicts.some((entry) => entry.code === "ENTITY_EXISTS"));
        assert.deepEqual(snapshotTree(moduleRoot(moduleName)), before);
    });

    it("warns when a written sibling references a virtual rank present only in a skipped incoming snapshot", () => {
        const moduleName = "import-skipped-rank-warning";
        createModule(moduleName);
        runImportBatch(moduleName, { entities: { spell: [spell("foo")] } });
        const consumer = {
            kind: "spell",
            recipe: "learn",
            id: "rank-consumer",
            name: { ru: "rank-consumer", en: "" },
            params: { spell: { local: "spell", id: "foo-rank-1" } },
            enabled: true,
        };

        const result = runImportBatch(moduleName, {
            entities: { spell: [spell("foo", { ranks: [{ level: 1, scale: 100 }] }), consumer] },
        });

        assert.equal(result.added, 1);
        assert.equal(result.skipped, 1);
        assert.equal(result.report.totals.written, 1);
        assert.ok(result.report.warnings.some((entry) => entry.code === "LOCAL_REFERENCE_NOT_FOUND" && entry.target?.id === "foo-rank-1"));
        assert.deepEqual(readEntity(moduleName, "spell", "rank-consumer")?.params?.spell, { local: "spell", id: "foo-rank-1" });
    });

    it("overwrite keeps a byte-exact history snapshot of the destination", () => {
        const moduleName = "import-overwrite-history";
        createModule(moduleName);
        const entityDirectory = join(moduleRoot(moduleName), "content", "spell");
        mkdirSync(entityDirectory, { recursive: true });
        const targetFile = join(entityDirectory, "occupied.json");
        const beforeBytes = Buffer.from('{\r\n  "kind": "spell", "recipe": "damage", "id": "occupied",\r\n  "name": {"ru":"old","en":""}, "params": {"damage": 77}, "enabled": true, "updated": "old-revision"\r\n}\r\n', "utf8");
        writeFileSync(targetFile, beforeBytes);

        const result = runImportBatch(moduleName, { entities: { spell: [spell("occupied", { params: { damage: 12 } })] } }, { overwrite: true });
        const historyDirectory = join(moduleRoot(moduleName), "content", ".history", "spell", "occupied");
        const historyFiles = readdirSync(historyDirectory).map((name) => join(historyDirectory, name));

        assert.equal(result.replaced, 1);
        assert.equal(result.report.totals.replaced, 1);
        assert.equal(result.report.totals.written, 1);
        assert.ok(historyFiles.some((file) => readFileSync(file).equals(beforeBytes)), "destination bytes must survive exactly in history");
        assert.equal(readEntity(moduleName, "spell", "occupied")?.params?.damage, 12);
    });

    it("overwrite migrates a legacy content/addon JSON to the canonical ui folder", () => {
        const moduleName = "import-overwrite-legacy-addon";
        createModule(moduleName);
        const legacyDirectory = join(moduleRoot(moduleName), "content", "addon");
        mkdirSync(legacyDirectory, { recursive: true });
        const legacyFile = join(legacyDirectory, "legacy-screen.json");
        const legacy = {
            kind: "addon",
            recipe: "screen",
            id: "legacy-screen",
            name: { ru: "legacy", en: "" },
            params: { screen: { id: "root", type: "Frame", name: "LegacyScreen", children: [] } },
            enabled: true,
            updated: "legacy-revision",
        };
        writeFileSync(legacyFile, `${JSON.stringify(legacy)}\r\n`, "utf8");
        const replacement = {
            ...legacy,
            name: { ru: "replacement", en: "" },
            params: { screen: { id: "root", type: "Frame", name: "LegacyScreen", children: [{ id: "new", type: "Frame", children: [] }] } },
        };

        const result = runImportBatch(moduleName, { entities: { addon: [replacement] } }, { overwrite: true });
        const canonical = join(moduleRoot(moduleName), "content", "ui", "legacy-screen.json");

        assert.equal(result.replaced, 1);
        assert.equal(existsSync(legacyFile), false);
        assert.equal(existsSync(canonical), true);
        assert.equal(readEntity(moduleName, "addon", "legacy-screen")?.name?.ru, "replacement");
        assert.deepEqual(readdirSync(legacyDirectory).filter((name) => name.endsWith(".json")), []);
    });

    it("fault rollback on an unmanaged module removes all transaction-created parents", () => {
        const moduleName = "import-fault-unmanaged";
        const root = moduleRoot(moduleName);
        mkdirSync(root, { recursive: true });
        writeFileSync(join(root, "owner.bin"), Buffer.from([3, 0, 4]));
        const before = snapshotTree(root);
        const injected = Object.assign(new Error("INJECTED_UNMANAGED_IMPORT_FAULT"), { code: "INJECTED_UNMANAGED_IMPORT_FAULT" });

        assert.throws(
            () => runImportBatch(moduleName, { entities: { spell: [spell("unmanaged-write")] } }, {
                faults: { afterChange() { throw injected; } },
            }),
            (error) => error === injected,
        );

        assert.deepEqual(snapshotTree(root), before);
        assert.equal(existsSync(join(root, "content")), false);
        assert.equal(existsSync(join(root, "addon")), false);
    });

    it("public wrapper treats string overwrite as false", () => {
        const moduleName = "import-string-overwrite";
        createModule(moduleName);
        runImportBatch(moduleName, { entities: { spell: [spell("occupied", { params: { damage: 31 } })] } });

        const result = importModule(moduleName, { entities: { spell: [spell("occupied", { params: { damage: 99 } })] } }, { overwrite: "true" });

        assert.equal(result.replaced, 0);
        assert.equal(result.skipped, 1);
        assert.equal(result.report.totals.written, 0);
        assert.equal(readEntity(moduleName, "spell", "occupied")?.params?.damage, 31);
    });

    it("rolls back every byte when a write fault interrupts the batch", () => {
        const moduleName = "import-fault-rollback";
        createModule(moduleName);
        const marker = join(moduleRoot(moduleName), "content", "keep.bin");
        writeFileSync(marker, Buffer.from([0, 255, 13, 10, 7]));
        const before = snapshotTree(moduleRoot(moduleName));
        const injected = Object.assign(new Error("INJECTED_IMPORT_WRITE_FAULT"), { code: "INJECTED_IMPORT_WRITE_FAULT" });

        assert.throws(
            () => runImportBatch(moduleName, {
                entities: { spell: [spell("fault-first"), spell("fault-second")] },
            }, {
                faults: {
                    afterChange({ index }) {
                        if (index === 0) throw injected;
                    },
                },
            }),
            (error) => error === injected,
        );

        assert.deepEqual(snapshotTree(moduleRoot(moduleName)), before);
        assert.equal(readEntity(moduleName, "spell", "fault-first"), undefined);
        assert.equal(readEntity(moduleName, "spell", "fault-second"), undefined);
    });
});
