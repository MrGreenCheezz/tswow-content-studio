// Сквозной контракт аддона: Studio source build обязан завершать публикацию
// в dataset, иначе клиент никогда не увидит ни экран, ни slash, ни правки Blizzard.

import { strict as assert } from "node:assert";
import { after, before, describe, it } from "node:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Windows sandbox разрешает дочерний process cwd только по длинному пути; os.tmpdir()
// здесь возвращает короткий 8.3 alias профиля. Временная папка внутри repo удаляется
// after() и не является артефактом проекта.
const testRoot = mkdtempSync(join(process.cwd(), ".tmp-addon-runtime-"));
const install = join(testRoot, "tswow-install");
const config = join(testRoot, "studio.config.json");
const moduleName = "runtime-probe";
const moduleRoot = join(install, "modules", moduleName);
const dataset = join(install, "modules", "default", "datasets", "dataset");
const frameXml = join(dataset, "luaxml", "Interface", "FrameXML");
const frameXmlSource = join(dataset, "luaxml_source", "Interface", "FrameXML");
const finalAddon = join(frameXml, "TSAddons", moduleName, "addon");
const toc = join(frameXml, "FrameXML.toc");

// Минимальный stand-in внешней команды tswow: тест вызывает реальную границу
// runProcess и проверяет именно её опубликованные TOC/Lua-файлы. Production-код
// запускает здесь тот же путь `bin/scripts/runtime/runtime/TSWoW.js`.
const tswowScript = join(install, "bin", "scripts", "runtime", "runtime", "TSWoW.js");

mkdirSync(join(install, "modules"), { recursive: true });
mkdirSync(join(install, "bin", "scripts", "wow", "wotlk", "std"), { recursive: true });
mkdirSync(join(frameXmlSource), { recursive: true });
mkdirSync(join(frameXml), { recursive: true });
mkdirSync(join(install, "bin", "scripts", "runtime", "runtime"), { recursive: true });
writeFileSync(join(dataset, "dataset.conf"), 'Dataset.Modules = ["all"]\n', "utf8");
writeFileSync(join(frameXmlSource, "FrameXML.toc"), "AnimationSystem.lua\n## add new modules above here\n", "utf8");
writeFileSync(toc, "AnimationSystem.lua\n## add new modules above here\n", "utf8");
writeFileSync(
    tswowScript,
    `import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const root = process.cwd();
const moduleName = process.argv.at(-1);
const moduleRoot = join(root, "modules", moduleName);
if (process.env.TSWOW_TEST_FAIL === "1") { console.error("fixture runtime failure"); process.exit(9); }
if (process.argv[2] !== "build" || process.argv[3] !== "addon" || process.argv[4] !== "default.dataset" || !existsSync(join(moduleRoot, "addon", "generated", "ui", "RuntimeProbe.ts")) || !existsSync(join(moduleRoot, "addon", "generated", "ui", "BlizzardBaseTweak.ts"))) process.exitCode = 2;
const finalRoot = join(root, "modules", "default", "datasets", "dataset", "luaxml", "Interface", "FrameXML", "TSAddons", ...moduleName.split("."), "addon");
const toc = join(root, "modules", "default", "datasets", "dataset", "luaxml", "Interface", "FrameXML", "FrameXML.toc");
mkdirSync(finalRoot, { recursive: true });
const tocName = moduleName.split(".").join("\\\\");
// The real TSWoW process owns TS→Lua. This fixture only represents its output
// protocol; it deliberately does not compile or copy Studio source.
const write = (name, content) => { const target = join(finalRoot, ...name.split("/")); mkdirSync(join(target, ".."), { recursive: true }); writeFileSync(target, content, "utf8"); };
write("addon.lua", "-- final addon entrypoint\\n");
const manualSlash = existsSync(join(moduleRoot, "addon", "runtime-probe.logic.ts")) && /SLASH_RUNTIMEPROBE1/.test(readFileSync(join(moduleRoot, "addon", "runtime-probe.logic.ts"), "utf8"));
write("runtime-probe.logic.lua", "tstl_register_module(\\"TSAddons.runtime-probe.addon.runtime-probe.logic\\");" + (manualSlash ? " _G[\\"SLASH_RUNTIMEPROBE1\\"] = \\"/runtimeprobe\\"; SlashCmdList[\\"RUNTIMEPROBE\\"] = function() end;" : "") + "\\n");
write("generated/ui/RuntimeProbe.lua", "tstl_register_module(\\"TSAddons.runtime-probe.addon.generated.ui.RuntimeProbe\\");\\n");
write("generated/ui/BlizzardBaseTweak.lua", "tstl_register_module(\\"TSAddons.runtime-probe.addon.generated.ui.BlizzardBaseTweak\\"); PlayerFrame:ClearAllPoints(); PlayerFrame:SetPoint(\\"TOPLEFT\\", UIParent, \\"TOPLEFT\\", 42, -24);\\n");
write("generated/ui/all-screens.lua", "tstl_register_module(\\"TSAddons.runtime-probe.addon.generated.ui.all-screens\\"); if not _G[\\"SLASH_RUNTIMEPROBE1\\"] then _G[\\"SLASH_RUNTIMEPROBE1\\"] = \\"/runtimeprobe\\"; SlashCmdList[\\"RUNTIMEPROBE\\"] = function() end; end;\\n");
const block = ["## tsaddon-begin: " + moduleName, "TSAddons\\\\" + tocName + "\\\\addon\\\\runtime-probe.logic.lua", "TSAddons\\\\" + tocName + "\\\\addon\\\\generated\\\\ui\\\\RuntimeProbe.lua", "TSAddons\\\\" + tocName + "\\\\addon\\\\generated\\\\ui\\\\BlizzardBaseTweak.lua", "TSAddons\\\\" + tocName + "\\\\addon\\\\generated\\\\ui\\\\all-screens.lua", "TSAddons\\\\" + tocName + "\\\\addon\\\\addon.lua", "## tsaddon-end: " + moduleName].join("\\n");
writeFileSync(toc, "AnimationSystem.lua\\n## add new modules above here\\n" + block + "\\n", "utf8");
`,
    "utf8",
);
writeFileSync(config, `${JSON.stringify({ installPath: install, dataset: "default.dataset", openBrowser: false })}\n`, "utf8");
process.env.STUDIO_CONFIG = config;

const { startTestServer } = await import("./helpers/server.mjs");

function seedDefinition() {
    mkdirSync(join(moduleRoot, "content", "ui"), { recursive: true });
    writeFileSync(
        join(moduleRoot, "content", "ui", "runtime-probe.json"),
        `${JSON.stringify({
            kind: "addon",
            id: moduleName,
            enabled: true,
            name: { ru: "Runtime probe" },
            params: {
                slash: "runtimeprobe",
                screen: {
                    id: "root",
                    type: "Frame",
                    name: "RuntimeProbe",
                    width: 320,
                    height: 180,
                    hidden: true,
                    children: [],
                },
            },
        }, null, 4)}\n`,
        "utf8",
    );
    writeFileSync(
        join(moduleRoot, "content", "ui", "base-tweak.json"),
        `${JSON.stringify({
            kind: "addon",
            id: "base-tweak",
            enabled: true,
            name: { ru: "Base tweak" },
            params: {
                mode: "blizzard",
                tweaks: [{ name: "PlayerFrame", move: true, x: 42, y: -24, point: "TOPLEFT" }],
            },
        }, null, 4)}\n`,
        "utf8",
    );
}

before(() => seedDefinition());

after(() => {
    delete process.env.STUDIO_CONFIG;
    rmSync(testRoot, { recursive: true, force: true });
});

describe("Studio → final addon composition", () => {
    it("build publishes TOC, Lua registration and slash runtime artifacts", async () => {
        const studio = await startTestServer();
        try {
            const response = await studio.request("POST", `/api/modules/${moduleName}/addon/build`);
            assert.equal(response.status, 200, response.text);
            assert.equal(response.body?.packaging?.ok, true, response.text);

            const source = readFileSync(join(moduleRoot, "addon", "generated", "ui", "RuntimeProbe.ts"), "utf8");
            assert.match(source, /function createRuntimeProbe/);
            const logic = readFileSync(join(moduleRoot, "addon", `${moduleName}.logic.ts`), "utf8");
            assert.doesNotMatch(logic, /SLASH_RUNTIMEPROBE1/);
            const aggregate = readFileSync(join(moduleRoot, "addon", "generated", "ui", "all-screens.ts"), "utf8");
            assert.match(aggregate, /if \(!_G\["SLASH_RUNTIMEPROBE1"\]\)/);
            assert.match(aggregate, /_G\["RuntimeProbeScreen"\].*toggle/);
            assert.match(readFileSync(join(moduleRoot, "addon", "generated", "ui", "BlizzardBaseTweak.ts"), "utf8"), /PlayerFrame/);

            // These are the artifacts consumed by FrameXML/client, not Studio's TS source.
            assert.match(readFileSync(toc, "utf8"), new RegExp(`TSAddons\\\\${moduleName}\\\\addon\\\\addon\\.lua`));
            const runtimeFiles = [
                join(finalAddon, "addon.lua"),
                join(finalAddon, `${moduleName}.logic.lua`),
                join(finalAddon, "generated", "ui", "RuntimeProbe.lua"),
                join(finalAddon, "generated", "ui", "BlizzardBaseTweak.lua"),
                join(finalAddon, "generated", "ui", "all-screens.lua"),
            ];
            for (const file of runtimeFiles) {
                assert.equal(existsSync(file), true, `final runtime file missing: ${file}`);
            }
            assert.doesNotMatch(readFileSync(join(finalAddon, `${moduleName}.logic.lua`), "utf8"), /SLASH_RUNTIMEPROBE1/);
            const finalAggregate = readFileSync(join(finalAddon, "generated", "ui", "all-screens.lua"), "utf8");
            assert.match(finalAggregate, /SLASH_RUNTIMEPROBE1/);
            assert.match(finalAggregate, /if not _G/);
            assert.match(readFileSync(join(finalAddon, "generated", "ui", "BlizzardBaseTweak.lua"), "utf8"), /PlayerFrame/);
            assert.match(readFileSync(join(finalAddon, "generated", "ui", "BlizzardBaseTweak.lua"), "utf8"), /SetPoint/);
            assert.match(readFileSync(join(finalAddon, "generated", "ui", "all-screens.lua"), "utf8"), /tstl_register_module/);
        } finally {
            await studio.close();
        }
    });

    it("keeps an existing user logic slash registration without generated duplication", async () => {
        const logicFile = join(moduleRoot, "addon", `${moduleName}.logic.ts`);
        const manualLogic = [
            'import { createRuntimeProbe } from "./generated/ui/RuntimeProbe";',
            "export const runtimeProbe = createRuntimeProbe();",
            '_G["SLASH_RUNTIMEPROBE1"] = "/runtimeprobe";',
            'SlashCmdList["RUNTIMEPROBE"] = () => runtimeProbe.toggle();',
            "",
        ].join("\n");
        writeFileSync(logicFile, manualLogic, "utf8");
        const before = readFileSync(logicFile, "utf8");
        const studio = await startTestServer();
        try {
            const response = await studio.request("POST", `/api/modules/${moduleName}/addon/build`);
            assert.equal(response.status, 200, response.text);
            assert.equal(response.body?.packaging?.ok, true, response.text);
            assert.equal(readFileSync(logicFile, "utf8"), before, "user-owned logic must not be rewritten");
            const aggregate = readFileSync(join(moduleRoot, "addon", "generated", "ui", "all-screens.ts"), "utf8");
            assert.equal((aggregate.match(/SLASH_RUNTIMEPROBE1/g) ?? []).length, 2, "generated aggregate has one guarded registration");
            assert.match(readFileSync(join(finalAddon, `${moduleName}.logic.lua`), "utf8"), /SLASH_RUNTIMEPROBE1/);
            assert.match(readFileSync(join(finalAddon, "generated", "ui", "all-screens.lua"), "utf8"), /if not _G/);
        } finally {
            await studio.close();
        }
    });

    it("returns a finalization error instead of reporting a source-only success", async () => {
        process.env.TSWOW_TEST_FAIL = "1";
        const studio = await startTestServer();
        try {
            const response = await studio.request("POST", `/api/modules/${moduleName}/addon/build`);
            assert.equal(response.status, 422, response.text);
            assert.equal(response.body?.code, "ADDON_FINALIZATION_FAILED", response.text);
            assert.equal(response.body?.finalization?.code, 9, response.text);
            assert.match(response.body?.finalization?.output ?? "", /fixture runtime failure/);
            const app = readFileSync(join(process.cwd(), "web", "app.mjs"), "utf8");
            assert.match(app, /if \(result\.packaging && !result\.packaging\.ok\)/);
            assert.match(app, /toast\(result\.packaging\.summary/);
        } finally {
            await studio.close();
            delete process.env.TSWOW_TEST_FAIL;
        }
    });
});
