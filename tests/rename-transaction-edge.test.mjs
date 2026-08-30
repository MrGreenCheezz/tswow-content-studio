import { strict as assert } from "node:assert";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";

const root = mkdtempSync(join(tmpdir(), "studio-rename-edge-"));
const install = join(root, "install");
const wow = join(install, "bin", "scripts", "wow");
const wotlk = join(wow, "wotlk");
const std = join(wotlk, "std");
mkdirSync(join(install, "modules"), { recursive: true });
mkdirSync(std, { recursive: true });

// Минимальный runtime catalog: нужен, чтобы transaction действительно прошла
// через generic target, а не через подменённый pure-index из другого теста.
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
        "export declare class ProbeEntity {",
        "    get Link(): RefStatic<ProbeEntity, Spell>;",
        "}",
        "export declare class RegistryStaticBase<T> {",
        "    create(mod: string, id: string, parent?: number): T;",
        "}",
        "export declare class ProbeRegistryClass extends RegistryStaticBase<ProbeEntity> {}",
        "",
    ].join("\n"),
    "utf8",
);

const configPath = join(root, "studio.json");
writeFileSync(configPath, JSON.stringify({ installPath: install, dataset: "", openBrowser: false }), "utf8");
process.env.STUDIO_CONFIG = configPath;

const { createModule, readEntity, saveEntity } = await import("../server/project.mjs");
const { commitEntityRename, previewEntityRename, recoverEntityRename, withEntityWriteLock } = await import("../server/refs.mjs");
const { startTestServer } = await import("./helpers/server.mjs");

const ref = (local, id) => ({ local, id });
const moduleRoot = (moduleName) => join(install, "modules", moduleName);
const transactionDir = (moduleName) => join(moduleRoot(moduleName), "content", ".studio-rename-transaction");
const historyDir = (moduleName, kind, id) => join(moduleRoot(moduleName), "content", ".history", kind, id);

const spell = (id, recipe = "damage", params = {}, extra = {}) => ({
    kind: "spell",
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
        const entries = readdirSync(current, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name, "en"));
        for (const entry of entries) {
            const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
            const file = join(current, entry.name);
            if (entry.isDirectory()) {
                result.push({ path: relative, type: "directory" });
                visit(file, relative);
            } else if (entry.isFile()) {
                result.push({ path: relative, type: "file", bytes: readFileSync(file).toString("base64") });
            } else if (entry.isSymbolicLink()) {
                result.push({ path: relative, type: "symlink" });
            } else {
                result.push({ path: relative, type: "other" });
            }
        }
    };
    visit(directory);
    return result;
}

function renamePayload(saved, newId) {
    const entity = { ...saved, id: newId };
    return { entity, newId };
}

function previewAndCommit(moduleName, kind, oldId, payload, options) {
    const preview = previewEntityRename(moduleName, kind, oldId, payload);
    return commitEntityRename(moduleName, kind, oldId, { ...payload, token: preview.token }, options);
}

after(() => rmSync(root, { recursive: true, force: true }));

describe("transactional rename edge cases", () => {
    it("commit переписывает self-reference внутри самой переименованной записи", () => {
        const moduleName = "rename-self-ref";
        createModule(moduleName);
        const saved = saveEntity(moduleName, spell("old-self", "learn", { spell: ref("spell", "old-self") }));
        const result = previewAndCommit(moduleName, "spell", saved.id, renamePayload(saved, "new-self"));

        assert.equal(result.renamed, true);
        assert.equal(readEntity(moduleName, "spell", "old-self"), undefined);
        const renamed = readEntity(moduleName, "spell", "new-self");
        assert.ok(renamed);
        assert.deepEqual(renamed.params.spell, ref("spell", "new-self"));
        assert.deepEqual(result.entity.params.spell, ref("spell", "new-self"));
    });

    it("commit generic target использует его runtime registry и сохраняет registry data", () => {
        const moduleName = "rename-generic-target";
        createModule(moduleName);
        saveEntity(moduleName, spell("linked-spell"));
        const saved = saveEntity(moduleName, {
            kind: "generic",
            id: "old-registry-entry",
            registry: "ProbeRegistry",
            mode: "create",
            name: { ru: "Registry entry", en: "" },
            params: {
                createExtra: {},
                values: { Link: ref("spell", "linked-spell") },
                lists: {},
                effectOverrides: [],
            },
            enabled: true,
        });

        previewAndCommit(moduleName, "generic", saved.id, renamePayload(saved, "new-registry-entry"));

        assert.equal(readEntity(moduleName, "generic", "old-registry-entry"), undefined);
        const renamed = readEntity(moduleName, "generic", "new-registry-entry");
        assert.equal(renamed.registry, "ProbeRegistry");
        assert.deepEqual(renamed.params.values.Link, ref("spell", "linked-spell"));
    });

    it("addon auto screen name и logic imports следуют за новым ID", () => {
        const moduleName = "rename-addon-auto-name";
        createModule(moduleName);
        const saved = saveEntity(moduleName, {
            kind: "addon",
            recipe: "screen",
            id: "old-id",
            name: { ru: "Old screen", en: "" },
            params: { screen: { id: "root", type: "Frame", name: "OldId", children: [] } },
            enabled: true,
        });
        const addonDirectory = join(moduleRoot(moduleName), "addon");
        const oldLogic = join(addonDirectory, "old-id.logic.ts");
        mkdirSync(addonDirectory, { recursive: true });
        writeFileSync(oldLogic, 'import { createOldId } from "./generated/ui/OldId";\nexport const screen = createOldId({});\n', "utf8");
        const payload = renamePayload({ ...saved, params: { ...saved.params, screen: { ...saved.params.screen, name: "OldId" } } }, "new-id");

        const preview = previewEntityRename(moduleName, "addon", saved.id, payload);
        assert.equal(preview.addonLogic?.retargeted, true);
        const result = commitEntityRename(moduleName, "addon", saved.id, { ...payload, token: preview.token });

        assert.equal(result.entity.params.screen.name, "NewId");
        assert.equal(existsSync(oldLogic), false);
        const newLogic = readFileSync(join(addonDirectory, "new-id.logic.ts"), "utf8");
        assert.match(newLogic, /generated\/ui\/NewId/);
        assert.match(newLogic, /createNewId\(/);
    });

    it("stale updated блокируется до записи и оставляет дерево byte-for-byte прежним", () => {
        const moduleName = "rename-stale-updated";
        createModule(moduleName);
        const saved = saveEntity(moduleName, spell("stale-source"));
        const before = snapshotTree(moduleRoot(moduleName));
        const payload = renamePayload({ ...saved, updated: "1900-01-01T00:00:00.000Z" }, "stale-destination");

        assert.throws(
            () => previewEntityRename(moduleName, "spell", saved.id, payload),
            (error) => {
                assert.equal(error.code, "RENAME_SOURCE_STALE");
                assert.equal(error.status, 409);
                return true;
            },
        );
        assert.deepEqual(snapshotTree(moduleRoot(moduleName)), before);
    });

    it("commit переносит вложенную историю с точными именами и байтами", () => {
        const moduleName = "rename-nested-history";
        createModule(moduleName);
        const saved = saveEntity(moduleName, spell("history-old"));
        const oldHistory = historyDir(moduleName, "spell", saved.id);
        const firstBytes = Buffer.from("{\"snapshot\":\"root\"}\n", "utf8");
        const deepBytes = Buffer.from("{\"snapshot\":\"deep\"}\n", "utf8");
        mkdirSync(join(oldHistory, "branch", "leaf"), { recursive: true });
        writeFileSync(join(oldHistory, "root.json"), firstBytes);
        writeFileSync(join(oldHistory, "branch", "leaf", "deep.json"), deepBytes);

        previewAndCommit(moduleName, "spell", saved.id, renamePayload(saved, "history-new"));

        const newHistory = historyDir(moduleName, "spell", "history-new");
        assert.equal(existsSync(oldHistory), false, "старое дерево истории не должно оставлять пустые вложенные каталоги");
        assert.deepEqual(readFileSync(join(newHistory, "root.json")), firstBytes);
        assert.deepEqual(readFileSync(join(newHistory, "branch", "leaf", "deep.json")), deepBytes);
    });

    it("snapshot текущей записи не сталкивается с переносимым history timestamp", () => {
        const moduleName = "rename-history-reservation";
        createModule(moduleName);
        const saved = saveEntity(moduleName, spell("reservation-old"));
        const fixedIso = "2026-08-30T01:02:03.004Z";
        const stamp = fixedIso.replace(/[:.]/g, "-");
        const oldHistory = historyDir(moduleName, "spell", saved.id);
        mkdirSync(oldHistory, { recursive: true });
        const movedBytes = Buffer.from("{\"snapshot\":\"same-stamp\"}\n", "utf8");
        writeFileSync(join(oldHistory, `${stamp}.json`), movedBytes);
        const payload = renamePayload(saved, "reservation-new");
        const preview = previewEntityRename(moduleName, "spell", saved.id, payload);
        const NativeDate = globalThis.Date;
        globalThis.Date = class FixedDate extends NativeDate {
            constructor(...args) { super(...(args.length ? args : [fixedIso])); }
            static now() { return new NativeDate(fixedIso).valueOf(); }
        };
        try {
            commitEntityRename(moduleName, "spell", saved.id, { ...payload, token: preview.token });
        } finally {
            globalThis.Date = NativeDate;
        }

        const renamedHistory = historyDir(moduleName, "spell", "reservation-new");
        assert.deepEqual(readFileSync(join(renamedHistory, `${stamp}.json`)), movedBytes);
        assert.ok(existsSync(join(renamedHistory, `${stamp}-2.json`)), "current target snapshot должен получить свободное имя");
    });

    it("beforeCommit fault откатывает полную after-смесь файлов и вложенных каталогов", () => {
        const moduleName = "rename-before-commit-tree";
        createModule(moduleName);
        const saved = saveEntity(moduleName, spell("before-commit-old"));
        saveEntity(moduleName, spell("before-commit-consumer", "learn", { spell: ref("spell", saved.id) }));
        const oldHistory = historyDir(moduleName, "spell", saved.id);
        mkdirSync(join(oldHistory, "nested", "empty"), { recursive: true });
        writeFileSync(join(oldHistory, "nested", "audit.json"), "{\"audit\":true}\n", "utf8");
        const before = snapshotTree(moduleRoot(moduleName));
        const payload = renamePayload(saved, "before-commit-new");
        const preview = previewEntityRename(moduleName, "spell", saved.id, payload);

        assert.throws(() => commitEntityRename(moduleName, "spell", saved.id, { ...payload, token: preview.token }, {
            faults: { beforeCommit() { throw new Error("INJECTED_BEFORE_COMMIT_FAULT"); } },
        }), /INJECTED_BEFORE_COMMIT_FAULT/);

        assert.equal(existsSync(transactionDir(moduleName)), false);
        assert.deepEqual(snapshotTree(moduleRoot(moduleName)), before);
    });

    it("явный recovery после mid-commit conflict возвращает точное вложенное дерево", () => {
        const moduleName = "rename-recovery-tree";
        createModule(moduleName);
        const saved = saveEntity(moduleName, spell("recovery-old"));
        saveEntity(moduleName, spell("recovery-consumer", "learn", { spell: ref("spell", saved.id) }));
        const oldHistory = historyDir(moduleName, "spell", saved.id);
        mkdirSync(join(oldHistory, "nested", "deeper"), { recursive: true });
        writeFileSync(join(oldHistory, "nested", "deeper", "audit.json"), "{\"audit\":true}\n", "utf8");
        const before = snapshotTree(moduleRoot(moduleName));
        const payload = renamePayload(saved, "recovery-new");
        const preview = previewEntityRename(moduleName, "spell", saved.id, payload);
        let interrupted = null;

        assert.throws(
            () => commitEntityRename(
                moduleName,
                "spell",
                saved.id,
                { ...payload, token: preview.token },
                {
                    faults: {
                        afterChange({ index, change }) {
                            if (index !== 0) return;
                            interrupted = { file: change.file, after: Buffer.from(change.after.bytes) };
                            writeFileSync(change.file, "manual divergence during fault", "utf8");
                            const error = new Error("INJECTED_RENAME_FAULT");
                            error.code = "INJECTED_RENAME_FAULT";
                            throw error;
                        },
                    },
                },
            ),
            (error) => {
                assert.equal(error.code, "INJECTED_RENAME_FAULT");
                assert.equal(error.rollbackError?.code, "RENAME_RECOVERY_CONFLICT");
                return true;
            },
        );
        assert.ok(interrupted);
        assert.equal(existsSync(transactionDir(moduleName)), true, "journal нужен для следующего recovery");

        // Возвращаем файл в зафиксированное transaction-after состояние: теперь
        // recovery может доказать, что это его запись, и безопасно откатить её.
        writeFileSync(interrupted.file, interrupted.after);
        assert.deepEqual(recoverEntityRename(moduleName), { recovered: true, action: "rolled-back" });
        assert.equal(existsSync(transactionDir(moduleName)), false);
        assert.deepEqual(snapshotTree(moduleRoot(moduleName)), before);
    });

    it("следующая обычная mutation восстанавливает pending rename под тем же lock", () => {
        const moduleName = "rename-next-mutation-recovery";
        createModule(moduleName);
        const saved = saveEntity(moduleName, spell("next-old"));
        saveEntity(moduleName, spell("next-consumer", "learn", { spell: ref("spell", saved.id) }));
        const before = snapshotTree(moduleRoot(moduleName));
        const payload = renamePayload(saved, "next-new");
        const preview = previewEntityRename(moduleName, "spell", saved.id, payload);
        let interrupted = null;

        assert.throws(() => commitEntityRename(moduleName, "spell", saved.id, { ...payload, token: preview.token }, {
            faults: {
                afterChange({ index, change }) {
                    if (index !== 0) return;
                    interrupted = { file: change.file, after: Buffer.from(change.after.bytes) };
                    writeFileSync(change.file, "manual divergence during next-mutation fault", "utf8");
                    throw new Error("INJECTED_NEXT_MUTATION_FAULT");
                },
            },
        }), (error) => error.message === "INJECTED_NEXT_MUTATION_FAULT" && error.rollbackError?.code === "RENAME_RECOVERY_CONFLICT");

        writeFileSync(interrupted.file, interrupted.after);
        const observed = withEntityWriteLock(moduleName, "spell", () => readEntity(moduleName, "spell", saved.id)?.id);
        assert.equal(observed, saved.id);
        assert.equal(existsSync(transactionDir(moduleName)), false);
        assert.deepEqual(snapshotTree(moduleRoot(moduleName)), before);
    });

    it("recovery удаляет только empty/pre-journal transaction directory", () => {
        const moduleName = "rename-empty-transaction";
        createModule(moduleName);
        const directory = transactionDir(moduleName);

        mkdirSync(directory);
        assert.deepEqual(recoverEntityRename(moduleName), { recovered: true, action: "discarded-pre-journal" });
        assert.equal(existsSync(directory), false);

        mkdirSync(directory);
        writeFileSync(join(directory, ".studio-atomic-123-00000000-0000-4000-8000-000000000000.tmp"), "partial", "utf8");
        assert.deepEqual(recoverEntityRename(moduleName), { recovered: true, action: "discarded-pre-journal" });
        assert.equal(existsSync(directory), false);

        mkdirSync(directory);
        const manual = join(directory, "manual.txt");
        writeFileSync(manual, "do not delete", "utf8");
        assert.throws(
            () => recoverEntityRename(moduleName),
            (error) => {
                assert.equal(error.code, "RENAME_RECOVERY_CONFLICT");
                assert.equal(error.status, 409);
                return true;
            },
        );
        assert.equal(readFileSync(manual, "utf8"), "do not delete");
    });

    it("legacy PUT с previousId требует preview/token и пишет ноль файлов", async () => {
        const moduleName = "rename-http-bypass";
        createModule(moduleName);
        const saved = saveEntity(moduleName, spell("http-old"));
        const before = snapshotTree(moduleRoot(moduleName));
        const studio = await startTestServer();
        try {
            const response = await studio.request("PUT", `/api/modules/${moduleName}/entities`, {
                entity: { ...saved, id: "http-new", previousId: saved.id },
            });
            assert.equal(response.status, 409);
            assert.equal(response.body?.code, "RENAME_PREVIEW_REQUIRED");
        } finally {
            await studio.close();
        }

        assert.deepEqual(snapshotTree(moduleRoot(moduleName)), before);
        assert.ok(readEntity(moduleName, "spell", "http-old"));
        assert.equal(readEntity(moduleName, "spell", "http-new"), undefined);
    });

    it("GET entities/export читает legacy content/addon без скрытой миграции", async () => {
        const moduleName = "rename-readonly-legacy-addon";
        createModule(moduleName);
        const legacyDirectory = join(moduleRoot(moduleName), "content", "addon");
        const currentDirectory = join(moduleRoot(moduleName), "content", "ui");
        const legacyFile = join(legacyDirectory, "legacy-screen.json");
        const legacyBytes = Buffer.from(
            `${JSON.stringify({
                kind: "addon",
                recipe: "screen",
                id: "legacy-screen",
                name: { ru: "Старый экран", en: "" },
                params: { screen: { type: "Frame", name: "LegacyScreen", children: [] } },
                enabled: true,
            }, null, 2)}\n`,
            "utf8",
        );
        mkdirSync(legacyDirectory, { recursive: true });
        writeFileSync(legacyFile, legacyBytes);
        const before = snapshotTree(moduleRoot(moduleName));

        const studio = await startTestServer();
        try {
            const listed = await studio.request("GET", `/api/modules/${moduleName}/entities`);
            assert.equal(listed.status, 200);
            assert.ok(listed.body?.entities?.addon?.some((entry) => entry.id === "legacy-screen"));

            const exported = await studio.request("GET", `/api/modules/${moduleName}/export`);
            assert.equal(exported.status, 200);
            assert.ok(exported.body?.entities?.addon?.some((entry) => entry.id === "legacy-screen"));
        } finally {
            await studio.close();
        }

        assert.deepEqual(snapshotTree(moduleRoot(moduleName)), before);
        assert.deepEqual(readFileSync(legacyFile), legacyBytes);
        assert.equal(existsSync(currentDirectory), false, "read-only GET не должен создавать content/ui");
    });
});
