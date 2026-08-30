// Отложенный черновик: что кладётся в localStorage и что оттуда возвращается.
//
// Хранилище подставляется заглушкой — модуль специально написан так, чтобы его
// можно было проверить без браузера.

import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { clearLocal, createAutosaveStore, loadLocal, savedAtLabel, saveLocal } from "../web/autosave.mjs";

/** Минимальный localStorage: этого хватает, и видно, что именно записалось. */
function fakeStorage(initial = {}) {
    const data = new Map(Object.entries(initial));
    return {
        data,
        getItem: (key) => (data.has(key) ? data.get(key) : null),
        setItem: (key, value) => data.set(key, String(value)),
        removeItem: (key) => data.delete(key),
    };
}

function fakeIdb(initial = {}, hooks = {}) {
    const data = new Map(Object.entries(initial));
    const calls = [];
    return {
        data,
        calls,
        async get(key) {
            calls.push(["get", key]);
            await hooks.get?.(key);
            return data.has(key) ? data.get(key) : null;
        },
        async set(key, value) {
            calls.push(["set", key]);
            await hooks.set?.(key, value);
            data.set(key, String(value));
        },
        async delete(key) {
            calls.push(["delete", key]);
            await hooks.delete?.(key);
            data.delete(key);
        },
    };
}

function deferred() {
    let resolve;
    const promise = new Promise((done) => { resolve = done; });
    return { promise, resolve };
}

function envelope(module, { savedId = "", revision = 1, time = 1_000, entity = draft } = {}) {
    return { module, savedId, draft: entity, revision, time };
}

function rawEnvelope(module, options) {
    return JSON.stringify(envelope(module, options));
}

const draft = { kind: "spell", id: "fire-arrow", name: { ru: "Огненная стрела", en: "" }, params: { damage: 40 } };

describe("отложенный черновик", () => {
    it("сохранённый черновик читается обратно один в один", () => {
        const storage = fakeStorage();
        const now = Date.UTC(2026, 0, 15, 12, 0, 0);
        assert.equal(saveLocal("mymod", draft, { storage, now }), true);

        const back = loadLocal("mymod", { storage, now: now + 1000 });
        assert.ok(back, "черновик должен вернуться");
        assert.equal(back.savedAt, now);
        assert.deepEqual(back.draft, draft);
    });

    it("черновики разных модулей не путаются", () => {
        const storage = fakeStorage();
        const now = Date.now();
        saveLocal("alpha", { ...draft, id: "a" }, { storage, now });
        saveLocal("beta", { ...draft, id: "b" }, { storage, now });
        assert.equal(loadLocal("alpha", { storage, now }).draft.id, "a");
        assert.equal(loadLocal("beta", { storage, now }).draft.id, "b");
    });

    it("черновик старше недели не предлагается и вычищается", () => {
        const storage = fakeStorage();
        const saved = Date.UTC(2026, 0, 1, 10, 0, 0);
        saveLocal("mymod", draft, { storage, now: saved });

        const eightDaysLater = saved + 8 * 24 * 60 * 60 * 1000;
        assert.equal(loadLocal("mymod", { storage, now: eightDaysLater }), null);
        assert.equal(storage.data.size, 0, "просроченный черновик должен исчезнуть из хранилища");
    });

    it("черновик шестидневной давности ещё предлагается", () => {
        const storage = fakeStorage();
        const saved = Date.UTC(2026, 0, 1, 10, 0, 0);
        saveLocal("mymod", draft, { storage, now: saved });
        const sixDaysLater = saved + 6 * 24 * 60 * 60 * 1000;
        assert.ok(loadLocal("mymod", { storage, now: sixDaysLater }));
    });

    it("clearLocal действительно чистит", () => {
        const storage = fakeStorage();
        const now = Date.now();
        saveLocal("mymod", draft, { storage, now });
        clearLocal("mymod", { storage });
        assert.equal(loadLocal("mymod", { storage, now }), null);
    });

    it("мусор в хранилище не роняет чтение и убирается сам", () => {
        const storage = fakeStorage({ "studio.draft.mymod": "{это не json" });
        assert.equal(loadLocal("mymod", { storage, now: Date.now() }), null);
        assert.equal(storage.data.size, 0);
    });

    it("запись без метки времени считается негодной", () => {
        const storage = fakeStorage({ "studio.draft.mymod": JSON.stringify({ draft }) });
        assert.equal(loadLocal("mymod", { storage, now: Date.now() }), null);
    });

    it("слишком большой черновик не сохраняется", () => {
        const storage = fakeStorage();
        const huge = { ...draft, params: { background: "x".repeat(1_100_000) } };
        assert.equal(saveLocal("mymod", huge, { storage, now: Date.now() }), false);
        assert.equal(storage.data.size, 0, "переполнять квоту нельзя даже частично");
    });

    it("отказ хранилища не пробрасывается наружу", () => {
        const storage = {
            getItem: () => { throw new Error("хранилище запрещено"); },
            setItem: () => { throw new Error("квота кончилась"); },
            removeItem: () => { throw new Error("нет доступа"); },
        };
        assert.equal(saveLocal("mymod", draft, { storage, now: Date.now() }), false);
        assert.equal(loadLocal("mymod", { storage, now: Date.now() }), null);
        assert.doesNotThrow(() => clearLocal("mymod", { storage }));
    });

    it("без хранилища вовсе всё молча ничего не делает", () => {
        assert.equal(saveLocal("mymod", draft, { storage: null }), false);
        assert.equal(loadLocal("mymod", { storage: null }), null);
        assert.doesNotThrow(() => clearLocal("mymod", { storage: null }));
    });

    it("подпись времени: сегодня — часы, иначе с датой", () => {
        const now = new Date(2026, 0, 15, 18, 30, 0).getTime();
        assert.equal(savedAtLabel(new Date(2026, 0, 15, 9, 5, 0).getTime(), { now }), "09:05");
        assert.equal(savedAtLabel(new Date(2026, 0, 14, 23, 45, 0).getTime(), { now }), "14.01, 23:45");
    });
});

describe("надёжное асинхронное хранилище черновиков", () => {
    it("возвращает canonical envelope и сохраняет savedId отдельно от нового draft.id", async () => {
        const storage = fakeStorage();
        const idb = fakeIdb();
        const store = createAutosaveStore({ storage, idb, now: () => 2_000 });
        const value = envelope("mymod", {
            savedId: "fire-arrow",
            revision: 7,
            time: 1_500,
            entity: { ...draft, id: "flame-arrow" },
        });

        const result = await store.save(value);
        assert.equal(result.status, "saved");
        assert.equal(result.protected, true);
        assert.equal(result.storage, "local");
        assert.equal(result.recoverable, true);
        assert.deepEqual(JSON.parse(result.exportText), value);
        assert.deepEqual(await store.load("mymod"), value);
        assert.equal((await store.load("mymod")).savedId, "fire-arrow");
    });

    it("читает legacy {savedAt,draft} как envelope, не выдумывая savedId", async () => {
        const savedAt = 1_500;
        const storage = fakeStorage({
            "studio.draft.mymod": JSON.stringify({ savedAt, draft }),
        });
        const store = createAutosaveStore({ storage, idb: fakeIdb(), now: () => 2_000 });

        assert.deepEqual(await store.load("mymod"), {
            module: "mymod",
            savedId: "",
            draft,
            revision: 0,
            time: savedAt,
        });
    });

    it("граница localStorage равна 1 MiB именно сериализованных UTF-8 bytes", async () => {
        const oneMiB = 1024 * 1024;
        const base = envelope("boundary", { entity: { text: "" } });
        const overhead = new TextEncoder().encode(JSON.stringify(base)).byteLength;
        const exact = envelope("boundary", { entity: { text: "x".repeat(oneMiB - overhead) } });
        assert.equal(new TextEncoder().encode(JSON.stringify(exact)).byteLength, oneMiB);

        const exactStorage = fakeStorage();
        const exactIdb = fakeIdb();
        const exactResult = await createAutosaveStore({ storage: exactStorage, idb: exactIdb, now: () => 2_000 }).save(exact);
        assert.equal(exactResult.storage, "local", "ровно 1 MiB ещё помещается в localStorage");
        assert.equal(exactIdb.calls.some(([operation]) => operation === "set"), false);

        const overStorage = fakeStorage();
        const overIdb = fakeIdb();
        const over = envelope("boundary", { entity: { text: `${exact.draft.text}x` } });
        const overResult = await createAutosaveStore({ storage: overStorage, idb: overIdb, now: () => 2_000 }).save(over);
        assert.equal(overResult.storage, "idb", "больше 1 MiB сразу уходит в IndexedDB");
        assert.equal(overStorage.data.size, 0);

        const utf8Storage = fakeStorage();
        const utf8Idb = fakeIdb();
        const utf8 = envelope("utf8", { entity: { text: "я".repeat(530_000) } });
        assert.ok(JSON.stringify(utf8).length < oneMiB, "по UTF-16 длине строка выглядит маленькой");
        assert.ok(new TextEncoder().encode(JSON.stringify(utf8)).byteLength > oneMiB);
        const utf8Result = await createAutosaveStore({ storage: utf8Storage, idb: utf8Idb, now: () => 2_000 }).save(utf8);
        assert.equal(utf8Result.storage, "idb");
    });

    it("при отказе localStorage сохраняет небольшой draft в IndexedDB", async () => {
        const storage = {
            data: new Map(),
            getItem: () => null,
            setItem: () => { throw new Error("quota"); },
            removeItem: () => {},
        };
        const idb = fakeIdb();
        const store = createAutosaveStore({ storage, idb, now: () => 2_000 });
        const value = envelope("mymod");

        const result = await store.save(value);
        assert.equal(result.status, "saved");
        assert.equal(result.storage, "idb");
        assert.equal(result.protected, true);
        assert.deepEqual(JSON.parse(idb.data.get("mymod")), value);
    });

    it("load выбирает newest valid сначала по revision, затем по time", async () => {
        const higherRevision = envelope("mymod", { revision: 4, time: 1_200, entity: { ...draft, id: "revision" } });
        const newerClock = envelope("mymod", { revision: 3, time: 1_900, entity: { ...draft, id: "clock" } });
        const first = createAutosaveStore({
            storage: fakeStorage({ "studio.draft.mymod": JSON.stringify(newerClock) }),
            idb: fakeIdb({ mymod: JSON.stringify(higherRevision) }),
            now: () => 2_000,
        });
        assert.deepEqual(await first.load("mymod"), higherRevision);

        const older = envelope("mymod", { revision: 4, time: 1_300, entity: { ...draft, id: "older" } });
        const newer = envelope("mymod", { revision: 4, time: 1_400, entity: { ...draft, id: "newer" } });
        const second = createAutosaveStore({
            storage: fakeStorage({ "studio.draft.mymod": JSON.stringify(older) }),
            idb: fakeIdb({ mymod: JSON.stringify(newer) }),
            now: () => 2_000,
        });
        assert.deepEqual(await second.load("mymod"), newer);
    });

    it("повреждённая, просроченная или чужая копия не мешает valid fallback", async () => {
        const valid = envelope("mymod", { revision: 2, time: 1_500 });
        const corruptLocal = fakeStorage({ "studio.draft.mymod": "{broken" });
        const validIdb = fakeIdb({ mymod: JSON.stringify(valid) });
        const first = createAutosaveStore({ storage: corruptLocal, idb: validIdb, now: () => 2_000 });
        assert.deepEqual(await first.load("mymod"), valid);
        assert.equal(corruptLocal.data.size, 0, "битая local-копия удаляется");

        const expired = envelope("mymod", { time: 1_000 });
        const mismatched = envelope("other", { time: 999_999_999 });
        const badLocal = fakeStorage({ "studio.draft.mymod": JSON.stringify(expired) });
        const badIdb = fakeIdb({ mymod: JSON.stringify(mismatched) });
        const eightDays = 8 * 24 * 60 * 60 * 1000;
        const second = createAutosaveStore({ storage: badLocal, idb: badIdb, now: () => 1_000 + eightDays });
        assert.equal(await second.load("mymod"), null);
        assert.equal(badLocal.data.size, 0);
        assert.equal(badIdb.data.size, 0);
    });

    it("отказ обоих tiers возвращает unprotected с recoverable exportText", async () => {
        const storage = {
            getItem: () => null,
            setItem: () => { throw new Error("quota"); },
            removeItem: () => {},
        };
        const idb = fakeIdb({}, { set: async () => { throw new Error("idb unavailable"); } });
        const store = createAutosaveStore({ storage, idb, now: () => 2_000 });
        const value = envelope("mymod");

        const result = await store.save(value);
        assert.equal(result.status, "unprotected");
        assert.equal(result.protected, false);
        assert.equal(result.storage, null);
        assert.equal(result.recoverable, true);
        assert.deepEqual(JSON.parse(result.exportText), value);
        assert.ok(result.errors.length >= 2);
    });

    it("до commit новой IDB-копии сохраняет предыдущий valid snapshot", async () => {
        const entered = deferred();
        const release = deferred();
        const old = envelope("mymod", { revision: 1, time: 1_000 });
        const storage = fakeStorage({ "studio.draft.mymod": JSON.stringify(old) });
        const idb = fakeIdb({}, {
            set: async () => {
                entered.resolve();
                await release.promise;
            },
        });
        const store = createAutosaveStore({ storage, idb, now: () => 2_000 });
        const large = envelope("mymod", {
            revision: 2,
            time: 2_000,
            entity: { ...draft, params: { blob: "x".repeat(1024 * 1024) } },
        });

        const pending = store.save(large);
        await entered.promise;
        assert.deepEqual(JSON.parse(storage.data.get("studio.draft.mymod")), old);
        release.resolve();
        assert.equal((await pending).storage, "idb");
        assert.equal(storage.data.size, 0, "old local удаляется только после IDB commit");
    });

    it("clear, вызванный во время pending write, выполняется после него и не даёт draft воскреснуть", async () => {
        const entered = deferred();
        const release = deferred();
        const storage = fakeStorage();
        const idb = fakeIdb({}, {
            set: async () => {
                entered.resolve();
                await release.promise;
            },
        });
        const store = createAutosaveStore({ storage, idb, now: () => 2_000 });
        const large = envelope("mymod", { entity: { blob: "x".repeat(1024 * 1024) } });

        const saving = store.save(large);
        const clearing = store.clear("mymod");
        await entered.promise;
        release.resolve();
        await saving;
        assert.equal((await clearing).status, "cleared");
        assert.equal(await store.load("mymod"), null);
        assert.equal(storage.data.size, 0);
        assert.equal(idb.data.size, 0);
    });

    it("rapid saves последовательно коммитятся и оставляют последнюю revision", async () => {
        const entered = deferred();
        const release = deferred();
        let writes = 0;
        const storage = {
            getItem: () => null,
            setItem: () => { throw new Error("quota"); },
            removeItem: () => {},
        };
        const idb = fakeIdb({}, {
            set: async () => {
                writes += 1;
                if (writes === 1) {
                    entered.resolve();
                    await release.promise;
                }
            },
        });
        const store = createAutosaveStore({ storage, idb, now: () => 3_000 });
        const first = envelope("mymod", { revision: 1, time: 1_000, entity: { ...draft, id: "first" } });
        const second = envelope("mymod", { revision: 2, time: 2_000, entity: { ...draft, id: "second" } });

        const firstSave = store.save(first);
        const secondSave = store.save(second);
        await entered.promise;
        release.resolve();
        await Promise.all([firstSave, secondSave]);
        assert.deepEqual(await store.load("mymod"), second);
    });

    it("stale save не перезаписывает более новую revision", async () => {
        const storage = fakeStorage();
        const idb = fakeIdb();
        const store = createAutosaveStore({ storage, idb, now: () => 3_000 });
        const newest = envelope("mymod", { revision: 5, time: 2_000, entity: { ...draft, id: "newest" } });
        const stale = envelope("mymod", { revision: 4, time: 2_500, entity: { ...draft, id: "stale" } });
        await store.save(newest);

        const result = await store.save(stale);
        assert.equal(result.status, "stale");
        assert.deepEqual(await store.load("mymod"), newest);
    });

    it("очереди разных модулей независимы", async () => {
        const entered = deferred();
        const release = deferred();
        const storage = fakeStorage();
        const originalSet = storage.setItem;
        storage.setItem = (key, value) => {
            if (key.endsWith("alpha")) throw new Error("force idb");
            originalSet(key, value);
        };
        const idb = fakeIdb({}, {
            set: async (key) => {
                if (key === "alpha") {
                    entered.resolve();
                    await release.promise;
                }
            },
        });
        const store = createAutosaveStore({ storage, idb, now: () => 2_000 });
        const alpha = store.save(envelope("alpha"));
        await entered.promise;

        const beta = await Promise.race([
            store.save(envelope("beta")),
            new Promise((_, reject) => setTimeout(() => reject(new Error("beta blocked by alpha")), 100)),
        ]);
        assert.equal(beta.storage, "local");
        release.resolve();
        await alpha;
    });

    it("clear удаляет обе копии одного модуля, не затрагивая другой", async () => {
        const storage = fakeStorage({
            "studio.draft.alpha": rawEnvelope("alpha"),
            "studio.draft.beta": rawEnvelope("beta"),
        });
        const idb = fakeIdb({ alpha: rawEnvelope("alpha"), beta: rawEnvelope("beta") });
        const store = createAutosaveStore({ storage, idb, now: () => 2_000 });

        assert.equal((await store.clear("alpha")).status, "cleared");
        assert.equal(storage.data.has("studio.draft.alpha"), false);
        assert.equal(idb.data.has("alpha"), false);
        assert.equal(storage.data.has("studio.draft.beta"), true);
        assert.equal(idb.data.has("beta"), true);
    });
});
