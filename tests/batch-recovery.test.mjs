import { strict as assert } from "node:assert";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";

const fixtureRoot = mkdtempSync(join(tmpdir(), "studio-b05-recovery-"));
const install = join(fixtureRoot, "install");
mkdirSync(join(install, "modules"), { recursive: true });
mkdirSync(join(install, "bin", "scripts", "wow", "wotlk", "std"), { recursive: true });
const configPath = join(fixtureRoot, "studio.json");
writeFileSync(configPath, JSON.stringify({ installPath: install, dataset: "", openBrowser: false }), "utf8");
process.env.STUDIO_CONFIG = configPath;

const { recoverBatchTransaction, runImportBatch } = await import("../server/batch.mjs");
const { createModule, modulePath, readEntity } = await import("../server/project.mjs");

const transactionDirectory = (moduleName) => join(modulePath(moduleName), "content", ".studio-batch-transaction");
const spell = (id) => ({
    kind: "spell",
    recipe: "damage",
    id,
    name: { ru: id, en: "" },
    params: { damage: 1 },
    enabled: true,
});

function snapshotTree(directory, { omitTransaction = false } = {}) {
    if (!existsSync(directory)) return [];
    const result = [];
    const visit = (current, prefix = "") => {
        for (const entry of readdirSync(current, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name, "en"))) {
            const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
            if (omitTransaction && (relative === "content/.studio-batch-transaction" || relative.startsWith("content/.studio-batch-transaction/"))) continue;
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

function restoreAfter(change) {
    if (change.after.type === "file") {
        mkdirSync(dirname(change.file), { recursive: true });
        writeFileSync(change.file, Buffer.from(change.after.bytes));
    } else rmSync(change.file, { force: true });
}

after(() => rmSync(fixtureRoot, { recursive: true, force: true }));

describe("B05 persistent batch recovery", () => {
    it("rolls back a prepared mixed state once transaction-owned after bytes are restored", () => {
        const moduleName = "batch-recovery-prepared";
        createModule(moduleName);
        const marker = join(modulePath(moduleName), "content", "manual.bin");
        writeFileSync(marker, Buffer.from([0, 1, 254, 255]));
        const before = snapshotTree(modulePath(moduleName));
        const injected = Object.assign(new Error("INJECTED_PREPARED_CRASH"), { code: "INJECTED_PREPARED_CRASH" });
        let interrupted;
        let caught;

        try {
            runImportBatch(moduleName, { entities: { spell: [spell("prepared-a"), spell("prepared-b")] } }, {
                faults: {
                    afterChange({ index, change }) {
                        if (index !== 0) return;
                        interrupted = change;
                        writeFileSync(change.file, "manual divergence after simulated crash", "utf8");
                        throw injected;
                    },
                },
            });
        } catch (error) {
            caught = error;
        }

        assert.equal(caught, injected);
        assert.equal(caught?.rollbackError?.code, "BATCH_RECOVERY_CONFLICT");
        assert.ok(interrupted);
        assert.equal(existsSync(transactionDirectory(moduleName)), true);
        restoreAfter(interrupted);

        recoverBatchTransaction(moduleName);

        assert.deepEqual(snapshotTree(modulePath(moduleName)), before);
        assert.equal(existsSync(transactionDirectory(moduleName)), false);
        assert.equal(readEntity(moduleName, "spell", "prepared-a"), undefined);
        assert.equal(readEntity(moduleName, "spell", "prepared-b"), undefined);
    });

    it("rolls a committed transaction forward and keeps all committed outputs", () => {
        const moduleName = "batch-recovery-committed";
        createModule(moduleName);
        const injected = Object.assign(new Error("INJECTED_COMMITTED_CRASH"), { code: "INJECTED_COMMITTED_CRASH" });

        assert.throws(
            () => runImportBatch(moduleName, { entities: { spell: [spell("committed-a"), spell("committed-b")] } }, {
                faults: { afterCommit() { throw injected; } },
            }),
            (error) => error === injected,
        );
        assert.equal(existsSync(transactionDirectory(moduleName)), true);
        const committed = snapshotTree(modulePath(moduleName), { omitTransaction: true });
        assert.ok(readEntity(moduleName, "spell", "committed-a"));
        assert.ok(readEntity(moduleName, "spell", "committed-b"));

        recoverBatchTransaction(moduleName);

        assert.equal(existsSync(transactionDirectory(moduleName)), false);
        assert.deepEqual(snapshotTree(modulePath(moduleName)), committed);
        assert.ok(readEntity(moduleName, "spell", "committed-a"));
        assert.ok(readEntity(moduleName, "spell", "committed-b"));
    });

    for (const phase of ["prepared", "committed"]) {
        it(`preserves unexpected evidence beside a ${phase} journal`, () => {
            const moduleName = `batch-recovery-unexpected-${phase}`;
            createModule(moduleName);
            const injected = Object.assign(new Error(`INJECTED_UNEXPECTED_${phase.toUpperCase()}`), { code: `INJECTED_UNEXPECTED_${phase.toUpperCase()}` });
            let interrupted;

            if (phase === "committed") {
                assert.throws(
                    () => runImportBatch(moduleName, { entities: { spell: [spell(`${phase}-output`)] } }, {
                        faults: { afterCommit() { throw injected; } },
                    }),
                    (error) => error === injected,
                );
            } else {
                assert.throws(
                    () => runImportBatch(moduleName, { entities: { spell: [spell(`${phase}-output`)] } }, {
                        faults: {
                            afterChange({ index, change }) {
                                if (index !== 0) return;
                                interrupted = change;
                                writeFileSync(change.file, "temporary manual divergence", "utf8");
                                throw injected;
                            },
                        },
                    }),
                    (error) => error === injected && error.rollbackError?.code === "BATCH_RECOVERY_CONFLICT",
                );
                restoreAfter(interrupted);
            }

            // Похоже на temp Studio, но 36 дефисов — не UUID randomUUID().
            // Recovery не имеет права принять такое имя за собственный файл.
            const evidenceName = `.studio-atomic-999-${"-".repeat(36)}.tmp`;
            const note = join(transactionDirectory(moduleName), evidenceName);
            writeFileSync(note, "keep this evidence\n", "utf8");
            const beforeRecovery = snapshotTree(modulePath(moduleName));
            assert.throws(
                () => recoverBatchTransaction(moduleName),
                (error) => error?.status === 409
                    && error?.code === "BATCH_RECOVERY_CONFLICT"
                    && error?.details?.files?.includes(evidenceName),
            );
            assert.deepEqual(snapshotTree(modulePath(moduleName)), beforeRecovery);
            assert.equal(readFileSync(note, "utf8"), "keep this evidence\n");
        });
    }

    it("refuses committed recovery after manual divergence and preserves both evidence and edit", () => {
        const moduleName = "batch-recovery-conflict";
        createModule(moduleName);
        const injected = Object.assign(new Error("INJECTED_COMMITTED_CONFLICT"), { code: "INJECTED_COMMITTED_CONFLICT" });
        assert.throws(
            () => runImportBatch(moduleName, { entities: { spell: [spell("conflicted")] } }, {
                faults: { afterCommit() { throw injected; } },
            }),
            (error) => error === injected,
        );
        const output = join(modulePath(moduleName), "content", "spell", "conflicted.json");
        writeFileSync(output, "manual edit after committed crash", "utf8");

        assert.throws(
            () => recoverBatchTransaction(moduleName),
            (error) => error.status === 409 && error.code === "BATCH_RECOVERY_CONFLICT",
        );
        assert.equal(readFileSync(output, "utf8"), "manual edit after committed crash");
        assert.equal(existsSync(join(transactionDirectory(moduleName), "journal.json")), true);
    });

    for (const [label, encoded] of [["malformed", "%%%"], ["noncanonical", "YQ"]]) {
        it(`rejects ${label} base64 in a journal without touching outputs or evidence`, () => {
            const moduleName = `batch-recovery-${label}-base64`;
            createModule(moduleName);
            const injected = Object.assign(new Error(`INJECTED_${label.toUpperCase()}_BASE64`), { code: `INJECTED_${label.toUpperCase()}_BASE64` });
            assert.throws(
                () => runImportBatch(moduleName, { entities: { spell: [spell(`${label}-output`)] } }, {
                    faults: { afterCommit() { throw injected; } },
                }),
                (error) => error === injected,
            );
            const journalFile = join(transactionDirectory(moduleName), "journal.json");
            const journal = JSON.parse(readFileSync(journalFile, "utf8"));
            const fileChange = journal.changes.find((change) => change.after?.type === "file");
            assert.ok(fileChange);
            fileChange.after.data = encoded;
            writeFileSync(journalFile, `${JSON.stringify(journal, null, 4)}\n`, "utf8");
            const beforeRecovery = snapshotTree(modulePath(moduleName));

            assert.throws(
                () => recoverBatchTransaction(moduleName),
                (error) => error.status === 409 && error.code === "BATCH_RECOVERY_CONFLICT",
            );
            assert.deepEqual(snapshotTree(modulePath(moduleName)), beforeRecovery);
            assert.ok(readEntity(moduleName, "spell", `${label}-output`));
            assert.equal(existsSync(journalFile), true);
        });
    }

    it("cleans an empty pre-journal transaction directory without touching module bytes", () => {
        const moduleName = "batch-recovery-empty-directory";
        createModule(moduleName);
        const marker = join(modulePath(moduleName), "content", "keep.txt");
        writeFileSync(marker, "keep\r\n", "utf8");
        const before = snapshotTree(modulePath(moduleName));
        mkdirSync(transactionDirectory(moduleName), { recursive: true });

        recoverBatchTransaction(moduleName);

        assert.equal(existsSync(transactionDirectory(moduleName)), false);
        assert.deepEqual(snapshotTree(modulePath(moduleName)), before);
    });

    it("recovers a prepared journal before the next import even when its partial output makes the preliminary diff empty", () => {
        const moduleName = "batch-recovery-before-next-import";
        createModule(moduleName);
        const payload = { entities: { spell: [spell("same-partial-id")] } };
        const injected = Object.assign(new Error("INJECTED_NEXT_IMPORT_CRASH"), { code: "INJECTED_NEXT_IMPORT_CRASH" });
        let interrupted;

        assert.throws(
            () => runImportBatch(moduleName, payload, {
                faults: {
                    afterChange({ index, change }) {
                        if (index !== 0) return;
                        interrupted = change;
                        writeFileSync(change.file, "manual divergence to strand prepared journal", "utf8");
                        throw injected;
                    },
                },
            }),
            (error) => error === injected && error.rollbackError?.code === "BATCH_RECOVERY_CONFLICT",
        );
        restoreAfter(interrupted);
        assert.equal(existsSync(transactionDirectory(moduleName)), true);

        const result = runImportBatch(moduleName, payload);

        assert.equal(result.added, 1);
        assert.equal(result.skipped, 0);
        assert.equal(result.report.totals.written, 1);
        assert.equal(existsSync(transactionDirectory(moduleName)), false);
        assert.ok(readEntity(moduleName, "spell", "same-partial-id"));
    });
});
