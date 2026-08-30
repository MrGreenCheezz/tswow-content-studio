import { strict as assert } from "node:assert";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

const fixtureRoot = mkdtempSync(join(tmpdir(), "studio-b05-http-"));
const install = join(fixtureRoot, "install");
mkdirSync(join(install, "modules"), { recursive: true });
mkdirSync(join(install, "bin", "scripts", "wow", "wotlk", "std"), { recursive: true });
const configPath = join(fixtureRoot, "studio.json");
writeFileSync(configPath, JSON.stringify({ installPath: install, dataset: "", openBrowser: false }), "utf8");
process.env.STUDIO_CONFIG = configPath;

const { runImportBatch } = await import("../server/batch.mjs");
const { createModule, modulePath, readEntity, saveEntity } = await import("../server/project.mjs");
const { startTestServer } = await import("./helpers/server.mjs");

const ref = (local, id) => ({ local, id });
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

describe("B05 HTTP batch contract", () => {
    let studio;

    before(async () => {
        studio = await startTestServer();
    });

    after(async () => {
        await studio?.close();
    });

    it("returns BATCH_PAYLOAD_INVALID with report and writes zero bytes", async () => {
        const moduleName = "http-batch-invalid-import";
        createModule(moduleName);
        const beforeTree = snapshotTree(modulePath(moduleName));

        const response = await studio.request("POST", `/api/modules/${moduleName}/import`, {
            payload: { entities: { spell: [spell("valid-sibling"), null] } },
            overwrite: false,
        });

        assert.equal(response.status, 400);
        assert.equal(response.body?.code, "BATCH_PAYLOAD_INVALID");
        assert.ok(response.body?.report?.invalid?.length > 0);
        assert.equal(response.body?.report?.totals?.written, 0);
        assert.deepEqual(snapshotTree(modulePath(moduleName)), beforeTree);
    });

    it("treats string overwrite as false and exposes a zero-write skip report", async () => {
        const moduleName = "http-batch-string-overwrite";
        createModule(moduleName);
        saveEntity(moduleName, spell("occupied", "damage", { damage: 10 }));

        const response = await studio.request("POST", `/api/modules/${moduleName}/import`, {
            payload: { entities: { spell: [spell("occupied", "damage", { damage: 99 })] } },
            overwrite: "true",
        });

        assert.equal(response.status, 200, response.text);
        assert.equal(response.body?.replaced, 0);
        assert.equal(response.body?.skipped, 1);
        assert.equal(response.body?.report?.totals?.written, 0);
        assert.equal(readEntity(moduleName, "spell", "occupied")?.params?.damage, 10);
    });

    it("rejects unknown copy mode with COPY_MODE_INVALID and no target mutation", async () => {
        const source = "http-batch-mode-source";
        const target = "http-batch-mode-target";
        createModule(source);
        createModule(target);
        saveEntity(source, spell("mode-root"));
        const beforeTree = snapshotTree(modulePath(target));

        const response = await studio.request("POST", `/api/modules/${source}/entities/spell/mode-root/copy`, {
            target,
            newId: "mode-copy",
            mode: "everything-ish",
        });

        assert.equal(response.status, 400);
        assert.equal(response.body?.code, "COPY_MODE_INVALID");
        assert.deepEqual(response.body?.allowed, ["entity", "dependencies"]);
        assert.equal(response.body?.report?.operation, "copy");
        assert.equal(response.body?.report?.totals?.input, 0);
        assert.equal(response.body?.report?.totals?.written, 0);
        assert.deepEqual(snapshotTree(modulePath(target)), beforeTree);
    });

    it("marks only exact root collision as explicitly overwriteable", async () => {
        const source = "http-batch-conflict-source";
        const target = "http-batch-conflict-target";
        createModule(source);
        createModule(target);
        saveEntity(source, spell("copy-source", "damage", { damage: 1 }));
        saveEntity(target, spell("occupied", "damage", { damage: 55 }));
        const beforeTree = snapshotTree(modulePath(target));

        const response = await studio.request("POST", `/api/modules/${source}/entities/spell/copy-source/copy`, {
            target,
            newId: "occupied",
            mode: "entity",
        });

        assert.equal(response.status, 409);
        assert.equal(response.body?.code, "COPY_DESTINATION_EXISTS");
        assert.equal(response.body?.overwriteAllowed, true);
        assert.equal(response.body?.report?.totals?.written, 0);
        assert.deepEqual(snapshotTree(modulePath(target)), beforeTree);
    });

    it("copies a complete dependency closure and returns counts matching the diff", async () => {
        const source = "http-batch-closure-source";
        const target = "http-batch-closure-target";
        createModule(source);
        createModule(target);
        saveEntity(source, spell("closure-dependency"));
        saveEntity(source, spell("closure-root", "learn", { spell: ref("spell", "closure-dependency") }));

        const response = await studio.request("POST", `/api/modules/${source}/entities/spell/closure-root/copy`, {
            target,
            newId: "closure-copy",
            mode: "dependencies",
        });

        assert.equal(response.status, 200, response.text);
        assert.equal(response.body?.copied?.length, 2);
        assert.equal(response.body?.report?.totals?.written, 2);
        assert.equal(response.body?.report?.changes?.length, 2);
        assert.deepEqual(readEntity(target, "spell", "closure-copy")?.params?.spell, ref("spell", "closure-dependency"));
        assert.ok(readEntity(target, "spell", "closure-dependency"));
    });

    it("rejects an incomplete dependency closure with zero writes", async () => {
        const source = "http-batch-missing-source";
        const target = "http-batch-missing-target";
        createModule(source);
        createModule(target);
        saveEntity(source, spell("missing-root", "learn", { spell: ref("spell", "missing-dependency") }));
        const beforeTree = snapshotTree(modulePath(target));

        const response = await studio.request("POST", `/api/modules/${source}/entities/spell/missing-root/copy`, {
            target,
            newId: "missing-copy",
            mode: "dependencies",
        });

        assert.equal(response.status, 409);
        assert.equal(response.body?.code, "BATCH_DEPENDENCY_MISSING");
        assert.equal(response.body?.report?.totals?.written, 0);
        assert.deepEqual(snapshotTree(modulePath(target)), beforeTree);
    });

    it("applies the same kit twice as two disjoint self-contained generations", async () => {
        const moduleName = "http-batch-repeat-kit";
        createModule(moduleName);
        const request = () => studio.request("POST", `/api/modules/${moduleName}/kits/profession`, { prefix: "http-repeat" });

        const first = await request();
        const second = await request();

        assert.equal(first.status, 200, first.text);
        assert.equal(second.status, 200, second.text);
        assert.equal(first.body?.report?.totals?.written, first.body?.created?.length);
        assert.equal(second.body?.report?.totals?.written, second.body?.created?.length);
        assert.equal(second.body.created.some((id) => first.body.created.includes(id)), false);
        const secondCraft = second.body.created.find((id) => id.includes("-craft"));
        const secondRecipes = second.body.created.filter((id) => id.includes("-recipe-"));
        assert.ok(secondCraft);
        assert.ok(secondRecipes.length >= 1);
        for (const recipeId of secondRecipes) {
            assert.deepEqual(readEntity(moduleName, "profession", recipeId)?.params?.customProfession, ref("profession", secondCraft));
        }
    });

    it("server startup recovers a committed batch journal without reverting outputs", async () => {
        const moduleName = "http-batch-startup-recovery";
        createModule(moduleName);
        const injected = Object.assign(new Error("INJECTED_HTTP_COMMITTED_CRASH"), { code: "INJECTED_HTTP_COMMITTED_CRASH" });
        assert.throws(
            () => runImportBatch(moduleName, { entities: { spell: [spell("startup-kept")] } }, {
                faults: { afterCommit() { throw injected; } },
            }),
            (error) => error === injected,
        );
        const transaction = join(modulePath(moduleName), "content", ".studio-batch-transaction");
        assert.equal(existsSync(transaction), true);

        const restarted = await startTestServer();
        await restarted.close();

        assert.equal(existsSync(transaction), false);
        assert.ok(readEntity(moduleName, "spell", "startup-kept"));
    });
});
