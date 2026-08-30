import { strict as assert } from "node:assert";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";

const fixtureRoot = mkdtempSync(join(tmpdir(), "studio-b05-mutation-safety-"));
const install = join(fixtureRoot, "install");
mkdirSync(join(install, "modules"), { recursive: true });
mkdirSync(join(install, "bin", "scripts", "wow", "wotlk", "std"), { recursive: true });
const configPath = join(fixtureRoot, "studio.json");
writeFileSync(configPath, JSON.stringify({ installPath: install, dataset: "", openBrowser: false }), "utf8");
process.env.STUDIO_CONFIG = configPath;

const { acquireProcessLock, releaseProcessLock } = await import("../server/atomic.mjs");
const { runImportBatch, runKitBatch } = await import("../server/batch.mjs");
const { createModule, modulePath, readEntity, saveEntity } = await import("../server/project.mjs");
const { commitEntityRename, previewEntityRename, recoverEntityRename } = await import("../server/refs.mjs");
const { startTestServer } = await import("./helpers/server.mjs");

const transactionDirectory = (moduleName) => join(modulePath(moduleName), "content", ".studio-batch-transaction");
const contentLockDirectory = (moduleName) => join(modulePath(moduleName), "content", ".studio-content.lock");
const spell = (id, damage = 1) => ({
    kind: "spell",
    recipe: "damage",
    id,
    name: { ru: id, en: "" },
    params: { damage },
    enabled: true,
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

function strandCommittedConflict(moduleName, id = "crashed") {
    const injected = Object.assign(new Error("INJECTED_COMMITTED_CRASH"), { code: "INJECTED_COMMITTED_CRASH" });
    assert.throws(
        () => runImportBatch(moduleName, { entities: { spell: [spell(id)] } }, { faults: { afterCommit() { throw injected; } } }),
        (error) => error === injected,
    );
    const output = join(modulePath(moduleName), "content", "spell", `${id}.json`);
    writeFileSync(output, `${JSON.stringify({ ...spell(id, 99), updated: "manual-divergence" }, null, 4)}\n`, "utf8");
    assert.equal(existsSync(join(transactionDirectory(moduleName), "journal.json")), true);
}

function assertRecoveryRequired(error) {
    assert.equal(error?.status, 409);
    assert.equal(error?.code, "BATCH_RECOVERY_REQUIRED");
    return true;
}

after(() => rmSync(fixtureRoot, { recursive: true, force: true }));

describe("B05 pending-batch mutation safety", () => {
    it("blocks PUT after startup cannot recover a divergent committed journal", async () => {
        const moduleName = "batch-safety-put";
        createModule(moduleName);
        strandCommittedConflict(moduleName);
        const beforeStartup = snapshotTree(modulePath(moduleName));
        const studio = await startTestServer();
        try {
            assert.deepEqual(snapshotTree(modulePath(moduleName)), beforeStartup);
            const beforePut = snapshotTree(modulePath(moduleName));
            const response = await studio.request("PUT", `/api/modules/${moduleName}/entities`, { entity: spell("unrelated") });
            assert.equal(response.status, 409);
            assert.equal(response.body?.code, "BATCH_RECOVERY_REQUIRED");
            assert.deepEqual(snapshotTree(modulePath(moduleName)), beforePut);
            assert.equal(readEntity(moduleName, "spell", "unrelated"), undefined);
        } finally {
            await studio.close();
        }
    });

    it("blocks direct and HTTP rename commits while a batch journal is pending", async () => {
        const moduleName = "batch-safety-rename";
        createModule(moduleName);
        const saved = saveEntity(moduleName, spell("rename-old"));
        strandCommittedConflict(moduleName);
        const payload = { newId: "rename-new", entity: { ...saved, id: "rename-new" } };
        const preview = previewEntityRename(moduleName, "spell", saved.id, payload);
        const before = snapshotTree(modulePath(moduleName));

        assert.throws(
            () => commitEntityRename(moduleName, "spell", saved.id, { ...payload, token: preview.token }),
            assertRecoveryRequired,
        );
        assert.throws(() => recoverEntityRename(moduleName), assertRecoveryRequired);

        const studio = await startTestServer();
        try {
            const response = await studio.request("POST", `/api/modules/${moduleName}/entities/spell/${saved.id}/rename`, { ...payload, token: preview.token });
            assert.equal(response.status, 409);
            assert.equal(response.body?.code, "BATCH_RECOVERY_REQUIRED");
        } finally {
            await studio.close();
        }
        assert.deepEqual(snapshotTree(modulePath(moduleName)), before);
        assert.ok(readEntity(moduleName, "spell", saved.id));
        assert.equal(readEntity(moduleName, "spell", "rename-new"), undefined);
    });

    for (const operation of ["adopt", "eject"]) {
        it(`blocks ${operation} while a divergent batch journal is pending`, async () => {
            const moduleName = `batch-safety-${operation}`;
            createModule(moduleName);
            strandCommittedConflict(moduleName);
            const before = snapshotTree(modulePath(moduleName));
            const studio = await startTestServer();
            try {
                const response = await studio.request("POST", `/api/modules/${moduleName}/${operation}`);
                assert.equal(response.status, 409);
                assert.equal(response.body?.code, "BATCH_RECOVERY_REQUIRED");
            } finally {
                await studio.close();
            }
            assert.deepEqual(snapshotTree(modulePath(moduleName)), before);
            assert.equal(existsSync(join(transactionDirectory(moduleName), "journal.json")), true);
        });
    }

    for (const [operation, path] of [
        ["generate", "generate"],
        ["addon build", "addon/build"],
        ["validate", "validate"],
    ]) {
        it(`blocks ${operation} from reading or publishing a divergent batch snapshot`, async () => {
            const moduleName = `batch-safety-${operation.replaceAll(" ", "-")}`;
            createModule(moduleName);
            strandCommittedConflict(moduleName);
            const before = snapshotTree(modulePath(moduleName));
            const studio = await startTestServer();
            try {
                const response = await studio.request("POST", `/api/modules/${moduleName}/${path}`);
                assert.equal(response.status, 409);
                assert.equal(response.body?.code, "BATCH_RECOVERY_REQUIRED");
            } finally {
                await studio.close();
            }
            assert.deepEqual(snapshotTree(modulePath(moduleName)), before);
            assert.equal(existsSync(join(transactionDirectory(moduleName), "journal.json")), true);
        });
    }

    it("returns BATCH_BUSY and preserves a managed module when eject meets an active content lock", async () => {
        const moduleName = "batch-safety-eject-busy";
        createModule(moduleName);
        saveEntity(moduleName, spell("keep"));
        const lock = acquireProcessLock(contentLockDirectory(moduleName));
        const before = snapshotTree(modulePath(moduleName));
        const studio = await startTestServer();
        try {
            const response = await studio.request("POST", `/api/modules/${moduleName}/eject`);
            assert.equal(response.status, 409);
            assert.equal(response.body?.code, "BATCH_BUSY");
            assert.deepEqual(snapshotTree(modulePath(moduleName)), before);
        } finally {
            await studio.close();
            releaseProcessLock(lock);
        }
    });

    it("returns BATCH_BUSY and preserves an unmanaged module when adopt meets an active content lock", async () => {
        const moduleName = "batch-safety-adopt-busy";
        mkdirSync(join(modulePath(moduleName), "content"), { recursive: true });
        const marker = join(modulePath(moduleName), "manual.txt");
        writeFileSync(marker, "keep\n", "utf8");
        const lock = acquireProcessLock(contentLockDirectory(moduleName));
        const before = snapshotTree(modulePath(moduleName));
        const studio = await startTestServer();
        try {
            const response = await studio.request("POST", `/api/modules/${moduleName}/adopt`);
            assert.equal(response.status, 409);
            assert.equal(response.body?.code, "BATCH_BUSY");
            assert.deepEqual(snapshotTree(modulePath(moduleName)), before);
        } finally {
            await studio.close();
            releaseProcessLock(lock);
        }
    });

    it("adopts and ejects under the content lock without leaving lock or marker directories", async () => {
        const moduleName = "batch-safety-adopt-eject-success";
        mkdirSync(modulePath(moduleName), { recursive: true });
        writeFileSync(join(modulePath(moduleName), "manual.txt"), "keep\n", "utf8");
        const studio = await startTestServer();
        try {
            const adopted = await studio.request("POST", `/api/modules/${moduleName}/adopt`);
            assert.equal(adopted.status, 200);
            assert.equal(existsSync(join(modulePath(moduleName), "content", "studio.json")), true);
            assert.equal(existsSync(contentLockDirectory(moduleName)), false);

            const ejected = await studio.request("POST", `/api/modules/${moduleName}/eject`);
            assert.equal(ejected.status, 200);
            assert.equal(existsSync(join(modulePath(moduleName), "content")), false);
            assert.equal(readFileSync(join(modulePath(moduleName), "manual.txt"), "utf8"), "keep\n");
        } finally {
            await studio.close();
        }
    });

    it("builds addon output through the pre-acquired content-to-addon lock order", async () => {
        const moduleName = "batch-safety-addon-build-success";
        createModule(moduleName);
        const studio = await startTestServer();
        try {
            const response = await studio.request("POST", `/api/modules/${moduleName}/addon/build`);
            assert.equal(response.status, 200, response.text);
            assert.equal(existsSync(contentLockDirectory(moduleName)), false);
            assert.equal(existsSync(join(modulePath(moduleName), "addon", ".studio-ui.lock")), false);
        } finally {
            await studio.close();
        }
    });

    it("rejects import into a missing module before creating lock or content artifacts", () => {
        const moduleName = "batch-safety-missing-import";
        assert.throws(
            () => runImportBatch(moduleName, { entities: { spell: [spell("never-written")] } }),
            (error) => error?.status === 404 && error?.code === "MODULE_NOT_FOUND",
        );
        assert.equal(existsSync(modulePath(moduleName)), false);
    });

    it("rejects kit application into a missing module before creating lock or content artifacts", () => {
        const moduleName = "batch-safety-missing-kit";
        assert.throws(
            () => runKitBatch(moduleName, { entities: [spell("never-written")] }, "missing"),
            (error) => error?.status === 404 && error?.code === "MODULE_NOT_FOUND",
        );
        assert.equal(existsSync(modulePath(moduleName)), false);
    });
});
