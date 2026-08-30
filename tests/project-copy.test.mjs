import { strict as assert } from "node:assert";
import { execFile } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, it } from "node:test";
import { STUDIO_ROOT } from "../server/config.mjs";

const run = promisify(execFile);

function makeFixture() {
    const root = mkdtempSync(join(tmpdir(), "studio-project-copy-"));
    const install = join(root, "tswow-install");
    mkdirSync(join(install, "modules"), { recursive: true });
    mkdirSync(join(install, "bin", "scripts", "wow", "wotlk"), { recursive: true });
    writeFileSync(join(install, "bin", "scripts", "wow", "wotlk", "std"), "fixture", "utf8");
    const config = join(root, "studio.config.json");
    writeFileSync(config, `${JSON.stringify({ installPath: install, openBrowser: false })}\n`, "utf8");
    return { root, config };
}

async function evaluate(config, body) {
    const script = `
        import { createModule, copyEntity, listEntities, listHistory, modulePath, readEntity, readHistory, saveEntity } from "./server/project.mjs";
        import { join } from "node:path";
        import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
        const result = await (async () => {\n${body}\n})();
        console.log(JSON.stringify(result));
    `;
    const { stdout } = await run(process.execPath, ["--input-type=module", "-e", script], {
        cwd: STUDIO_ROOT,
        env: { ...process.env, STUDIO_CONFIG: config },
    });
    return JSON.parse(stdout.trim());
}

async function evaluateApi(config, body) {
    const script = `
        import { createModule, modulePath, readEntity } from "./server/project.mjs";
        import { createStudioServer } from "./server/main.mjs";
        import { join } from "node:path";
        import { mkdirSync, writeFileSync } from "node:fs";
        const result = await (async () => {\n${body}\n})();
        console.log(JSON.stringify(result));
    `;
    const { stdout } = await run(process.execPath, ["--input-type=module", "-e", script], {
        cwd: STUDIO_ROOT,
        env: { ...process.env, STUDIO_CONFIG: config },
    });
    return JSON.parse(stdout.trim());
}

async function withFixture(callback) {
    const fixture = makeFixture();
    try {
        return await callback(fixture.config);
    } finally {
        rmSync(fixture.root, { recursive: true, force: true });
    }
}

const sourceEntity = {
    kind: "spell",
    id: "source-spell",
    name: { ru: "Исходное заклинание", en: "Source spell" },
    description: { ru: "Описание", en: "Description" },
    params: { marker: "source" },
};

describe("копирование записей проекта", () => {
    it("копирует свободный id и не переносит служебное владение", async () => {
        const result = await withFixture((config) =>
            evaluate(
                config,
                `
                createModule("source");
                createModule("target");
                const sourcePath = join(modulePath("source"), "content", "spell", "source-spell.json");
                const source = ${JSON.stringify({ ...sourceEntity, updated: "source-revision", previousId: "old-source", renamedFrom: "old-source", movedFrom: "old-source" })};
                mkdirSync(join(modulePath("source"), "content", "spell"), { recursive: true });
                writeFileSync(sourcePath, JSON.stringify(source), "utf8");
                const copied = copyEntity("source", "spell", "source-spell", "target", "copied-spell");
                return { copied, target: readEntity("target", "spell", "copied-spell") };
                `,
            ),
        );

        assert.equal(result.copied.id, "copied-spell");
        assert.equal(result.target.id, "copied-spell");
        assert.deepEqual(result.target.params, sourceEntity.params);
        assert.notEqual(result.target.updated, "source-revision");
        assert.equal(result.target.previousId, undefined);
        assert.equal(result.target.renamedFrom, undefined);
        assert.equal(result.target.movedFrom, undefined);
    });

    it("возвращает 409 для занятого target id и не меняет target", async () => {
        const result = await withFixture((config) =>
            evaluate(
                config,
                `
                createModule("source");
                createModule("target");
                const sourcePath = join(modulePath("source"), "content", "spell", "source-spell.json");
                const targetPath = join(modulePath("target"), "content", "spell", "occupied.json");
                const source = ${JSON.stringify({ ...sourceEntity, updated: "source-revision" })};
                const target = { kind: "spell", id: "occupied", name: { ru: "Не трогать" }, params: { marker: "target" }, updated: "target-revision" };
                mkdirSync(join(modulePath("source"), "content", "spell"), { recursive: true });
                mkdirSync(join(modulePath("target"), "content", "spell"), { recursive: true });
                writeFileSync(sourcePath, JSON.stringify(source), "utf8");
                writeFileSync(targetPath, JSON.stringify(target), "utf8");
                const before = readFileSync(targetPath, "utf8");
                let error;
                try { copyEntity("source", "spell", "source-spell", "target", "occupied"); } catch (caught) { error = { status: caught.status, message: caught.message }; }
                return { error, before, after: readFileSync(targetPath, "utf8"), target: readEntity("target", "spell", "occupied"), history: listHistory("target", "spell", "occupied") };
                `,
            ),
        );

        assert.equal(result.error.status, 409);
        assert.match(result.error.message, /occupied/);
        assert.equal(result.after, result.before);
        assert.deepEqual(result.history, []);
        assert.deepEqual(result.target, {
            kind: "spell",
            id: "occupied",
            name: { ru: "Не трогать" },
            params: { marker: "target" },
            updated: "target-revision",
        });
    });

    it("явный overwrite заменяет target и сохраняет его восстанавливаемый snapshot", async () => {
        const result = await withFixture((config) =>
            evaluate(
                config,
                `
                createModule("source");
                createModule("target");
                const sourcePath = join(modulePath("source"), "content", "spell", "source-spell.json");
                const targetPath = join(modulePath("target"), "content", "spell", "occupied.json");
                const source = ${JSON.stringify({ ...sourceEntity, updated: "source-revision" })};
                const target = { kind: "spell", id: "occupied", name: { ru: "Старое содержимое" }, params: { marker: "target" }, updated: "target-revision" };
                mkdirSync(join(modulePath("source"), "content", "spell"), { recursive: true });
                mkdirSync(join(modulePath("target"), "content", "spell"), { recursive: true });
                writeFileSync(sourcePath, JSON.stringify(source), "utf8");
                writeFileSync(targetPath, JSON.stringify(target), "utf8");
                const copied = copyEntity("source", "spell", "source-spell", "target", "occupied", { overwrite: true });
                const versions = listHistory("target", "spell", "occupied");
                return { copied, target: readEntity("target", "spell", "occupied"), versions, snapshot: readHistory("target", "spell", "occupied", versions[0].stamp) };
                `,
            ),
        );

        assert.equal(result.copied.id, "occupied");
        assert.equal(result.target.params.marker, "source");
        assert.notEqual(result.target.updated, "target-revision");
        assert.equal(result.versions.length, 1);
        assert.deepEqual(result.snapshot, {
            kind: "spell",
            id: "occupied",
            name: { ru: "Старое содержимое" },
            params: { marker: "target" },
            updated: "target-revision",
        });
    });

    it("при сбое создания snapshot overwrite не меняет target", async () => {
        const result = await withFixture((config) =>
            evaluate(
                config,
                `
                createModule("source");
                createModule("target");
                const sourcePath = join(modulePath("source"), "content", "spell", "source-spell.json");
                const targetPath = join(modulePath("target"), "content", "spell", "occupied.json");
                const source = ${JSON.stringify({ ...sourceEntity, updated: "source-revision" })};
                const target = { kind: "spell", id: "occupied", name: { ru: "Старое содержимое" }, params: { marker: "target" }, updated: "target-revision" };
                mkdirSync(join(modulePath("source"), "content", "spell"), { recursive: true });
                mkdirSync(join(modulePath("target"), "content", "spell"), { recursive: true });
                writeFileSync(sourcePath, JSON.stringify(source), "utf8");
                writeFileSync(targetPath, JSON.stringify(target), "utf8");
                writeFileSync(join(modulePath("target"), "content", ".history"), "not-a-directory", "utf8");
                const before = readFileSync(targetPath, "utf8");
                let error;
                try { copyEntity("source", "spell", "source-spell", "target", "occupied", { overwrite: true }); } catch (caught) { error = { code: caught.code, message: caught.message }; }
                return { error, before, after: readFileSync(targetPath, "utf8"), target: readEntity("target", "spell", "occupied") };
                `,
            ),
        );

        assert.ok(result.error?.code);
        assert.equal(result.after, result.before);
        assert.deepEqual(result.target, {
            kind: "spell",
            id: "occupied",
            name: { ru: "Старое содержимое" },
            params: { marker: "target" },
            updated: "target-revision",
        });
    });

    it("API принимает overwrite только как явный boolean true", async () => {
        const result = await withFixture((config) =>
            evaluateApi(
                config,
                `
                createModule("source");
                createModule("target");
                const sourcePath = join(modulePath("source"), "content", "spell", "source-spell.json");
                const targetPath = join(modulePath("target"), "content", "spell", "occupied.json");
                const source = ${JSON.stringify({ ...sourceEntity, updated: "source-revision" })};
                const target = { kind: "spell", id: "occupied", name: { ru: "Старое содержимое" }, params: { marker: "target" }, updated: "target-revision" };
                mkdirSync(join(modulePath("source"), "content", "spell"), { recursive: true });
                mkdirSync(join(modulePath("target"), "content", "spell"), { recursive: true });
                writeFileSync(sourcePath, JSON.stringify(source), "utf8");
                writeFileSync(targetPath, JSON.stringify(target), "utf8");
                const server = createStudioServer();
                await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
                const port = server.address().port;
                const request = (overwrite) => fetch("http://127.0.0.1:" + port + "/api/modules/source/entities/spell/source-spell/copy", {
                    method: "POST",
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify({ target: "target", newId: "occupied", overwrite }),
                }).then(async (response) => ({ status: response.status, body: await response.json() }));
                let stringFalse;
                let booleanTrue;
                try {
                    stringFalse = await request("false");
                    booleanTrue = await request(true);
                } finally {
                    await new Promise((resolve) => server.close(resolve));
                }
                return { stringFalse, booleanTrue, target: readEntity("target", "spell", "occupied") };
                `,
            ),
        );

        assert.equal(result.stringFalse.status, 409);
        assert.equal(result.booleanTrue.status, 200);
        assert.equal(result.target.params.marker, "source");
    });

    it("API import не считает строку false разрешением на overwrite", async () => {
        const result = await withFixture((config) =>
            evaluateApi(
                config,
                `
                createModule("target");
                const targetPath = join(modulePath("target"), "content", "spell", "occupied.json");
                const target = { kind: "spell", id: "occupied", name: { ru: "Старое содержимое" }, params: { marker: "target" }, updated: "target-revision" };
                mkdirSync(join(modulePath("target"), "content", "spell"), { recursive: true });
                writeFileSync(targetPath, JSON.stringify(target), "utf8");
                const server = createStudioServer();
                await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
                try {
                    const response = await fetch("http://127.0.0.1:" + server.address().port + "/api/modules/target/import", {
                        method: "POST",
                        headers: { "content-type": "application/json" },
                        body: JSON.stringify({
                            payload: { entities: { spell: [{ ...target, params: { marker: "imported" } }] } },
                            overwrite: "false",
                        }),
                    });
                    return { status: response.status, body: await response.json(), target: readEntity("target", "spell", "occupied") };
                } finally {
                    await new Promise((resolve) => server.close(resolve));
                }
                `,
            ),
        );

        assert.equal(result.status, 200);
        assert.equal(result.body.skipped, 1);
        assert.equal(result.body.replaced, 0);
        assert.equal(result.target.params.marker, "target");
    });

    it("при ошибке atomic commit удаляет только созданный snapshot", async () => {
        const result = await withFixture((config) =>
            evaluate(
                config,
                `
                createModule("target");
                const targetPath = join(modulePath("target"), "content", "spell", "occupied.json");
                const blockedPath = targetPath + ".blocked";
                const priorDir = join(modulePath("target"), "content", ".history", "spell", "occupied");
                const target = { kind: "spell", id: "occupied", name: { ru: "Старое содержимое" }, params: { marker: "target" }, updated: "target-revision" };
                mkdirSync(join(modulePath("target"), "content", "spell"), { recursive: true });
                mkdirSync(priorDir, { recursive: true });
                writeFileSync(targetPath, JSON.stringify(target), "utf8");
                writeFileSync(join(priorDir, "prior.json"), "предыдущая версия", "utf8");
                const replacement = { kind: "spell", id: "occupied", params: { marker: "replacement" } };
                const failingEntity = {
                    ...target,
                    toJSON() {
                        renameSync(targetPath, blockedPath);
                        mkdirSync(targetPath);
                        return replacement;
                    },
                };
                let error;
                try { saveEntity("target", failingEntity, { requireHistory: true }); } catch (caught) { error = caught.message; }
                const versionsAfterFailure = listHistory("target", "spell", "occupied");
                const targetIsDirectory = statSync(targetPath).isDirectory();
                rmSync(targetPath, { recursive: true, force: true });
                renameSync(blockedPath, targetPath);
                return { error, versionsAfterFailure, target: readFileSync(targetPath, "utf8"), prior: readFileSync(join(priorDir, "prior.json"), "utf8"), targetIsDirectory };
                `,
            ),
        );

        assert.ok(result.error);
        assert.equal(result.targetIsDirectory, true);
        assert.deepEqual(result.versionsAfterFailure, [{ stamp: "prior", when: "prior" }]);
        assert.equal(result.prior, "предыдущая версия");
        assert.deepEqual(JSON.parse(result.target), {
            kind: "spell",
            id: "occupied",
            name: { ru: "Старое содержимое" },
            params: { marker: "target" },
            updated: "target-revision",
        });
    });

    it("для копии в том же модуле выбирает свободные -copy и -copy-2", async () => {
        const result = await withFixture((config) =>
            evaluate(
                config,
                `
                createModule("source");
                saveEntity("source", ${JSON.stringify(sourceEntity)});
                const first = copyEntity("source", "spell", "source-spell", "source");
                const second = copyEntity("source", "spell", "source-spell", "source");
                return { ids: [first.id, second.id], idsOnDisk: listEntities("source", "spell").map((entity) => entity.id) };
                `,
            ),
        );

        assert.deepEqual(result.ids, ["source-spell-copy", "source-spell-copy-2"]);
        assert.deepEqual(result.idsOnDisk, ["source-spell", "source-spell-copy", "source-spell-copy-2"]);
    });
});
