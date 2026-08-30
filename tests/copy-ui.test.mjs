import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../web/app.mjs", import.meta.url), "utf8");
const start = source.indexOf("async function copyWithExplicitOverwrite");
const end = source.indexOf("\n}\n\nasync function openHistory", start) + 2;
assert.ok(start >= 0 && end > start, "copy conflict helper должен существовать");
const copyWithExplicitOverwrite = vm.runInNewContext(`(${source.slice(start, end)})`);
const sourceIdStart = source.indexOf("function copySourceId");
const sourceIdEnd = source.indexOf("\n}\n\n/** 409", sourceIdStart) + 2;
assert.ok(sourceIdStart >= 0 && sourceIdEnd > sourceIdStart, "copy source id helper должен существовать");
const copySourceId = vm.runInNewContext(`(${source.slice(sourceIdStart, sourceIdEnd)})`);

describe("явное подтверждение overwrite в UI", () => {
    it("после persist использует фактический id, назначенный сервером", () => {
        assert.equal(copySourceId("fire-arrow", { id: "fire-arrow-2" }), "fire-arrow-2");
        assert.equal(copySourceId("fire-arrow", undefined), "fire-arrow");
        assert.match(source, /sourceId = copySourceId\(sourceId, saved\)/);
    });

    it("свободный id выполняет только безопасный первый запрос", async () => {
        const calls = [];
        const result = await copyWithExplicitOverwrite(async (overwrite) => {
            calls.push(overwrite);
            return { entity: { id: "free" } };
        }, async () => {
            throw new Error("confirm не должен открываться");
        });

        assert.deepEqual(calls, [false]);
        assert.equal(result.entity.id, "free");
    });

    it("cancel после 409 не отправляет overwrite", async () => {
        const calls = [];
        const result = await copyWithExplicitOverwrite(async (overwrite) => {
            calls.push(overwrite);
            const error = new Error("occupied");
            error.status = 409;
            error.payload = { code: "COPY_DESTINATION_EXISTS", overwriteAllowed: true };
            throw error;
        }, async () => false);

        assert.deepEqual(calls, [false]);
        assert.equal(result, null);
    });

    it("подтверждение после 409 делает ровно один повтор с overwrite=true", async () => {
        const calls = [];
        const result = await copyWithExplicitOverwrite(async (overwrite) => {
            calls.push(overwrite);
            if (!overwrite) {
                const error = new Error("occupied");
                error.status = 409;
                error.payload = { code: "COPY_DESTINATION_EXISTS", overwriteAllowed: true };
                throw error;
            }
            return { entity: { id: "occupied" } };
        }, async () => true);

        assert.deepEqual(calls, [false, true]);
        assert.equal(result.entity.id, "occupied");
    });

    it("посторонний batch conflict не предлагает overwrite", async () => {
        let confirmed = false;
        await assert.rejects(
            copyWithExplicitOverwrite(async () => {
                const error = new Error("dependency conflict");
                error.status = 409;
                error.payload = { code: "BATCH_CONFLICT" };
                throw error;
            }, async () => {
                confirmed = true;
                return true;
            }),
            /dependency conflict/,
        );
        assert.equal(confirmed, false);
    });

    it("ошибка не-409 пробрасывается без подтверждения", async () => {
        let confirmed = false;
        await assert.rejects(
            copyWithExplicitOverwrite(async () => {
                const error = new Error("offline");
                error.status = 503;
                throw error;
            }, async () => {
                confirmed = true;
                return true;
            }),
            /offline/,
        );
        assert.equal(confirmed, false);
    });
});
