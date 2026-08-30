// HTTP-контракт B02: draft сохраняется, но preview/generate/validate отвечают
// canonical blocker и не заменяют последний опубликованный generated-код.

import { strict as assert } from "node:assert";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

const root = mkdtempSync(join(process.cwd(), ".tmp-required-fields-http-"));
const install = join(root, "install");
const config = join(root, "studio.config.json");
const moduleName = "required-fields-probe";
const moduleRoot = join(install, "modules", moduleName);
const generated = join(moduleRoot, "datascripts", "generated");
const sentinel = join(generated, "last-good.ts");
const entityFile = join(moduleRoot, "content", "spell", "unfinished-learn.json");
const DIAGNOSTIC_KEYS = ["severity", "code", "message", "entity", "path", "hint", "source"];

mkdirSync(join(install, "bin", "scripts", "wow", "wotlk", "std"), { recursive: true });
mkdirSync(join(moduleRoot, "content"), { recursive: true });
mkdirSync(generated, { recursive: true });
writeFileSync(join(moduleRoot, "content", "studio.json"), `${JSON.stringify({ name: moduleName, version: 1 })}\n`, "utf8");
writeFileSync(config, `${JSON.stringify({ installPath: install, openBrowser: false }, null, 4)}\n`, "utf8");
writeFileSync(sentinel, "// last known good\n", "utf8");
process.env.STUDIO_CONFIG = config;

const { createStudioServer } = await import("../server/main.mjs");

function assertRequiredDiagnostic(body) {
    const diagnostic = body.diagnostics?.find((item) => item.code === "REQUIRED_FIELD");
    assert.ok(diagnostic, JSON.stringify(body));
    assert.deepEqual(Object.keys(diagnostic), DIAGNOSTIC_KEYS);
    assert.equal(diagnostic.severity, "blocker");
    assert.equal(diagnostic.path, "/params/spell");
    assert.deepEqual(diagnostic.entity, { kind: "spell", id: "unfinished-learn", label: "Незаконченный урок" });
    assert.equal(diagnostic.source, "recipe");
}

describe("HTTP required blockers", { concurrency: 1 }, () => {
    let server;
    let base;

    before(async () => {
        server = createStudioServer();
        server.listen(0, "127.0.0.1");
        await once(server, "listening");
        base = `http://127.0.0.1:${server.address().port}`;
    });

    after(async () => {
        server.close();
        await once(server, "close");
        delete process.env.STUDIO_CONFIG;
        rmSync(root, { recursive: true, force: true });
    });

    it("Save разрешён, а preview/generate/validate возвращают 422 без публикации", async () => {
        const entity = {
            kind: "spell",
            id: "unfinished-learn",
            recipe: "learn",
            name: { ru: "Незаконченный урок" },
            params: { spell: 0 },
            enabled: true,
        };
        const save = await fetch(`${base}/api/modules/${moduleName}/entities`, {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ entity }),
        });
        const saved = await save.json();
        assert.equal(save.status, 200, JSON.stringify(saved));
        assert.equal(existsSync(entityFile), true, "draft должен остаться на диске");
        assert.equal(JSON.parse(readFileSync(entityFile, "utf8")).params.spell, 0);

        const preview = await fetch(`${base}/api/modules/${moduleName}/preview`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ entity: saved.entity }),
        });
        const previewBody = await preview.json();
        assert.equal(preview.status, 422, JSON.stringify(previewBody));
        assertRequiredDiagnostic(previewBody);
        assert.equal("code" in previewBody, false, "неполный preview не должен отдавать generated-код");

        for (const action of ["generate", "validate"]) {
            const response = await fetch(`${base}/api/modules/${moduleName}/${action}`, { method: "POST" });
            const body = await response.json();
            assert.equal(response.status, 422, `${action}: ${JSON.stringify(body)}`);
            assertRequiredDiagnostic(body);
            assert.equal(readFileSync(sentinel, "utf8"), "// last known good\n");
            assert.equal(existsSync(join(generated, "module.ts")), false, `${action} не должен публиковать partial output`);
        }
    });
});
