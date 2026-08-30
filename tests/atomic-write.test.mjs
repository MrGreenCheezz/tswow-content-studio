import { strict as assert } from "node:assert";
import * as nodeFs from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { cleanupAtomicTemps, writeFileAtomic } from "../server/atomic.mjs";

const roots = [];

function fixture() {
    const root = nodeFs.mkdtempSync(join(tmpdir(), "studio-atomic-test-"));
    roots.push(root);
    const target = join(root, "record.json");
    nodeFs.writeFileSync(target, "old", "utf8");
    return { root, target };
}

function studioTemps(root) {
    return nodeFs.readdirSync(root).filter((name) => name.startsWith(".studio-atomic-"));
}

afterEach(() => {
    for (const root of roots.splice(0)) nodeFs.rmSync(root, { recursive: true, force: true });
});

describe("atomic file writer", () => {
    it("flush/close precede same-directory rename", () => {
        const { root, target } = fixture();
        const steps = [];
        const io = {
            ...nodeFs,
            fsyncSync(descriptor) {
                steps.push("flush");
                return nodeFs.fsyncSync(descriptor);
            },
            closeSync(descriptor) {
                steps.push("close");
                return nodeFs.closeSync(descriptor);
            },
            renameSync(from, to) {
                steps.push("rename");
                assert.equal(dirname(from), dirname(to));
                assert.match(basename(from), /^\.studio-atomic-/);
                return nodeFs.renameSync(from, to);
            },
        };

        writeFileAtomic(target, "new", { io });

        assert.equal(nodeFs.readFileSync(target, "utf8"), "new");
        assert.deepEqual(steps, ["flush", "close", "rename"]);
        assert.deepEqual(studioTemps(root), []);
    });

    it("failure before rename preserves old bytes and removes only its temp", () => {
        const { root, target } = fixture();
        const decoy = join(root, ".studio-atomic-keep.tmp");
        nodeFs.writeFileSync(decoy, "not ours", "utf8");
        const failure = new Error("injected flush failure");
        let renamed = false;
        let closed = false;
        let cleaned = "";
        const io = {
            ...nodeFs,
            fsyncSync() {
                throw failure;
            },
            closeSync(descriptor) {
                closed = true;
                return nodeFs.closeSync(descriptor);
            },
            renameSync() {
                renamed = true;
            },
            rmSync(path, options) {
                cleaned = path;
                return nodeFs.rmSync(path, options);
            },
        };

        assert.throws(() => writeFileAtomic(target, "new", { io }), (error) => error === failure);

        assert.equal(nodeFs.readFileSync(target, "utf8"), "old");
        assert.equal(closed, true);
        assert.equal(renamed, false);
        assert.match(basename(cleaned), /^\.studio-atomic-/);
        assert.equal(nodeFs.existsSync(cleaned), false);
        assert.equal(nodeFs.readFileSync(decoy, "utf8"), "not ours");
    });

    it("cleanup failure does not mask the write failure", () => {
        const { target } = fixture();
        const failure = new Error("injected write failure");
        const cleanupFailure = new Error("injected cleanup failure");
        let cleanupAttempted = false;
        const io = {
            ...nodeFs,
            writeFileSync() {
                throw failure;
            },
            rmSync() {
                cleanupAttempted = true;
                throw cleanupFailure;
            },
        };

        assert.throws(() => writeFileAtomic(target, "new", { io }), (error) => error === failure);
        assert.equal(cleanupAttempted, true);
        assert.equal(nodeFs.readFileSync(target, "utf8"), "old");
    });

    it("sweeps only stale temp files with the exact Studio pattern", () => {
        const { root } = fixture();
        const stale = join(root, ".studio-atomic-999-00000000-0000-4000-8000-000000000000.tmp");
        const fresh = join(root, ".studio-atomic-999-11111111-1111-4111-8111-111111111111.tmp");
        const decoy = join(root, ".studio-atomic-user-note.tmp");
        nodeFs.writeFileSync(stale, "stale", "utf8");
        nodeFs.writeFileSync(fresh, "fresh", "utf8");
        nodeFs.writeFileSync(decoy, "mine", "utf8");
        const now = Date.now();
        nodeFs.utimesSync(stale, new Date(now - 48 * 60 * 60 * 1000), new Date(now - 48 * 60 * 60 * 1000));

        const removed = cleanupAtomicTemps(root, { now });

        assert.deepEqual(removed, [stale]);
        assert.equal(nodeFs.existsSync(stale), false);
        assert.equal(nodeFs.readFileSync(fresh, "utf8"), "fresh");
        assert.equal(nodeFs.readFileSync(decoy, "utf8"), "mine");
    });
});
