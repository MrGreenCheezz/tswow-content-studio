// Публикация generated не должна оставлять рабочий каталог наполовину новым.

import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { after, describe, it } from "node:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = mkdtempSync(join(tmpdir(), "studio-generated-atomic-"));
const install = join(root, "tswow-install");
const config = join(root, "studio.config.json");
const moduleName = "atomic-probe";
const moduleRoot = join(install, "modules", moduleName);
const datascripts = join(moduleRoot, "datascripts");
const generated = join(datascripts, "generated");
const entry = join(datascripts, "datascripts.ts");
const publicationLock = join(moduleRoot, ".studio-generated.lock");
const studioRoot = fileURLToPath(new URL("..", import.meta.url));
const children = new Set();
let childCounter = 0;

mkdirSync(join(install, "bin", "scripts", "wow", "wotlk", "std"), { recursive: true });
mkdirSync(datascripts, { recursive: true });
writeFileSync(config, `${JSON.stringify({ installPath: install, openBrowser: false })}\n`, "utf8");
process.env.STUDIO_CONFIG = config;

const { ensureEntryPoint, listModules, recoverGenerated, writeGenerated, writeGeneratedSnapshot } = await import("../server/project.mjs");
const { acquireProcessLock, releaseProcessLock } = await import("../server/atomic.mjs");

async function startLockOwner({ staging = false } = {}) {
    childCounter += 1;
    const stagingPath = staging ? join(datascripts, `.studio-generated-live-${childCounter}`) : "";
    const script = `
        import { mkdirSync, writeFileSync } from "node:fs";
        import { acquireProcessLock, releaseProcessLock } from "./server/atomic.mjs";
        const lock = acquireProcessLock(process.env.STUDIO_TEST_LOCK);
        if (process.env.STUDIO_TEST_STAGING) {
            mkdirSync(process.env.STUDIO_TEST_STAGING);
            writeFileSync(process.env.STUDIO_TEST_STAGING + "/owned.ts", "// child owns this staging\\n", "utf8");
        }
        process.stdout.write(JSON.stringify({ pid: process.pid, token: lock.token }) + "\\n");
        process.stdin.once("data", () => {
            const released = releaseProcessLock(lock);
            process.exit(released ? 0 : 2);
        });
        process.stdin.resume();
    `;
    const child = spawn(process.execPath, ["--input-type=module", "-e", script], {
        cwd: studioRoot,
        env: {
            ...process.env,
            STUDIO_TEST_LOCK: publicationLock,
            STUDIO_TEST_STAGING: stagingPath,
        },
        stdio: ["pipe", "pipe", "pipe"],
    });
    children.add(child);
    child.once("exit", () => children.delete(child));
    let stdout = "";
    let stderr = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.stdout.setEncoding("utf8");
    const ready = new Promise((resolve, reject) => {
        child.stdout.on("data", (chunk) => {
            stdout += chunk;
            const newline = stdout.indexOf("\n");
            if (newline < 0) return;
            try {
                resolve(JSON.parse(stdout.slice(0, newline)));
            } catch (error) {
                reject(error);
            }
        });
        child.once("exit", (code) => reject(new Error(`lock owner exited before ready (${code}): ${stderr}`)));
        child.once("error", reject);
    });
    return { child, owner: await ready, staging: stagingPath };
}

async function stopLockOwner(child) {
    const exited = once(child, "exit");
    child.stdin.end("release\n");
    const [code] = await exited;
    assert.equal(code, 0);
}

async function killLockOwner(child) {
    const exited = once(child, "exit");
    child.kill("SIGKILL");
    await exited;
}

function generatedBytes() {
    return Object.fromEntries(readdirSync(generated).sort().map((name) => [name, readFileSync(join(generated, name))]));
}

function manifest() {
    return JSON.parse(readFileSync(join(generated, ".studio-manifest.json"), "utf8"));
}

function temporarySiblings() {
    return readdirSync(datascripts).filter((name) => name.startsWith(".studio-generated-"));
}

function resetPublication() {
    for (const name of temporarySiblings()) rmSync(join(datascripts, name), { recursive: true, force: true });
    rmSync(publicationLock, { recursive: true, force: true });
    rmSync(generated, { recursive: true, force: true });
    rmSync(entry, { recursive: true, force: true });
    for (const name of readdirSync(datascripts).filter((item) => item.startsWith("datascripts.ts.tmp-"))) {
        rmSync(join(datascripts, name), { force: true });
    }
}

function seedOldGenerated() {
    resetPublication();
    mkdirSync(generated, { recursive: true });
    writeFileSync(join(generated, "old.ts"), "// old bytes\n", "utf8");
    writeFileSync(join(generated, "index.ts"), 'import "./old";\n', "utf8");
    return generatedBytes();
}

function stagedCandidate(label = "crashed candidate") {
    const staging = mkdtempSync(join(datascripts, ".studio-generated-"));
    writeGeneratedSnapshot(staging, [{ file: "module", code: `// ${label}\n` }]);
    return staging;
}

function writeEntryPointJournal(directory, before, expectedAfter) {
    const state = (text) => text === null
        ? { exists: false, file: false, bytes: null }
        : { exists: true, file: true, bytes: Buffer.from(text).toString("base64") };
    writeFileSync(
        join(directory, ".studio-entrypoint.json"),
        `${JSON.stringify({ version: 2, before: state(before), expectedAfter: state(expectedAfter) }, null, 4)}\n`,
        "utf8",
    );
}

after(async () => {
    const exits = [];
    for (const child of children) {
        exits.push(once(child, "exit"));
        child.kill("SIGKILL");
    }
    await Promise.all(exits);
    delete process.env.STUDIO_CONFIG;
    rmSync(root, { recursive: true, force: true });
});

describe("атомарная публикация generated", () => {
    it("ошибка записи до swap оставляет старые байты и не оставляет staging", () => {
        const before = seedOldGenerated();

        assert.throws(() => writeGenerated(moduleName, [
            { file: "module", code: "// new module\n" },
            { file: "broken", code: undefined },
        ]), TypeError);

        assert.deepEqual(generatedBytes(), before);
        assert.deepEqual(temporarySiblings(), []);
    });

    it("ошибка ensureEntryPoint после swap откатывает новый каталог целиком", () => {
        const before = seedOldGenerated();
        mkdirSync(entry);

        assert.throws(() => writeGenerated(moduleName, [{ file: "module", code: "// new module\n" }]), (error) => {
            assert.ok(error);
            return true;
        });

        assert.deepEqual(generatedBytes(), before);
        assert.equal(statSync(entry).isDirectory(), true);
        assert.equal(existsSync(join(generated, "module.ts")), false);
        assert.deepEqual(temporarySiblings(), []);
    });

    it("успешная публикация атомарно дополняет существующий entrypoint", () => {
        seedOldGenerated();
        writeFileSync(entry, "// handwritten entry\n", "utf8");

        const written = writeGenerated(moduleName, [{ file: "module", code: "// new module\n" }]);

        const text = readFileSync(entry, "utf8");
        assert.match(text, /^\/\/ handwritten entry/m);
        assert.match(text, /import "\.\/generated";/);
        assert.equal(readFileSync(join(generated, "module.ts"), "utf8"), "// new module\n");
        assert.deepEqual(manifest(), {
            tool: "tswow-content-studio",
            version: "0.1.0",
            files: ["index.ts", "module.ts"],
        });
        assert.equal(written.some((file) => file.endsWith(".studio-manifest.json")), false, "manifest не входит в список TS outputs");
        assert.deepEqual(temporarySiblings(), []);
    });

    it("startup удаляет оборванный staging до swap и не трогает рукописный sibling", () => {
        const before = seedOldGenerated();
        stagedCandidate("never swapped");
        const handwritten = join(datascripts, "handwritten.ts");
        writeFileSync(handwritten, "// mine\n", "utf8");

        listModules();

        assert.deepEqual(generatedBytes(), before);
        assert.equal(readFileSync(handwritten, "utf8"), "// mine\n");
        assert.deepEqual(temporarySiblings(), []);
    });

    it("startup восстанавливает старый snapshot при kill между backup и swap", () => {
        const before = seedOldGenerated();
        const staging = stagedCandidate("prepared but not swapped");
        renameSync(generated, `${staging}-backup`);

        listModules();

        assert.deepEqual(generatedBytes(), before);
        assert.deepEqual(temporarySiblings(), []);
    });

    it("startup откатывает старый snapshot при kill после swap", () => {
        const before = seedOldGenerated();
        const staging = stagedCandidate("swapped before crash");
        renameSync(generated, `${staging}-backup`);
        renameSync(staging, generated);

        listModules();

        assert.deepEqual(generatedBytes(), before);
        assert.equal(existsSync(join(generated, "module.ts")), false);
        assert.deepEqual(temporarySiblings(), []);
    });

    it("startup вместе со старым snapshot восстанавливает рукописный entrypoint", () => {
        const before = seedOldGenerated();
        const originalEntry = "// mine\n";
        const expectedEntry = `${originalEntry.trimEnd()}\n\nimport "./generated";\n`;
        writeFileSync(entry, originalEntry, "utf8");
        const staging = stagedCandidate("swapped after entrypoint patch");
        const backup = `${staging}-backup`;
        renameSync(generated, backup);
        writeEntryPointJournal(backup, originalEntry, expectedEntry);
        renameSync(staging, generated);
        writeFileSync(entry, expectedEntry, "utf8");

        listModules();

        assert.deepEqual(generatedBytes(), before);
        assert.equal(readFileSync(entry, "utf8"), originalEntry);
        assert.equal(existsSync(join(generated, ".studio-entrypoint.json")), false);
        assert.deepEqual(temporarySiblings(), []);
    });

    it("recovery не перезаписывает ручную правку entrypoint после crash", () => {
        seedOldGenerated();
        const originalEntry = "// before publication\n";
        const expectedEntry = `${originalEntry.trimEnd()}\n\nimport "./generated";\n`;
        const manualEntry = `${expectedEntry}// manual edit after crash\n`;
        writeFileSync(entry, originalEntry, "utf8");
        const staging = stagedCandidate("candidate preserved on conflict");
        const backup = `${staging}-backup`;
        renameSync(generated, backup);
        writeEntryPointJournal(backup, originalEntry, expectedEntry);
        renameSync(staging, generated);
        writeFileSync(entry, manualEntry, "utf8");

        assert.throws(
            () => recoverGenerated(moduleName),
            (error) => error?.code === "GENERATED_ENTRYPOINT_CONFLICT" && error?.status === 409,
        );

        assert.equal(readFileSync(entry, "utf8"), manualEntry);
        assert.equal(readFileSync(join(generated, "module.ts"), "utf8"), "// candidate preserved on conflict\n");
        assert.equal(existsSync(backup), true);
        assert.equal(existsSync(join(backup, ".studio-entrypoint.json")), true);
        assert.equal(existsSync(publicationLock), false);
    });

    it("startup сохраняет новый snapshot после атомарной commit-метки", () => {
        seedOldGenerated();
        const staging = stagedCandidate("committed before cleanup");
        const backup = `${staging}-backup`;
        renameSync(generated, backup);
        renameSync(staging, generated);
        renameSync(backup, `${backup}-committed`);

        listModules();

        assert.equal(readFileSync(join(generated, "module.ts"), "utf8"), "// committed before cleanup\n");
        assert.deepEqual(manifest().files, ["index.ts", "module.ts"]);
        assert.deepEqual(temporarySiblings(), []);
    });

    it("startup откатывает committed snapshot с неполным manifest", () => {
        const before = seedOldGenerated();
        const staging = stagedCandidate("committed but incomplete");
        const backup = `${staging}-backup`;
        renameSync(generated, backup);
        renameSync(staging, generated);
        renameSync(backup, `${backup}-committed`);
        rmSync(join(generated, ".studio-manifest.json"), { force: true });

        listModules();

        assert.deepEqual(generatedBytes(), before);
        assert.equal(existsSync(join(generated, "module.ts")), false);
        assert.deepEqual(temporarySiblings(), []);
    });

    it("startup докатывает первую полностью swapped публикацию и восстанавливает entrypoint", () => {
        resetPublication();
        ensureEntryPoint(moduleName);
        const expectedEntry = readFileSync(entry, "utf8");
        rmSync(entry);
        const staging = stagedCandidate("first publication");
        const marker = `${staging}-no-previous`;
        mkdirSync(marker);
        writeEntryPointJournal(marker, null, expectedEntry);
        renameSync(staging, generated);

        listModules();

        assert.equal(readFileSync(join(generated, "module.ts"), "utf8"), "// first publication\n");
        assert.deepEqual(manifest(), {
            tool: "tswow-content-studio",
            version: "0.1.0",
            files: ["index.ts", "module.ts"],
        });
        assert.match(readFileSync(entry, "utf8"), /import "\.\/generated";/);
        assert.deepEqual(temporarySiblings(), []);
    });

    it("valid first candidate без journal не изменяет рукописный entrypoint", () => {
        resetPublication();
        const manualEntry = "// legacy manual entry without generated import\n";
        writeFileSync(entry, manualEntry, "utf8");
        const staging = stagedCandidate("legacy candidate without journal");
        const marker = `${staging}-no-previous`;
        mkdirSync(marker);
        renameSync(staging, generated);

        assert.throws(
            () => recoverGenerated(moduleName),
            (error) => error?.code === "GENERATED_ENTRYPOINT_CONFLICT",
        );

        assert.equal(readFileSync(entry, "utf8"), manualEntry);
        assert.equal(existsSync(marker), true);
        assert.equal(readFileSync(join(generated, "module.ts"), "utf8"), "// legacy candidate without journal\n");
    });

    it("startup не докатывает первую публикацию без полного manifest", () => {
        resetPublication();
        const staging = mkdtempSync(join(datascripts, ".studio-generated-"));
        writeFileSync(join(staging, "module.ts"), "// partial\n", "utf8");
        mkdirSync(`${staging}-no-previous`);
        renameSync(staging, generated);

        listModules();

        assert.equal(existsSync(generated), false);
        assert.equal(existsSync(entry), false);
        assert.deepEqual(temporarySiblings(), []);
    });

    it("первая recovery не перезаписывает ручную правку entrypoint после crash", () => {
        resetPublication();
        const originalEntry = "// first before\n";
        const expectedEntry = `${originalEntry.trimEnd()}\n\nimport "./generated";\n`;
        const manualEntry = `${expectedEntry}// first manual edit after crash\n`;
        writeFileSync(entry, originalEntry, "utf8");
        const staging = stagedCandidate("first candidate preserved on conflict");
        const marker = `${staging}-no-previous`;
        mkdirSync(marker);
        writeEntryPointJournal(marker, originalEntry, expectedEntry);
        renameSync(staging, generated);
        writeFileSync(entry, manualEntry, "utf8");

        assert.throws(
            () => recoverGenerated(moduleName),
            (error) => error?.code === "GENERATED_ENTRYPOINT_CONFLICT" && error?.status === 409,
        );

        assert.equal(readFileSync(entry, "utf8"), manualEntry);
        assert.equal(readFileSync(join(generated, "module.ts"), "utf8"), "// first candidate preserved on conflict\n");
        assert.equal(existsSync(marker), true);
        assert.equal(existsSync(join(marker, ".studio-entrypoint.json")), true);
    });

    it("startup завершает committed первую публикацию, не превращая marker в generated", () => {
        resetPublication();
        const originalEntry = "// first committed before\n";
        const expectedEntry = `${originalEntry.trimEnd()}\n\nimport "./generated";\n`;
        writeFileSync(entry, originalEntry, "utf8");
        const staging = stagedCandidate("first committed candidate");
        const marker = `${staging}-no-previous`;
        mkdirSync(marker);
        writeEntryPointJournal(marker, originalEntry, expectedEntry);
        renameSync(staging, generated);
        writeFileSync(entry, expectedEntry, "utf8");
        const committedMarker = `${marker}-committed`;
        renameSync(marker, committedMarker);

        recoverGenerated(moduleName);

        assert.equal(readFileSync(join(generated, "module.ts"), "utf8"), "// first committed candidate\n");
        assert.equal(readFileSync(entry, "utf8"), expectedEntry);
        assert.equal(existsSync(committedMarker), false);
        assert.deepEqual(temporarySiblings(), []);
    });

    it("startup откатывает support и удаляет committed-first marker без target", () => {
        resetPublication();
        const originalEntry = "// first missing before\n";
        const expectedEntry = `${originalEntry.trimEnd()}\n\nimport "./generated";\n`;
        writeFileSync(entry, expectedEntry, "utf8");
        const marker = join(datascripts, ".studio-generated-missing-no-previous");
        mkdirSync(marker);
        writeEntryPointJournal(marker, originalEntry, expectedEntry);
        const committedMarker = `${marker}-committed`;
        renameSync(marker, committedMarker);

        recoverGenerated(moduleName);

        assert.equal(existsSync(generated), false);
        assert.equal(readFileSync(entry, "utf8"), originalEntry);
        assert.equal(existsSync(committedMarker), false);
        assert.deepEqual(temporarySiblings(), []);
    });

    it("живая Studio блокирует Generate, а listModules не удаляет её staging", async () => {
        const before = seedOldGenerated();
        const held = await startLockOwner({ staging: true });
        try {
            listModules();

            assert.equal(existsSync(join(held.staging, "owned.ts")), true);
            assert.deepEqual(generatedBytes(), before);
            assert.throws(
                () => writeGenerated(moduleName, [{ file: "module", code: "// must not be written\n" }]),
                (error) => error?.code === "STUDIO_LOCK_BUSY" && error?.status === 409 && /another Studio process/i.test(error.message),
            );
            assert.deepEqual(generatedBytes(), before);
            assert.deepEqual(temporarySiblings(), [held.staging.slice(datascripts.length + 1)]);
        } finally {
            if (held.child.exitCode === null) await stopLockOwner(held.child);
        }
        listModules();
        assert.deepEqual(temporarySiblings(), []);
    });

    it("startup reclaim-ит lock завершившегося процесса и его staging", async () => {
        seedOldGenerated();
        const held = await startLockOwner({ staging: true });
        await killLockOwner(held.child);

        listModules();

        assert.equal(existsSync(publicationLock), false);
        assert.equal(existsSync(held.staging), false);
        assert.deepEqual(temporarySiblings(), []);
    });

    it("свежий malformed lock считается busy, а достаточно старый reclaim-ится", () => {
        const before = seedOldGenerated();
        mkdirSync(publicationLock);
        writeFileSync(join(publicationLock, "owner.json"), "{broken", "utf8");
        const staging = stagedCandidate("owned by malformed lock");

        listModules();

        assert.equal(existsSync(staging), true);
        assert.deepEqual(generatedBytes(), before);
        assert.throws(
            () => writeGenerated(moduleName, [{ file: "module", code: "// must not be written\n" }]),
            (error) => error?.code === "STUDIO_LOCK_BUSY",
        );
        const old = new Date(Date.now() - 48 * 60 * 60 * 1000);
        utimesSync(publicationLock, old, old);

        listModules();

        assert.equal(existsSync(publicationLock), false);
        assert.equal(existsSync(staging), false);
        assert.deepEqual(generatedBytes(), before);
    });

    it("release не удаляет lock, если owner token уже чужой", () => {
        resetPublication();
        const lock = acquireProcessLock(publicationLock);
        writeFileSync(lock.ownerPath, `${JSON.stringify({ ...lock.owner, token: "00000000-0000-4000-8000-000000000000" })}\n`, "utf8");

        assert.equal(releaseProcessLock(lock), false);
        assert.equal(existsSync(publicationLock), true);

        rmSync(publicationLock, { recursive: true, force: true });
    });
});
