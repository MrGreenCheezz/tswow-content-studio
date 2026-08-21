// Отложенный черновик: что кладётся в localStorage и что оттуда возвращается.
//
// Хранилище подставляется заглушкой — модуль специально написан так, чтобы его
// можно было проверить без браузера.

import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { clearLocal, loadLocal, savedAtLabel, saveLocal } from "../web/autosave.mjs";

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
