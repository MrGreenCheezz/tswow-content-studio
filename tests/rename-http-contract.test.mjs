import { strict as assert } from "node:assert";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

const root = mkdtempSync(join(tmpdir(), "studio-rename-http-"));
const install = join(root, "install");
mkdirSync(join(install, "modules"), { recursive: true });
mkdirSync(join(install, "bin", "scripts", "wow", "wotlk", "std"), { recursive: true });

const configPath = join(root, "studio.json");
writeFileSync(configPath, JSON.stringify({ installPath: install, dataset: "", openBrowser: false }), "utf8");
process.env.STUDIO_CONFIG = configPath;

const { acquireProcessLock, releaseProcessLock } = await import("../server/atomic.mjs");
const { createModule, readEntity, saveEntity } = await import("../server/project.mjs");
const { commitEntityRename, previewEntityRename } = await import("../server/refs.mjs");
const { startTestServer } = await import("./helpers/server.mjs");

const ref = (local, id) => ({ local, id });
const moduleRoot = (moduleName) => join(install, "modules", moduleName);
const historyRoot = (moduleName, kind, id) => join(moduleRoot(moduleName), "content", ".history", kind === "addon" ? "ui" : kind, id);
const entityFile = (moduleName, kind, id) => join(moduleRoot(moduleName), "content", kind === "addon" ? "ui" : kind, `${id}.json`);

const spell = (id, recipe = "damage", params = {}, extra = {}) => ({
    kind: "spell",
    recipe,
    id,
    name: { ru: id, en: "" },
    params,
    enabled: true,
    ...extra,
});

const addon = (id, screenName) => ({
    kind: "addon",
    recipe: "screen",
    id,
    name: { ru: id, en: "" },
    params: {
        screen: {
            id: "root",
            type: "Frame",
            name: screenName,
            children: [],
        },
    },
    enabled: true,
});

function snapshotTree(directory) {
    if (!existsSync(directory)) return [];
    const result = [];
    const visit = (current, prefix = "") => {
        const entries = readdirSync(current, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name, "en"));
        for (const entry of entries) {
            const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
            const path = join(current, entry.name);
            if (entry.isDirectory()) {
                result.push({ path: relative, type: "directory" });
                visit(path, relative);
            } else if (entry.isFile()) {
                result.push({ path: relative, type: "file", bytes: readFileSync(path).toString("base64") });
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

function renameBody(saved, newId) {
    return { newId, entity: { ...saved, id: newId } };
}

async function httpPreview(studio, moduleName, kind, oldId, body) {
    return studio.request("POST", `/api/modules/${moduleName}/entities/${kind}/${oldId}/rename/preview`, body);
}

async function httpCommit(studio, moduleName, kind, oldId, body, token) {
    return studio.request("POST", `/api/modules/${moduleName}/entities/${kind}/${oldId}/rename`, { ...body, token });
}

after(() => rmSync(root, { recursive: true, force: true }));

describe("HTTP contract transactional rename", () => {
    let studio;

    before(async () => {
        studio = await startTestServer();
    });

    after(async () => {
        await studio?.close();
    });

    it("where-used returns canonical impact rows and writes zero bytes", async () => {
        const moduleName = "http-where-used";
        createModule(moduleName);
        saveEntity(moduleName, spell("where-target"));
        saveEntity(moduleName, spell("where-consumer", "learn", { spell: ref("spell", "where-target") }));
        const before = snapshotTree(moduleRoot(moduleName));

        const response = await studio.request("GET", `/api/modules/${moduleName}/entities/spell/where-target/where-used`);

        assert.equal(response.status, 200);
        assert.deepEqual(response.body, {
            target: { kind: "spell", id: "where-target", label: "where-target" },
            references: [{
                op: "reference",
                source: { kind: "spell", id: "where-consumer", label: "where-consumer" },
                target: { kind: "spell", id: "where-target" },
                path: ["params", "spell"],
                pointer: "/params/spell",
                before: ref("spell", "where-target"),
                after: null,
            }],
            totals: { references: 1, entities: 1 },
        });
        assert.deepEqual(snapshotTree(moduleRoot(moduleName)), before);
    });

    it("preview is cancel-equivalent: returns a token without changing the module tree", async () => {
        const moduleName = "http-preview-readonly";
        createModule(moduleName);
        const saved = saveEntity(moduleName, spell("preview-old"));
        saveEntity(moduleName, spell("preview-consumer", "learn", { spell: ref("spell", saved.id) }));
        const body = renameBody(saved, "preview-new");
        const before = snapshotTree(moduleRoot(moduleName));

        const response = await httpPreview(studio, moduleName, "spell", saved.id, body);

        assert.equal(response.status, 200);
        assert.match(response.body?.token ?? "", /^[a-f0-9]{64}$/);
        assert.equal(response.body?.references?.length, 1);
        assert.deepEqual(snapshotTree(moduleRoot(moduleName)), before);
        assert.ok(readEntity(moduleName, "spell", saved.id));
        assert.equal(readEntity(moduleName, "spell", body.newId), undefined);
    });

    it("malformed commit remains a specific 400 even when a token string is supplied", async () => {
        const moduleName = "http-malformed-commit";
        createModule(moduleName);
        const saved = saveEntity(moduleName, spell("malformed-old"));
        const before = snapshotTree(moduleRoot(moduleName));

        const response = await httpCommit(studio, moduleName, "spell", saved.id, { newId: "malformed-new", entity: null }, "not-a-preview-token");

        assert.equal(response.status, 400);
        assert.equal(response.body?.code, "RENAME_ENTITY_REQUIRED");
        assert.deepEqual(snapshotTree(moduleRoot(moduleName)), before);
    });

    it("unknown route kind remains a specific 404 even when a token string is supplied", async () => {
        const moduleName = "http-invalid-kind-commit";
        createModule(moduleName);
        const before = snapshotTree(moduleRoot(moduleName));

        const response = await httpCommit(studio, moduleName, "not-a-kind", "missing", {
            newId: "new-id",
            entity: { kind: "not-a-kind", id: "new-id" },
        }, "not-a-preview-token");

        assert.equal(response.status, 404);
        assert.equal(response.body?.code, "ENTITY_NOT_FOUND");
        assert.deepEqual(snapshotTree(moduleRoot(moduleName)), before);
    });

    it("preview plus commit rewrites dependents and moves target/dependent history", async () => {
        const moduleName = "http-commit-graph";
        createModule(moduleName);
        let saved = saveEntity(moduleName, spell("commit-old"));
        saved = saveEntity(moduleName, { ...saved, name: { ru: "Старая цель", en: "" } });
        saveEntity(moduleName, spell("commit-consumer", "learn", { spell: ref("spell", saved.id) }));
        const body = renameBody(saved, "commit-new");

        const preview = await httpPreview(studio, moduleName, "spell", saved.id, body);
        assert.equal(preview.status, 200);
        assert.deepEqual(preview.body?.references?.[0]?.after, ref("spell", "commit-new"));
        const commit = await httpCommit(studio, moduleName, "spell", saved.id, body, preview.body.token);

        assert.equal(commit.status, 200, commit.text);
        assert.equal(commit.body?.renamed, true);
        assert.equal(commit.body?.entity?.id, "commit-new");
        assert.equal(readEntity(moduleName, "spell", "commit-old"), undefined);
        assert.ok(readEntity(moduleName, "spell", "commit-new"));
        assert.deepEqual(readEntity(moduleName, "spell", "commit-consumer")?.params?.spell, ref("spell", "commit-new"));
        assert.equal(existsSync(historyRoot(moduleName, "spell", "commit-old")), false);
        assert.ok(readdirSync(historyRoot(moduleName, "spell", "commit-new")).length >= 2, "новая история должна содержать старые версии и pre-commit snapshot");
        assert.ok(readdirSync(historyRoot(moduleName, "spell", "commit-consumer")).length >= 1, "зависимая запись должна получить pre-commit snapshot");
    });

    it("commit rejects a token after an unrelated entity appears and writes nothing", async () => {
        const moduleName = "http-stale-inventory";
        createModule(moduleName);
        const saved = saveEntity(moduleName, spell("inventory-old"));
        const body = renameBody(saved, "inventory-new");
        const preview = await httpPreview(studio, moduleName, "spell", saved.id, body);
        assert.equal(preview.status, 200);
        saveEntity(moduleName, spell("late-unrelated"));
        const beforeCommit = snapshotTree(moduleRoot(moduleName));

        const commit = await httpCommit(studio, moduleName, "spell", saved.id, body, preview.body.token);

        assert.equal(commit.status, 409);
        assert.equal(commit.body?.code, "RENAME_PLAN_STALE");
        assert.deepEqual(snapshotTree(moduleRoot(moduleName)), beforeCommit);
    });

    it("commit reports a stale plan when the destination appears after preview", async () => {
        const moduleName = "http-stale-destination";
        createModule(moduleName);
        const saved = saveEntity(moduleName, spell("destination-old"));
        const body = renameBody(saved, "destination-new");
        const preview = await httpPreview(studio, moduleName, "spell", saved.id, body);
        assert.equal(preview.status, 200);
        saveEntity(moduleName, spell("destination-new"));
        const beforeCommit = snapshotTree(moduleRoot(moduleName));

        const commit = await httpCommit(studio, moduleName, "spell", saved.id, body, preview.body.token);

        assert.equal(commit.status, 409);
        assert.equal(commit.body?.code, "RENAME_PLAN_STALE");
        assert.deepEqual(snapshotTree(moduleRoot(moduleName)), beforeCommit);
    });

    it("commit rejects a token after source history changes and writes nothing", async () => {
        const moduleName = "http-stale-history";
        createModule(moduleName);
        const saved = saveEntity(moduleName, spell("history-old"));
        const body = renameBody(saved, "history-new");
        const preview = await httpPreview(studio, moduleName, "spell", saved.id, body);
        assert.equal(preview.status, 200);
        const history = historyRoot(moduleName, "spell", saved.id);
        mkdirSync(history, { recursive: true });
        writeFileSync(join(history, "manual.json"), "{\"manual\":true}\n", "utf8");
        const beforeCommit = snapshotTree(moduleRoot(moduleName));

        const commit = await httpCommit(studio, moduleName, "spell", saved.id, body, preview.body.token);

        assert.equal(commit.status, 409);
        assert.equal(commit.body?.code, "RENAME_PLAN_STALE");
        assert.deepEqual(snapshotTree(moduleRoot(moduleName)), beforeCommit);
    });

    it("commit reports a stale plan when destination history appears after preview", async () => {
        const moduleName = "http-stale-destination-history";
        createModule(moduleName);
        const saved = saveEntity(moduleName, spell("history-destination-old"));
        const body = renameBody(saved, "history-destination-new");
        const preview = await httpPreview(studio, moduleName, "spell", saved.id, body);
        assert.equal(preview.status, 200);
        const destinationHistory = historyRoot(moduleName, "spell", body.newId);
        mkdirSync(destinationHistory, { recursive: true });
        writeFileSync(join(destinationHistory, "manual.json"), "{\"manual\":true}\n", "utf8");
        const beforeCommit = snapshotTree(moduleRoot(moduleName));

        const commit = await httpCommit(studio, moduleName, "spell", saved.id, body, preview.body.token);

        assert.equal(commit.status, 409);
        assert.equal(commit.body?.code, "RENAME_PLAN_STALE");
        assert.deepEqual(snapshotTree(moduleRoot(moduleName)), beforeCommit);
    });

    it("addon commit moves and retargets logic and follows an auto-generated screen name", async () => {
        const moduleName = "http-addon-rename";
        createModule(moduleName);
        const saved = saveEntity(moduleName, addon("old-screen", "OldScreen"));
        const addonDirectory = join(moduleRoot(moduleName), "addon");
        mkdirSync(addonDirectory, { recursive: true });
        const oldLogic = join(addonDirectory, "old-screen.logic.ts");
        const newLogic = join(addonDirectory, "new-screen.logic.ts");
        writeFileSync(oldLogic, 'import { createOldScreen } from "./generated/ui/OldScreen";\nexport const screen = createOldScreen({});\n', "utf8");
        const body = renameBody(saved, "new-screen");

        const preview = await httpPreview(studio, moduleName, "addon", saved.id, body);
        assert.equal(preview.status, 200, preview.text);
        assert.deepEqual(preview.body?.addonLogic, {
            from: "addon/old-screen.logic.ts",
            to: "addon/new-screen.logic.ts",
            retargeted: true,
        });
        const commit = await httpCommit(studio, moduleName, "addon", saved.id, body, preview.body.token);

        assert.equal(commit.status, 200, commit.text);
        assert.equal(readEntity(moduleName, "addon", "old-screen"), undefined);
        assert.equal(readEntity(moduleName, "addon", "new-screen")?.params?.screen?.name, "NewScreen");
        assert.equal(existsSync(oldLogic), false);
        assert.match(readFileSync(newLogic, "utf8"), /generated\/ui\/NewScreen/);
        assert.match(readFileSync(newLogic, "utf8"), /createNewScreen\(/);
    });

    it("commit rejects a token after addon logic changes and preserves that edit", async () => {
        const moduleName = "http-stale-addon-logic";
        createModule(moduleName);
        const saved = saveEntity(moduleName, addon("logic-old", "LogicOld"));
        const addonDirectory = join(moduleRoot(moduleName), "addon");
        mkdirSync(addonDirectory, { recursive: true });
        const logic = join(addonDirectory, "logic-old.logic.ts");
        writeFileSync(logic, 'import { createLogicOld } from "./generated/ui/LogicOld";\ncreateLogicOld({});\n', "utf8");
        const body = renameBody(saved, "logic-new");
        const preview = await httpPreview(studio, moduleName, "addon", saved.id, body);
        assert.equal(preview.status, 200);
        writeFileSync(logic, `${readFileSync(logic, "utf8")}\n// user edit after preview\n`, "utf8");
        const beforeCommit = snapshotTree(moduleRoot(moduleName));

        const commit = await httpCommit(studio, moduleName, "addon", saved.id, body, preview.body.token);

        assert.equal(commit.status, 409);
        assert.equal(commit.body?.code, "RENAME_PLAN_STALE");
        assert.deepEqual(snapshotTree(moduleRoot(moduleName)), beforeCommit);
        assert.match(readFileSync(logic, "utf8"), /user edit after preview/);
    });

    it("commit reports a stale plan when addon logic destination appears after preview", async () => {
        const moduleName = "http-stale-addon-logic-destination";
        createModule(moduleName);
        const saved = saveEntity(moduleName, addon("logic-destination-old", "LogicDestinationOld"));
        const addonDirectory = join(moduleRoot(moduleName), "addon");
        mkdirSync(addonDirectory, { recursive: true });
        const oldLogic = join(addonDirectory, "logic-destination-old.logic.ts");
        const newLogic = join(addonDirectory, "logic-destination-new.logic.ts");
        writeFileSync(oldLogic, 'import { createLogicDestinationOld } from "./generated/ui/LogicDestinationOld";\ncreateLogicDestinationOld({});\n', "utf8");
        const body = renameBody(saved, "logic-destination-new");
        const preview = await httpPreview(studio, moduleName, "addon", saved.id, body);
        assert.equal(preview.status, 200);
        writeFileSync(newLogic, "// user-owned destination created after preview\n", "utf8");
        const beforeCommit = snapshotTree(moduleRoot(moduleName));

        const commit = await httpCommit(studio, moduleName, "addon", saved.id, body, preview.body.token);

        assert.equal(commit.status, 409);
        assert.equal(commit.body?.code, "RENAME_PLAN_STALE");
        assert.deepEqual(snapshotTree(moduleRoot(moduleName)), beforeCommit);
        assert.equal(readFileSync(newLogic, "utf8"), "// user-owned destination created after preview\n");
    });

    it("commit respects the shared content lock and writes zero bytes while it is busy", async () => {
        const moduleName = "http-rename-lock";
        createModule(moduleName);
        const saved = saveEntity(moduleName, spell("lock-old"));
        const body = renameBody(saved, "lock-new");
        const preview = await httpPreview(studio, moduleName, "spell", saved.id, body);
        assert.equal(preview.status, 200);
        const lock = acquireProcessLock(join(moduleRoot(moduleName), "content", ".studio-content.lock"));
        const beforeCommit = snapshotTree(moduleRoot(moduleName));
        try {
            const commit = await httpCommit(studio, moduleName, "spell", saved.id, body, preview.body.token);
            assert.equal(commit.status, 409);
            assert.equal(commit.body?.code, "RENAME_BUSY");
            assert.deepEqual(snapshotTree(moduleRoot(moduleName)), beforeCommit);
        } finally {
            releaseProcessLock(lock);
        }
    });

    it("server startup rolls back a prepared journal once its bytes are provably transaction-owned", async () => {
        const moduleName = "http-startup-recovery";
        createModule(moduleName);
        const saved = saveEntity(moduleName, spell("startup-old"));
        saveEntity(moduleName, spell("startup-consumer", "learn", { spell: ref("spell", saved.id) }));
        const before = snapshotTree(moduleRoot(moduleName));
        const body = renameBody(saved, "startup-new");
        const preview = previewEntityRename(moduleName, "spell", saved.id, body);
        let interrupted;

        assert.throws(
            () => commitEntityRename(moduleName, "spell", saved.id, { ...body, token: preview.token }, {
                faults: {
                    afterChange({ index, change }) {
                        if (index !== 0) return;
                        interrupted = { file: change.file, after: Buffer.from(change.after.bytes) };
                        writeFileSync(change.file, "manual divergence during injected crash", "utf8");
                        const error = new Error("INJECTED_STARTUP_RECOVERY_FAULT");
                        error.code = "INJECTED_STARTUP_RECOVERY_FAULT";
                        throw error;
                    },
                },
            }),
            (error) => error.code === "INJECTED_STARTUP_RECOVERY_FAULT" && error.rollbackError?.code === "RENAME_RECOVERY_CONFLICT",
        );
        assert.ok(interrupted);
        writeFileSync(interrupted.file, interrupted.after);

        const restarted = await startTestServer();
        await restarted.close();

        assert.deepEqual(snapshotTree(moduleRoot(moduleName)), before);
        assert.ok(readEntity(moduleName, "spell", "startup-old"));
        assert.equal(readEntity(moduleName, "spell", "startup-new"), undefined);
    });
});
