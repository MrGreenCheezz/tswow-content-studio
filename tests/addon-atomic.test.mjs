// generated/ui публикуется одним snapshot, а рукописные addon-файлы входят в rollback.

import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { after, beforeEach, describe, it } from "node:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const testRoot = mkdtempSync(join(tmpdir(), "studio-addon-atomic-"));
const install = join(testRoot, "tswow-install");
const config = join(testRoot, "studio.config.json");
const moduleName = "addon-atomic-probe";
const moduleRoot = join(install, "modules", moduleName);
const addonRoot = join(moduleRoot, "addon");
const generatedParent = join(addonRoot, "generated");
const generated = join(generatedParent, "ui");
const entry = join(addonRoot, "addon.ts");
const customLogic = join(addonRoot, "panel.logic.ts");

mkdirSync(join(install, "modules"), { recursive: true });
mkdirSync(join(install, "bin", "scripts", "wow", "wotlk", "std"), { recursive: true });
mkdirSync(join(install, "bin", "include-addon"), { recursive: true });
writeFileSync(join(install, "bin", "include-addon", "global.d.ts"), "// global types\n", "utf8");
writeFileSync(config, `${JSON.stringify({ installPath: install, openBrowser: false })}\n`, "utf8");
process.env.STUDIO_CONFIG = config;

const { buildAddon, recoverAddonGeneratedSnapshot, typecheckAddon, writeAddonGeneratedSnapshot } = await import("../server/addon.mjs");
const { acquireProcessLock, releaseProcessLock } = await import("../server/atomic.mjs");

const entity = {
    kind: "addon",
    id: "panel",
    enabled: true,
    name: { ru: "Панель" },
    params: {},
};

function generatedBytes() {
    if (!existsSync(generated)) return null;
    return Object.fromEntries(readdirSync(generated).sort().map((name) => [name, readFileSync(join(generated, name))]));
}

function studioArtifacts() {
    if (!existsSync(generatedParent)) return [];
    return readdirSync(generatedParent).filter((name) => name.startsWith(".studio-addon-ui-"));
}

function reset({ logic = true, entryText = "// handwritten entry\n" } = {}) {
    rmSync(moduleRoot, { recursive: true, force: true });
    mkdirSync(join(moduleRoot, "content", "ui"), { recursive: true });
    mkdirSync(addonRoot, { recursive: true });
    writeFileSync(join(moduleRoot, "content", "ui", "panel.json"), `${JSON.stringify(entity, null, 4)}\n`, "utf8");
    if (logic) writeFileSync(customLogic, "// handwritten logic\n", "utf8");
    if (entryText !== null) writeFileSync(entry, entryText, "utf8");
}

function seedOldGenerated() {
    mkdirSync(generated, { recursive: true });
    writeFileSync(join(generated, "Old.ts"), "// last-good old screen\n", "utf8");
    writeFileSync(join(generated, "all-screens.ts"), "// last-good index\n", "utf8");
    writeFileSync(join(generated, ".studio-manifest.json"), `${JSON.stringify({
        tool: "tswow-content-studio",
        kind: "addon-generated-ui",
        version: "old",
        files: ["Old.ts", "all-screens.ts"],
    }, null, 4)}\n`, "utf8");
    return generatedBytes();
}

function stagedCandidate() {
    mkdirSync(generatedParent, { recursive: true });
    const staging = mkdtempSync(join(generatedParent, ".studio-addon-ui-"));
    writeAddonGeneratedSnapshot(staging, [
        { file: "Panel.ts", code: "// candidate panel\n" },
        { file: "all-screens.ts", code: "// candidate index\n" },
    ]);
    return staging;
}

function fileState(bytes) {
    return { exists: true, regular: true, bytes: Buffer.from(bytes).toString("base64") };
}

function supportJournal(directory, originalEntry) {
    writeFileSync(join(directory, ".studio-support.json"), `${JSON.stringify({
        tool: "tswow-content-studio",
        kind: "addon-support",
        version: 2,
        entry: {
            path: "addon.ts",
            before: fileState(originalEntry),
            after: fileState("// patched entry\n"),
        },
        created: [
            { path: "new.logic.ts", bytes: Buffer.from("// new stub\n").toString("base64") },
            { path: "tsconfig.json", bytes: Buffer.from("{}\n").toString("base64") },
            { path: "global.d.ts", bytes: Buffer.from("// copied\n").toString("base64") },
        ],
    }, null, 4)}\n`, "utf8");
}

function mutateSupport() {
    writeFileSync(entry, "// patched entry\n", "utf8");
    writeFileSync(join(addonRoot, "new.logic.ts"), "// new stub\n", "utf8");
    writeFileSync(join(addonRoot, "tsconfig.json"), "{}\n", "utf8");
    writeFileSync(join(addonRoot, "global.d.ts"), "// copied\n", "utf8");
}

beforeEach(() => reset());

after(() => {
    delete process.env.STUDIO_CONFIG;
    rmSync(testRoot, { recursive: true, force: true });
});

describe("атомарная публикация addon/generated/ui", () => {
    it("success заменяет полный generated snapshot и сохраняет custom logic", () => {
        seedOldGenerated();
        const logicBefore = readFileSync(customLogic);

        buildAddon(moduleName);

        assert.equal(existsSync(join(generated, "Old.ts")), false, "stale generated TS удалён вместе со старым snapshot");
        assert.equal(existsSync(join(generated, "Panel.ts")), true);
        assert.equal(existsSync(join(generated, "all-screens.ts")), true);
        assert.deepEqual(readFileSync(customLogic), logicBefore);
        assert.match(readFileSync(entry, "utf8"), /^\/\/ handwritten entry/m);
        assert.match(readFileSync(entry, "utf8"), /\.\/generated\/ui\/all-screens/);
        const manifest = JSON.parse(readFileSync(join(generated, ".studio-manifest.json"), "utf8"));
        assert.equal(typeof manifest.version, "string");
        assert.deepEqual(manifest.files, ["Panel.ts", "all-screens.ts"]);
        assert.deepEqual(studioArtifacts(), []);
    });

    it("ошибка до swap оставляет last-good generated, addon.ts и custom logic byte-identical", () => {
        const generatedBefore = seedOldGenerated();
        const entryBefore = readFileSync(entry);
        const logicBefore = readFileSync(customLogic);

        assert.throws(() => buildAddon(moduleName, { faults: { beforeSwap: () => { throw new Error("before swap"); } } }), /before swap/);

        assert.deepEqual(generatedBytes(), generatedBefore);
        assert.deepEqual(readFileSync(entry), entryBefore);
        assert.deepEqual(readFileSync(customLogic), logicBefore);
        assert.equal(existsSync(join(addonRoot, "tsconfig.json")), false);
        assert.equal(existsSync(join(addonRoot, "global.d.ts")), false);
        assert.deepEqual(studioArtifacts(), []);
    });

    it("ошибка после support-записей откатывает entrypoint и удаляет только новые support-файлы", () => {
        reset({ logic: false });
        const generatedBefore = seedOldGenerated();
        const entryBefore = readFileSync(entry);

        assert.throws(() => buildAddon(moduleName, { faults: { afterSupport: () => { throw new Error("after support"); } } }), /after support/);

        assert.deepEqual(generatedBytes(), generatedBefore);
        assert.deepEqual(readFileSync(entry), entryBefore);
        assert.equal(existsSync(customLogic), false);
        assert.equal(existsSync(join(addonRoot, "tsconfig.json")), false);
        assert.equal(existsSync(join(addonRoot, "global.d.ts")), false);
        assert.deepEqual(studioArtifacts(), []);
    });

    it("live process lock не даёт второй публикации удалить чужой fresh staging", () => {
        const generatedBefore = seedOldGenerated();
        const staging = stagedCandidate();
        const lock = acquireProcessLock(join(addonRoot, ".studio-ui.lock"));
        try {
            assert.throws(() => buildAddon(moduleName), (error) => {
                assert.equal(error.code, "STUDIO_LOCK_BUSY");
                assert.equal(error.status, 409);
                assert.match(error.message, /уже собирается другим процессом Studio/);
                assert.equal(error.details.module, moduleName);
                assert.equal(error.details.operation, "build-addon");
                return true;
            });
            assert.equal(existsSync(staging), true);
            assert.deepEqual(generatedBytes(), generatedBefore);
        } finally {
            releaseProcessLock(lock);
            rmSync(staging, { recursive: true, force: true });
        }
        assert.equal(existsSync(join(addonRoot, ".studio-ui.lock")), false);
    });

    it("typecheck без tsconfig остаётся read-only", async () => {
        assert.equal(existsSync(generatedParent), false);

        const result = await typecheckAddon(moduleName);

        assert.equal(result.skipped, true);
        assert.equal(existsSync(generatedParent), false);
        assert.equal(existsSync(join(addonRoot, ".studio-ui.lock")), false);
    });

    it("async typecheck удерживает addon lock до завершения compiler process", async () => {
        const compiler = join(install, "node_modules", "typescript", "bin", "tsc");
        mkdirSync(join(install, "node_modules", "typescript", "bin"), { recursive: true });
        writeFileSync(compiler, "setTimeout(() => process.exit(0), 120);\n", "utf8");
        writeFileSync(join(addonRoot, "tsconfig.json"), "{}\n", "utf8");

        const checking = typecheckAddon(moduleName);
        const lockDirectory = join(addonRoot, ".studio-ui.lock");
        assert.equal(existsSync(lockDirectory), true);
        assert.throws(() => buildAddon(moduleName), (error) => error.code === "STUDIO_LOCK_BUSY" && error.details.operation === "build-addon");

        const result = await checking;

        assert.equal(typeof result.ok, "boolean");
        assert.equal(existsSync(lockDirectory), false);
    });

    it("lock завершившегося child process подбирается перед публикацией", () => {
        const generatedBefore = seedOldGenerated();
        const lockDirectory = join(addonRoot, ".studio-ui.lock");
        const atomicUrl = new URL("../server/atomic.mjs", import.meta.url).href;
        const child = spawnSync(process.execPath, [
            "--input-type=module",
            "--eval",
            `import { acquireProcessLock } from ${JSON.stringify(atomicUrl)}; acquireProcessLock(${JSON.stringify(lockDirectory)});`,
        ], { encoding: "utf8" });
        assert.equal(child.status, 0, child.stderr);
        assert.equal(existsSync(lockDirectory), true);

        buildAddon(moduleName);

        assert.equal(existsSync(lockDirectory), false);
        assert.notDeepEqual(generatedBytes(), generatedBefore);
        assert.equal(existsSync(join(generated, "Panel.ts")), true);
    });

    it("recovery до commit восстанавливает generated и persistent support journal", () => {
        const generatedBefore = seedOldGenerated();
        const entryBefore = readFileSync(entry, "utf8");
        const logicBefore = readFileSync(customLogic);
        const staging = stagedCandidate();
        const backup = `${staging}-backup`;
        renameSync(generated, backup);
        supportJournal(backup, entryBefore);
        renameSync(staging, generated);
        mutateSupport();

        const result = recoverAddonGeneratedSnapshot(generated);

        assert.equal(result.action, "rolled-back");
        assert.deepEqual(generatedBytes(), generatedBefore);
        assert.equal(readFileSync(entry, "utf8"), entryBefore);
        assert.deepEqual(readFileSync(customLogic), logicBefore);
        assert.equal(existsSync(join(addonRoot, "new.logic.ts")), false);
        assert.equal(existsSync(join(addonRoot, "tsconfig.json")), false);
        assert.equal(existsSync(join(addonRoot, "global.d.ts")), false);
        assert.equal(existsSync(join(generated, ".studio-support.json")), false);
        assert.deepEqual(studioArtifacts(), []);
    });

    it("recovery отказывается затирать ручные правки после crash и не начинает rollback", () => {
        seedOldGenerated();
        const entryBefore = readFileSync(entry, "utf8");
        const staging = stagedCandidate();
        const backup = `${staging}-backup`;
        renameSync(generated, backup);
        supportJournal(backup, entryBefore);
        renameSync(staging, generated);
        mutateSupport();
        writeFileSync(entry, "// manual edit after crash\n", "utf8");
        writeFileSync(join(addonRoot, "new.logic.ts"), "// manual logic after crash\n", "utf8");
        const candidateBefore = generatedBytes();
        const backupBefore = Object.fromEntries(readdirSync(backup).sort().map((name) => [name, readFileSync(join(backup, name))]));

        assert.throws(() => recoverAddonGeneratedSnapshot(generated), (error) => {
            assert.equal(error.code, "STUDIO_RECOVERY_CONFLICT");
            assert.ok(error.files.includes(entry));
            assert.ok(error.files.includes(join(addonRoot, "new.logic.ts")));
            return true;
        });

        assert.deepEqual(generatedBytes(), candidateBefore);
        assert.deepEqual(Object.fromEntries(readdirSync(backup).sort().map((name) => [name, readFileSync(join(backup, name))])), backupBefore);
        assert.equal(readFileSync(entry, "utf8"), "// manual edit after crash\n");
        assert.equal(readFileSync(join(addonRoot, "new.logic.ts"), "utf8"), "// manual logic after crash\n");
        assert.equal(readFileSync(join(addonRoot, "tsconfig.json"), "utf8"), "{}\n");
        assert.equal(readFileSync(join(addonRoot, "global.d.ts"), "utf8"), "// copied\n");
    });

    it("recovery missing committed target возвращает согласованную last-good пару", () => {
        const generatedBefore = seedOldGenerated();
        const entryBefore = readFileSync(entry, "utf8");
        const staging = stagedCandidate();
        const backup = `${staging}-backup`;
        renameSync(generated, backup);
        supportJournal(backup, entryBefore);
        renameSync(staging, generated);
        mutateSupport();
        renameSync(backup, `${backup}-committed`);
        rmSync(generated, { recursive: true, force: true });

        const result = recoverAddonGeneratedSnapshot(generated);

        assert.equal(result.action, "restored-committed");
        assert.deepEqual(generatedBytes(), generatedBefore);
        assert.equal(readFileSync(entry, "utf8"), entryBefore);
        assert.equal(existsSync(join(addonRoot, "new.logic.ts")), false);
        assert.equal(existsSync(join(addonRoot, "tsconfig.json")), false);
        assert.equal(existsSync(join(addonRoot, "global.d.ts")), false);
        assert.deepEqual(studioArtifacts(), []);
    });

    it("первая публикация до commit целиком откатывает candidate и support", () => {
        const entryBefore = readFileSync(entry, "utf8");
        const staging = stagedCandidate();
        const marker = `${staging}-no-previous`;
        mkdirSync(marker);
        supportJournal(marker, entryBefore);
        renameSync(staging, generated);
        mutateSupport();

        const result = recoverAddonGeneratedSnapshot(generated);

        assert.equal(result.action, "discarded-first");
        assert.equal(existsSync(generated), false);
        assert.equal(readFileSync(entry, "utf8"), entryBefore);
        assert.equal(existsSync(join(addonRoot, "new.logic.ts")), false);
        assert.equal(existsSync(join(addonRoot, "tsconfig.json")), false);
        assert.equal(existsSync(join(addonRoot, "global.d.ts")), false);
        assert.deepEqual(studioArtifacts(), []);
    });

    it("первая committed публикация с полным manifest сохраняет candidate и support", () => {
        const entryBefore = readFileSync(entry, "utf8");
        const staging = stagedCandidate();
        const marker = `${staging}-no-previous`;
        mkdirSync(marker);
        supportJournal(marker, entryBefore);
        renameSync(staging, generated);
        mutateSupport();
        renameSync(marker, `${marker}-committed`);
        const candidateBefore = generatedBytes();

        const result = recoverAddonGeneratedSnapshot(generated);

        assert.equal(result.action, "cleaned-committed");
        assert.deepEqual(generatedBytes(), candidateBefore);
        assert.equal(readFileSync(entry, "utf8"), "// patched entry\n");
        assert.equal(readFileSync(join(addonRoot, "new.logic.ts"), "utf8"), "// new stub\n");
        assert.equal(readFileSync(join(addonRoot, "tsconfig.json"), "utf8"), "{}\n");
        assert.equal(readFileSync(join(addonRoot, "global.d.ts"), "utf8"), "// copied\n");
        assert.deepEqual(studioArtifacts(), []);
    });

    it("первая committed публикация с неполным manifest откатывает support", () => {
        const entryBefore = readFileSync(entry, "utf8");
        const staging = stagedCandidate();
        const marker = `${staging}-no-previous`;
        mkdirSync(marker);
        supportJournal(marker, entryBefore);
        renameSync(staging, generated);
        mutateSupport();
        renameSync(marker, `${marker}-committed`);
        rmSync(join(generated, "Panel.ts"));

        const result = recoverAddonGeneratedSnapshot(generated);

        assert.equal(result.action, "discarded-invalid-committed-first");
        assert.equal(existsSync(generated), false);
        assert.equal(readFileSync(entry, "utf8"), entryBefore);
        assert.equal(existsSync(join(addonRoot, "new.logic.ts")), false);
        assert.equal(existsSync(join(addonRoot, "tsconfig.json")), false);
        assert.equal(existsSync(join(addonRoot, "global.d.ts")), false);
        assert.deepEqual(studioArtifacts(), []);
    });
});
