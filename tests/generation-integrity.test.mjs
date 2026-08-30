// Генерация не имеет права молча терять включённые записи. Если хотя бы один
// объект повреждён или его emitter упал, старый generated-каталог остаётся
// рабочим, а API отвечает блокирующей диагностикой.

import { strict as assert } from "node:assert";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";

const root = mkdtempSync(join(tmpdir(), "studio-generation-integrity-"));
const install = join(root, "install");
const config = join(root, "studio.config.json");
const moduleName = "generation-integrity-probe";
const moduleRoot = join(install, "modules", moduleName);
const generated = join(moduleRoot, "datascripts", "generated");
const sentinel = join(generated, "last-good.ts");
const brokenEntity = join(moduleRoot, "content", "spell", "broken.json");
const legacyAddonDir = join(moduleRoot, "content", "addon");
const legacyAddonEntity = join(legacyAddonDir, "legacy-screen.json");
const DIAGNOSTIC_KEYS = ["severity", "code", "message", "entity", "path", "hint", "source"];

mkdirSync(join(install, "bin", "scripts", "wow", "wotlk", "std"), { recursive: true });
writeFileSync(join(install, "bin", "scripts", "wow", "wotlk", "std", "probe.d.ts"), "export declare const probe: number;\n", "utf8");
mkdirSync(join(install, "bin", "scripts", "wow", "wotlk", "std", "Spell"), { recursive: true });
writeFileSync(join(install, "bin", "scripts", "wow", "wotlk", "std", "Spell", "AuraType.d.ts"), "", "utf8");
writeFileSync(join(install, "bin", "scripts", "wow", "wotlk", "std", "Spell", "SpellEffectType.d.ts"), "", "utf8");
mkdirSync(join(moduleRoot, "content", "spell"), { recursive: true });
mkdirSync(generated, { recursive: true });
writeFileSync(config, `${JSON.stringify({ installPath: install, openBrowser: false }, null, 4)}\n`, "utf8");
writeFileSync(join(moduleRoot, "content", "studio.json"), `${JSON.stringify({ name: moduleName, version: 1 })}\n`, "utf8");
writeFileSync(brokenEntity, "{broken json", "utf8");
process.env.STUDIO_CONFIG = config;

const { generateModule } = await import("../server/codegen/index.mjs");
const { createStudioServer } = await import("../server/main.mjs");

describe("целостность генерации", () => {
    it("повреждённая включённая запись становится blocker, а не молча исчезает", () => {
        const result = generateModule("probe", { spell: [{ id: "broken", broken: true, error: "Unexpected end" }] }, {});
        assert.equal(result.errors?.length, 1);
        assert.equal(result.errors[0].code, "BROKEN_ENTITY");
        assert.equal(result.errors[0].kind, "spell");
        assert.deepEqual(result.outputs, [], "частичный output нельзя случайно записать");
    });

    it("ошибка emitter становится blocker с идентификатором записи", () => {
        const result = generateModule(
            "probe",
            { generic: [{ kind: "generic", id: "bad-registry", registry: "DefinitelyMissing", name: { ru: "Плохая запись" }, params: {} }] },
            { auras: [], effects: [] },
        );
        assert.equal(result.errors?.length, 1);
        assert.equal(result.errors[0].code, "EMITTER_FAILED");
        assert.equal(result.errors[0].id, "bad-registry");
        assert.ok(result.errors[0].message, "исходная причина emitter должна сохраниться");
        assert.deepEqual(result.outputs, []);
    });

    it("явно выключенная запись не является ошибкой", () => {
        const result = generateModule(
            "probe",
            { spell: [{ kind: "spell", id: "disabled", recipe: "damage", enabled: false, name: { ru: "Выключена" }, params: {} }] },
            {},
        );
        assert.deepEqual(result.errors, []);
        assert.equal(result.excluded?.length, 1);
        assert.equal(result.excluded[0].id, "disabled");
        assert.ok(result.outputs.some((output) => output.file === "module"));
    });

    it("forward local ref становится blocker, а не некомпилируемым warning", () => {
        const result = generateModule(
            "probe",
            {
                spell: [{
                    kind: "spell",
                    id: "forward-transform",
                    recipe: "transform",
                    name: { ru: "Превращение" },
                    params: { creature: { local: "creature", id: "future-creature" } },
                }],
            },
            { auras: [], effects: [] },
        );
        const forward = result.errors?.find((error) => error.code === "FORWARD_LOCAL_REF");
        assert.ok(forward, JSON.stringify(result.errors));
        assert.equal(forward.id, "forward-transform");
        assert.deepEqual(result.outputs, []);
    });
});

describe("HTTP preflight генерации", { concurrency: 1 }, () => {
    let server;
    let base;

    before(async () => {
        server = createStudioServer();
        server.listen(0, "127.0.0.1");
        await once(server, "listening");
        base = `http://127.0.0.1:${server.address().port}`;
    });

    beforeEach(() => {
        rmSync(generated, { recursive: true, force: true });
        mkdirSync(generated, { recursive: true });
        writeFileSync(sentinel, "// last known good\n", "utf8");
        writeFileSync(brokenEntity, "{broken json", "utf8");
        rmSync(join(moduleRoot, "content", "generic"), { recursive: true, force: true });
        rmSync(legacyAddonDir, { recursive: true, force: true });
        rmSync(join(moduleRoot, "content", "ui"), { recursive: true, force: true });
        rmSync(join(moduleRoot, "shared"), { recursive: true, force: true });
        rmSync(join(moduleRoot, "datascripts", "datascripts.ts"), { recursive: true, force: true });
        rmSync(join(moduleRoot, "datascripts", "tsconfig.json"), { force: true });
        rmSync(join(install, "node_modules"), { recursive: true, force: true });
        for (const name of readdirSync(join(install, "modules"))) {
            if (name.startsWith(".studio-validate-")) rmSync(join(install, "modules", name), { recursive: true, force: true });
        }
    });

    after(async () => {
        server.close();
        await once(server, "close");
        delete process.env.STUDIO_CONFIG;
        rmSync(root, { recursive: true, force: true });
    });

    for (const action of ["generate", "validate"]) {
        it(`${action}: отвечает 422 и не меняет последний рабочий output`, async () => {
            const response = await fetch(`${base}/api/modules/${moduleName}/${action}`, { method: "POST" });
            const body = await response.json();
            assert.equal(response.status, 422);
            assert.equal(body.errors?.[0]?.code, "BROKEN_ENTITY");
            assert.deepEqual(Object.keys(body.diagnostics?.[0] ?? {}), DIAGNOSTIC_KEYS, JSON.stringify(body));
            assert.equal(body.diagnostics[0].severity, "blocker");
            assert.equal(body.diagnostics[0].code, "BROKEN_ENTITY");
            assert.equal(body.diagnostics[0].source, "preflight");
            assert.equal(readFileSync(sentinel, "utf8"), "// last known good\n");
            assert.equal(existsSync(join(generated, "module.ts")), false, "частичный module.ts не должен появиться");
        });
    }

    it("HTTP 422 сохраняет legacy errors и добавляет canonical path отсутствующей local ref", async () => {
        writeFileSync(
            brokenEntity,
            `${JSON.stringify({
                kind: "spell",
                id: "missing-reference",
                recipe: "learn",
                name: { ru: "Неизвестное обучение" },
                params: { spell: { local: "spell", id: "does-not-exist" } },
                enabled: true,
            }, null, 4)}\n`,
            "utf8",
        );

        const response = await fetch(`${base}/api/modules/${moduleName}/generate`, { method: "POST" });
        const body = await response.json();
        assert.equal(response.status, 422);

        const legacy = body.errors?.find((error) => error.code === "MISSING_LOCAL_REF");
        assert.ok(legacy, JSON.stringify(body));
        assert.equal(legacy.path, "/params/spell");

        const diagnostic = body.diagnostics?.find((item) => item.code === "MISSING_LOCAL_REF");
        assert.ok(diagnostic, JSON.stringify(body));
        assert.deepEqual(Object.keys(diagnostic), DIAGNOSTIC_KEYS);
        assert.equal(diagnostic.severity, "blocker");
        assert.equal(diagnostic.path, "/params/spell");
        assert.deepEqual(diagnostic.entity, { kind: "spell", id: "missing-reference", label: "Неизвестное обучение" });
        assert.equal(diagnostic.source, "preflight");
        assert.equal(readFileSync(sentinel, "utf8"), "// last known good\n");
        assert.deepEqual(readdirSync(generated).sort(), ["last-good.ts"]);
    });

    it("ошибка emitter через HTTP возвращает 422 и сохраняет последний рабочий output", async () => {
        rmSync(brokenEntity, { force: true });
        const genericDir = join(moduleRoot, "content", "generic");
        mkdirSync(genericDir, { recursive: true });
        writeFileSync(
            join(genericDir, "bad-registry.json"),
            `${JSON.stringify({ kind: "generic", id: "bad-registry", registry: "DefinitelyMissing", name: { ru: "Плохая запись" }, params: {} })}\n`,
            "utf8",
        );

        const response = await fetch(`${base}/api/modules/${moduleName}/generate`, { method: "POST" });
        const body = await response.json();
        assert.equal(response.status, 422);
        assert.equal(body.errors?.[0]?.code, "EMITTER_FAILED");
        assert.equal(readFileSync(sentinel, "utf8"), "// last known good\n");
        assert.deepEqual(readdirSync(generated).sort(), ["last-good.ts"]);
    });

    it("HTTP preflight агрегирует broken JSON и ошибку emitter", async () => {
        const genericDir = join(moduleRoot, "content", "generic");
        mkdirSync(genericDir, { recursive: true });
        writeFileSync(
            join(genericDir, "bad-registry.json"),
            `${JSON.stringify({ kind: "generic", id: "bad-registry", registry: "DefinitelyMissing", name: { ru: "Плохая запись" }, params: {} })}\n`,
            "utf8",
        );

        const response = await fetch(`${base}/api/modules/${moduleName}/generate`, { method: "POST" });
        const body = await response.json();
        assert.equal(response.status, 422);
        const codes = new Set((body.errors ?? []).map((error) => error.code));
        assert.equal(codes.has("BROKEN_ENTITY"), true, JSON.stringify(body));
        assert.equal(codes.has("EMITTER_FAILED"), true, JSON.stringify(body));
        assert.deepEqual(readdirSync(generated).sort(), ["last-good.ts"]);
    });

    it("Validate читает legacy content/addon без скрытой миграции", async () => {
        rmSync(brokenEntity, { force: true });
        mkdirSync(legacyAddonDir, { recursive: true });
        const legacy = `${JSON.stringify({ kind: "addon", id: "legacy-screen", enabled: false, name: { ru: "Старый экран" } }, null, 4)}\n`;
        writeFileSync(legacyAddonEntity, legacy, "utf8");
        writeFileSync(join(legacyAddonDir, "tsconfig.json"), `${JSON.stringify({ compilerOptions: {} })}\n`, "utf8");

        const modulesResponse = await fetch(`${base}/api/modules`);
        const modulesBody = await modulesResponse.json();
        const listed = modulesBody.modules.find((module) => module.name === moduleName);
        assert.equal(listed?.counts?.addon, 1, "служебный tsconfig.json не является экраном Studio");

        const response = await fetch(`${base}/api/modules/${moduleName}/validate`, { method: "POST" });
        assert.equal(response.status, 200, await response.text());
        assert.equal(readFileSync(legacyAddonEntity, "utf8"), legacy);
        assert.equal(existsSync(join(moduleRoot, "content", "ui", "legacy-screen.json")), false);
    });

    it("Validate проверяет staging и при ошибке tsc не меняет рабочий generated", async () => {
        rmSync(brokenEntity, { force: true });
        const datascripts = join(moduleRoot, "datascripts");
        writeFileSync(
            join(datascripts, "tsconfig.json"),
            `${JSON.stringify({ compilerOptions: { target: "es2018", module: "commonjs" }, include: ["**/*.ts"] }, null, 4)}\n`,
            "utf8",
        );
        const compilerDir = join(install, "node_modules", "typescript", "bin");
        mkdirSync(compilerDir, { recursive: true });
        writeFileSync(
            join(compilerDir, "tsc"),
            `process.stderr.write("generated/module.ts(1,1): error TS9999: forced validation failure\\n"); process.exit(2);\n`,
            "utf8",
        );

        const before = readFileSync(sentinel, "utf8");
        const response = await fetch(`${base}/api/modules/${moduleName}/validate`, { method: "POST" });
        const body = await response.json();
        assert.equal(response.status, 200);
        assert.equal(body.ok, false);
        assert.equal(body.errors?.[0]?.code, "TS9999", JSON.stringify(body));
        assert.equal(readFileSync(sentinel, "utf8"), before);
        assert.deepEqual(readdirSync(generated).sort(), ["last-good.ts"]);
        assert.equal(existsSync(join(datascripts, "datascripts.ts")), false, "Validate не должен подключать generated к рабочему entrypoint");
        assert.deepEqual(readdirSync(moduleRoot).filter((name) => name.startsWith(".studio-validate-")), [], "staging должен удаляться");
    });

    it("Validate сохраняет структуру модуля и подключает candidate при entrypoint-only include", async () => {
        rmSync(brokenEntity, { force: true });
        const datascripts = join(moduleRoot, "datascripts");
        const entry = join(datascripts, "datascripts.ts");
        const entryBefore = '// Строка import "./generated"; в комментарии не подключает candidate.\nimport { probe } from "../shared/probe";\nvoid probe;\n';
        mkdirSync(join(moduleRoot, "shared"), { recursive: true });
        writeFileSync(join(moduleRoot, "shared", "probe.ts"), "export const probe = 1;\n", "utf8");
        writeFileSync(entry, entryBefore, "utf8");
        writeFileSync(
            join(datascripts, "tsconfig.json"),
            `${JSON.stringify({ compilerOptions: { target: "es2018", module: "commonjs" }, include: ["datascripts.ts"] }, null, 4)}\n`,
            "utf8",
        );
        const compilerDir = join(install, "node_modules", "typescript", "bin");
        mkdirSync(compilerDir, { recursive: true });
        writeFileSync(
            join(compilerDir, "tsc"),
            [
                'const fs = require("node:fs");',
                'const path = require("node:path");',
                'const endpoint = process.cwd();',
                'const stagedModule = path.dirname(endpoint);',
                'const issues = [];',
                'if (!path.basename(stagedModule).startsWith(".studio-validate-")) issues.push("staging is not a sibling module");',
                'if (!fs.existsSync(path.join(stagedModule, "shared", "probe.ts"))) issues.push("sibling import target was not copied");',
                'if (!fs.existsSync(path.join(endpoint, "generated", "module.ts"))) issues.push("candidate generated is missing");',
                'const entry = fs.readFileSync(path.join(endpoint, "datascripts.ts"), "utf8");',
                'if (!/^\\s*import\\s+["\']\\.\\/generated["\']\\s*;?/m.test(entry)) issues.push("candidate is not connected to entrypoint");',
                'const incremental = process.argv.indexOf("--incremental");',
                'if (incremental < 0 || process.argv[incremental + 1] !== "false") issues.push("incremental output was not disabled");',
                'if (issues.length) { process.stderr.write(`datascripts.ts(1,1): error TS9998: ${issues.join("; ")}\\n`); process.exit(2); }',
                'process.exit(0);',
                '',
            ].join("\n"),
            "utf8",
        );

        const response = await fetch(`${base}/api/modules/${moduleName}/validate`, { method: "POST" });
        const body = await response.json();
        assert.equal(response.status, 200);
        assert.equal(body.ok, true, JSON.stringify(body));
        assert.equal(readFileSync(entry, "utf8"), entryBefore, "рабочий entrypoint не должен меняться");
        assert.deepEqual(
            readdirSync(join(install, "modules")).filter((name) => name.startsWith(".studio-validate-")),
            [],
            "sibling staging должен удаляться",
        );
    });
});
