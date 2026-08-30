import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { createAsyncPickerGuard } from "../web/async-picker.mjs";

function deferred() {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

async function applySearch(guard, context, result, apply, showError) {
    const request = guard.begin(context);
    try {
        const value = await result;
        if (!request.isCurrent()) return false;
        apply(value);
        return true;
    } catch (error) {
        if (!request.isCurrent()) return false;
        showError(error);
        return true;
    }
}

describe("асинхронное состояние picker-поиска", () => {
    it("поздний success старого query не заменяет новый результат", async () => {
        const guard = createAsyncPickerGuard();
        const old = deferred();
        const next = deferred();
        const applied = [];

        const oldSearch = applySearch(guard, { query: "old", offset: 0 }, old.promise, (value) => applied.push(value), () => applied.push("old-error"));
        const nextSearch = applySearch(guard, { query: "new", offset: 0 }, next.promise, (value) => applied.push(value), () => applied.push("new-error"));
        old.resolve("old-result");
        next.resolve("new-result");

        assert.equal(await oldSearch, false);
        assert.equal(await nextSearch, true);
        assert.deepEqual(applied, ["new-result"]);
    });

    it("поздний error старого query не заменяет новый результат", async () => {
        const guard = createAsyncPickerGuard();
        const old = deferred();
        const next = deferred();
        const applied = [];

        const oldSearch = applySearch(guard, { query: "old", offset: 0 }, old.promise, (value) => applied.push(value), () => applied.push("old-error"));
        const nextSearch = applySearch(guard, { query: "new", offset: 0 }, next.promise, (value) => applied.push(value), () => applied.push("new-error"));
        old.reject(new Error("old failed"));
        next.reject(new Error("new failed"));

        assert.equal(await oldSearch, false);
        assert.equal(await nextSearch, true);
        assert.deepEqual(applied, ["new-error"]);
    });

    it("load-more получает отдельный контекст и инвалидирует незавершённую страницу", async () => {
        const guard = createAsyncPickerGuard();
        const first = deferred();
        const more = deferred();
        const applied = [];

        const firstSearch = applySearch(guard, { query: "fire", offset: 0, append: false }, first.promise, (value) => applied.push(value), () => applied.push("first-error"));
        const moreSearch = applySearch(guard, { query: "fire", offset: 60, append: true }, more.promise, (value) => applied.push(value), () => applied.push("more-error"));
        first.resolve(["first-page"]);
        more.resolve(["next-page"]);

        assert.equal(await firstSearch, false);
        assert.equal(await moreSearch, true);
        assert.deepEqual(applied, [["next-page"]]);
    });

    it("двойной append с одинаковым offset применяет только последний success/error", async () => {
        const guard = createAsyncPickerGuard();
        const oldAppend = deferred();
        const currentAppend = deferred();
        const applied = [];

        const oldSearch = applySearch(
            guard,
            { query: "fire", offset: 60, append: true },
            oldAppend.promise,
            (value) => applied.push(value),
            (error) => applied.push(`old-error:${error.message}`),
        );
        const currentSearch = applySearch(
            guard,
            { query: "fire", offset: 60, append: true },
            currentAppend.promise,
            (value) => applied.push(value),
            (error) => applied.push(`current-error:${error.message}`),
        );
        oldAppend.reject(new Error("old append failed"));
        currentAppend.resolve(["current-page"]);

        assert.equal(await oldSearch, false);
        assert.equal(await currentSearch, true);
        assert.deepEqual(applied, [["current-page"]]);
    });

    it("invalidate делает незавершённый запрос безопасным после смены строки поиска", async () => {
        const guard = createAsyncPickerGuard();
        const pending = deferred();
        const applied = [];
        const search = applySearch(guard, { query: "fire", offset: 0 }, pending.promise, (value) => applied.push(value), (error) => applied.push(error.message));

        guard.invalidate();
        pending.resolve("late-result");

        assert.equal(await search, false);
        assert.deepEqual(applied, []);
    });
});
