import { strict as assert } from "node:assert";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";

const fixtureRoot = mkdtempSync(join(tmpdir(), "studio-b05-copy-"));
const install = join(fixtureRoot, "install");
mkdirSync(join(install, "modules"), { recursive: true });
mkdirSync(join(install, "bin", "scripts", "wow", "wotlk", "std"), { recursive: true });
const configPath = join(fixtureRoot, "studio.json");
writeFileSync(configPath, JSON.stringify({ installPath: install, dataset: "", openBrowser: false }), "utf8");
process.env.STUDIO_CONFIG = configPath;

const { prepareCopyBatch, runCopyBatch } = await import("../server/batch.mjs");
const { copyEntity, createModule, modulePath, readEntity, saveEntity } = await import("../server/project.mjs");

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

function seedDiamond(moduleName, suffix = "") {
    const root = `root${suffix}`;
    const left = `left${suffix}`;
    const right = `right${suffix}`;
    const shared = `shared${suffix}`;
    saveEntity(moduleName, entity("spell", "damage", shared));
    saveEntity(moduleName, entity("creature", "enemy", left, {
        behaviors: [{ event: "aggro", action: "cast", target: "victim", params: { spell: ref("spell", shared) } }],
    }, { enabled: false }));
    saveEntity(moduleName, entity("creature", "enemy", right, {
        behaviors: [{ event: "aggro", action: "cast", target: "victim", params: { spell: ref("spell", shared) } }],
    }));
    saveEntity(moduleName, entity("achievement", "achievement", root, {
        criteria: [
            { type: "kill", params: { creature: ref("creature", left), count: 1 } },
            { type: "kill", params: { creature: ref("creature", right), count: 1 } },
        ],
    }));
    saveEntity(moduleName, entity("achievement", "achievement", `incoming${suffix}`, {}, {
        parent: ref("achievement", root),
    }));
    return { root, left, right, shared, incoming: `incoming${suffix}` };
}

after(() => rmSync(fixtureRoot, { recursive: true, force: true }));

describe("B05 dependency-aware copy", () => {
    it("dependencies mode copies only the outgoing diamond closure, including disabled nodes", () => {
        const source = "copy-diamond-source";
        const target = "copy-diamond-target";
        createModule(source);
        createModule(target);
        const ids = seedDiamond(source, "-closure");

        const result = runCopyBatch(source, "achievement", ids.root, target, "copied-root", { mode: "dependencies" });
        const copied = new Set(result.copied.map(({ kind, id }) => `${kind}/${id}`));

        assert.deepEqual(copied, new Set([
            "achievement/copied-root",
            `creature/${ids.left}`,
            `creature/${ids.right}`,
            `spell/${ids.shared}`,
        ]));
        assert.equal(result.report.totals.written, 4);
        assert.equal(result.report.changes.length, 4);
        assert.equal(readEntity(target, "creature", ids.left)?.enabled, false, "disabled dependency должна входить в closure");
        assert.equal(readEntity(target, "achievement", ids.incoming), undefined, "incoming dependent копировать нельзя");
        assert.deepEqual(readEntity(target, "achievement", "copied-root")?.params?.criteria.map((row) => row.params.creature), [
            ref("creature", ids.left),
            ref("creature", ids.right),
        ]);
        assert.deepEqual(readEntity(target, "creature", ids.left)?.params?.behaviors[0]?.params?.spell, ref("spell", ids.shared));
    });

    it("entity mode writes only the root and reports preserved missing local references", () => {
        const source = "copy-entity-source";
        const target = "copy-entity-target";
        createModule(source);
        createModule(target);
        const ids = seedDiamond(source, "-entity");

        const result = runCopyBatch(source, "achievement", ids.root, target, "entity-only", { mode: "entity" });

        assert.deepEqual(result.copied, [{ kind: "achievement", id: "entity-only" }]);
        assert.equal(result.report.totals.written, 1);
        assert.ok(result.report.warnings.length >= 1, `warnings: ${JSON.stringify(result.report.warnings)}`);
        assert.equal(readEntity(target, "creature", ids.left), undefined);
        assert.deepEqual(readEntity(target, "achievement", "entity-only")?.params?.criteria[0]?.params?.creature, ref("creature", ids.left));
    });

    it("dependencies mode rejects an incomplete reachable graph before writing", () => {
        const source = "copy-missing-source";
        const target = "copy-missing-target";
        createModule(source);
        createModule(target);
        saveEntity(source, entity("spell", "learn", "missing-root", { spell: ref("spell", "does-not-exist") }));
        const before = snapshotTree(modulePath(target));

        assert.throws(
            () => runCopyBatch(source, "spell", "missing-root", target, "missing-copy", { mode: "dependencies" }),
            (error) => {
                assert.equal(error.status, 409);
                assert.equal(error.code, "BATCH_DEPENDENCY_MISSING");
                assert.equal(error.details?.report?.totals?.written, 0);
                return true;
            },
        );
        assert.deepEqual(snapshotTree(modulePath(target)), before);
        assert.equal(readEntity(target, "spell", "missing-copy"), undefined);
    });

    it("rejects an unknown copy mode with the canonical public code", () => {
        const source = "copy-mode-source";
        const target = "copy-mode-target";
        createModule(source);
        createModule(target);
        saveEntity(source, entity("spell", "damage", "mode-root"));
        const before = snapshotTree(modulePath(target));

        const assertInvalidMode = (invoke) => {
            assert.throws(invoke, (error) => {
                assert.equal(error.status, 400);
                assert.equal(error.code, "COPY_MODE_INVALID");
                assert.deepEqual(error.details?.allowed, ["entity", "dependencies"]);
                assert.equal(error.details?.report?.operation, "copy");
                assert.equal(error.details?.report?.totals?.input, 0);
                assert.equal(error.details?.report?.totals?.written, 0);
                return true;
            });
        };
        assertInvalidMode(() => prepareCopyBatch(source, "spell", "mode-root", target, "mode-copy", { mode: "recursive-ish" }));
        assertInvalidMode(() => runCopyBatch(source, "spell", "mode-root", target, "mode-copy", { mode: "recursive-ish" }));
        assert.deepEqual(snapshotTree(modulePath(target)), before);
    });

    it("uses overwrite permission only for an exact root destination collision", () => {
        const source = "copy-conflict-source";
        const target = "copy-conflict-target";
        createModule(source);
        createModule(target);
        saveEntity(source, entity("spell", "damage", "source-root", { damage: 11 }));
        saveEntity(target, entity("spell", "damage", "occupied", { damage: 99 }));
        const before = snapshotTree(modulePath(target));

        assert.throws(
            () => runCopyBatch(source, "spell", "source-root", target, "occupied", { mode: "entity" }),
            (error) => {
                assert.equal(error.status, 409);
                assert.equal(error.code, "COPY_DESTINATION_EXISTS");
                assert.equal(error.details?.overwriteAllowed, true);
                assert.equal(error.details?.report?.totals?.written, 0);
                return true;
            },
        );
        assert.deepEqual(snapshotTree(modulePath(target)), before);
        assert.equal(readEntity(target, "spell", "occupied")?.params?.damage, 99);
    });

    it("explicit root overwrite preserves byte-exact destination history", () => {
        const source = "copy-overwrite-source";
        const target = "copy-overwrite-target";
        createModule(source);
        createModule(target);
        saveEntity(source, entity("spell", "damage", "source", { damage: 12 }));
        const targetDirectory = join(modulePath(target), "content", "spell");
        mkdirSync(targetDirectory, { recursive: true });
        const targetFile = join(targetDirectory, "occupied.json");
        const beforeBytes = Buffer.from('{\r\n "kind":"spell", "recipe":"damage", "id":"occupied", "name":{"ru":"old","en":""},\r\n "params":{"damage":98}, "enabled":true, "updated":"old-copy-revision"\r\n}\r\n', "utf8");
        writeFileSync(targetFile, beforeBytes);

        const result = runCopyBatch(source, "spell", "source", target, "occupied", { mode: "entity", overwrite: true });
        const historyDirectory = join(modulePath(target), "content", ".history", "spell", "occupied");
        const snapshots = readdirSync(historyDirectory).map((name) => readFileSync(join(historyDirectory, name)));

        assert.equal(result.report.totals.replaced, 1);
        assert.equal(result.report.totals.written, 1);
        assert.ok(snapshots.some((bytes) => bytes.equals(beforeBytes)), "root destination bytes must survive exactly in history");
        assert.equal(readEntity(target, "spell", "occupied")?.params?.damage, 12);
    });

    it("never overwrites a dependency collision and rewrites the copied root to its reserved ID", () => {
        const source = "copy-dependency-collision-source";
        const target = "copy-dependency-collision-target";
        createModule(source);
        createModule(target);
        saveEntity(source, entity("spell", "damage", "shared-dependency", { damage: 7 }));
        saveEntity(source, entity("spell", "learn", "dependency-root", { spell: ref("spell", "shared-dependency") }));
        saveEntity(target, entity("spell", "damage", "shared-dependency", { damage: 999 }));
        const occupiedFile = join(modulePath(target), "content", "spell", "shared-dependency.json");
        const occupiedBefore = readFileSync(occupiedFile);

        const result = runCopyBatch(source, "spell", "dependency-root", target, "copied-dependency-root", { mode: "dependencies" });
        const copiedRoot = readEntity(target, "spell", "copied-dependency-root");
        const remappedDependency = copiedRoot?.params?.spell?.id;

        assert.notEqual(remappedDependency, "shared-dependency", "dependency collision must reserve a new ID");
        assert.ok(result.copied.some((entry) => entry.kind === "spell" && entry.id === remappedDependency));
        assert.equal(readEntity(target, "spell", "shared-dependency")?.params?.damage, 999);
        assert.ok(readFileSync(occupiedFile).equals(occupiedBefore));
        assert.equal(readEntity(target, "spell", remappedDependency)?.params?.damage, 7);
    });

    it("indexes addon ItemButton dependencies but never copies custom logic", () => {
        const source = "copy-addon-source";
        const target = "copy-addon-target";
        createModule(source);
        createModule(target);
        saveEntity(source, entity("item", "consumable", "addon-item"));
        saveEntity(source, entity("addon", "screen", "addon-root", {
            screen: {
                id: "root",
                type: "Frame",
                name: "AddonRoot",
                children: [{ type: "ItemButton", itemId: ref("item", "addon-item") }],
            },
        }));
        const sourceAddonDirectory = join(modulePath(source), "addon");
        mkdirSync(sourceAddonDirectory, { recursive: true });
        writeFileSync(join(sourceAddonDirectory, "addon-root.logic.ts"), "// handwritten source logic\n", "utf8");

        const result = runCopyBatch(source, "addon", "addon-root", target, "addon-copy", { mode: "dependencies" });

        assert.deepEqual(readEntity(target, "addon", "addon-copy")?.params?.screen?.children?.[0]?.itemId, ref("item", "addon-item"));
        assert.ok(result.copied.some((entry) => entry.kind === "item" && entry.id === "addon-item"));
        assert.equal(existsSync(join(modulePath(target), "addon", "addon-copy.logic.ts")), false);
    });

    it("retargets owned destination addon logic in the same rollback-safe overwrite transaction", () => {
        const source = "copy-addon-retarget-source";
        const target = "copy-addon-retarget-target";
        const rollbackTarget = "copy-addon-retarget-rollback";
        createModule(source);
        createModule(target);
        createModule(rollbackTarget);
        saveEntity(source, entity("addon", "screen", "source", {
            screen: { id: "root", type: "Frame", name: "NewWindow", children: [] },
        }));

        const seedTarget = (moduleName) => {
            saveEntity(moduleName, entity("addon", "screen", "target", {
                screen: { id: "root", type: "Frame", name: "OldWindow", children: [] },
            }));
            const addonDirectory = join(modulePath(moduleName), "addon");
            mkdirSync(addonDirectory, { recursive: true });
            const logic = join(addonDirectory, "target.logic.ts");
            writeFileSync(logic, 'import { createOldWindow } from "./generated/ui/OldWindow";\ncreateOldWindow();\n', "utf8");
            return logic;
        };

        const logic = seedTarget(target);
        const result = runCopyBatch(source, "addon", "source", target, "target", { overwrite: true, mode: "entity" });
        const retargeted = readFileSync(logic, "utf8");
        assert.equal(result.report.totals.replaced, 1);
        assert.equal(readEntity(target, "addon", "target")?.params?.screen?.name, "NewWindow");
        assert.match(retargeted, /generated\/ui\/NewWindow/);
        assert.match(retargeted, /createNewWindow/);
        assert.doesNotMatch(retargeted, /OldWindow/);

        const rollbackLogic = seedTarget(rollbackTarget);
        const before = snapshotTree(modulePath(rollbackTarget));
        const injected = Object.assign(new Error("INJECTED_ADDON_LOGIC_CRASH"), { code: "INJECTED_ADDON_LOGIC_CRASH" });
        let changedLogic = false;
        assert.throws(
            () => runCopyBatch(source, "addon", "source", rollbackTarget, "target", {
                overwrite: true,
                mode: "entity",
                faults: {
                    afterChange({ change }) {
                        if (change.file !== rollbackLogic) return;
                        changedLogic = true;
                        throw injected;
                    },
                },
            }),
            (error) => error === injected,
        );
        assert.equal(changedLogic, true, "fault must run after the journaled logic rewrite");
        assert.deepEqual(snapshotTree(modulePath(rollbackTarget)), before);
    });

    it("blocks exact addon overwrite when multiple logic paths normalize to the same owner", () => {
        const source = "copy-addon-ambiguous-source";
        const target = "copy-addon-ambiguous-target";
        createModule(source);
        createModule(target);
        saveEntity(source, entity("addon", "screen", "source", {
            screen: { id: "root", type: "Frame", name: "NewWindow", children: [] },
        }));
        saveEntity(target, entity("addon", "screen", "target", {
            screen: { id: "root", type: "Frame", name: "OldWindow", children: [] },
        }));
        const addonDirectory = join(modulePath(target), "addon");
        mkdirSync(addonDirectory, { recursive: true });
        const logic = 'import { createOldWindow } from "./generated/ui/OldWindow";\ncreateOldWindow();\n';
        writeFileSync(join(addonDirectory, "target.logic.ts"), logic, "utf8");
        writeFileSync(join(addonDirectory, "target-.logic.ts"), logic, "utf8");
        const before = snapshotTree(modulePath(target));

        assert.throws(
            () => runCopyBatch(source, "addon", "source", target, "target", { overwrite: true, mode: "entity" }),
            (error) => {
                assert.equal(error?.status, 409);
                assert.equal(error?.code, "BATCH_CONFLICT");
                const conflict = error?.details?.report?.conflicts?.find((entry) => entry.code === "ADDON_LOGIC_OWNERSHIP_AMBIGUOUS");
                assert.equal(conflict?.files?.length, 2);
                return true;
            },
        );
        assert.deepEqual(snapshotTree(modulePath(target)), before);
    });

    it("blocks an orphan addon logic destination instead of adopting or overwriting it", () => {
        const source = "copy-addon-logic-source";
        const target = "copy-addon-logic-target";
        createModule(source);
        mkdirSync(modulePath(target), { recursive: true });
        saveEntity(source, entity("addon", "screen", "logic-source", {
            screen: { id: "root", type: "Frame", name: "LogicSource", children: [] },
        }));
        const targetAddonDirectory = join(modulePath(target), "addon");
        mkdirSync(targetAddonDirectory, { recursive: true });
        const orphanLogic = join(targetAddonDirectory, "blocked.logic.ts");
        writeFileSync(orphanLogic, "// target owner bytes\n", "utf8");
        const before = snapshotTree(modulePath(target));

        assert.throws(
            () => runCopyBatch(source, "addon", "logic-source", target, "blocked", { mode: "entity" }),
            (error) => {
                assert.equal(error.status, 409);
                assert.match(error.code, /CONFLICT|COLLISION|LOGIC/);
                assert.notEqual(error.details?.overwriteAllowed, true);
                return true;
            },
        );
        assert.deepEqual(snapshotTree(modulePath(target)), before);
        assert.equal(readFileSync(orphanLogic, "utf8"), "// target owner bytes\n");
        assert.equal(existsSync(join(modulePath(target), "content")), false, "preflight conflict must not adopt target or create lock parents");
    });

    it("public wrapper treats string overwrite as false", () => {
        const source = "copy-string-overwrite-source";
        const target = "copy-string-overwrite-target";
        createModule(source);
        createModule(target);
        saveEntity(source, entity("spell", "damage", "source", { damage: 4 }));
        saveEntity(target, entity("spell", "damage", "occupied", { damage: 44 }));

        assert.throws(
            () => copyEntity(source, "spell", "source", target, "occupied", { overwrite: "true" }),
            (error) => error.code === "COPY_DESTINATION_EXISTS",
        );
        assert.equal(readEntity(target, "spell", "occupied")?.params?.damage, 44);
    });
});
