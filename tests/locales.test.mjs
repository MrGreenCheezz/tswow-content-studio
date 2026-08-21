// Языки игрового контента: чтение старого формата и выбор текста для показа.

import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import {
    dbcOf,
    filledLocales,
    isLocaleCode,
    labelOf,
    locText,
    LOCALES,
    normalizeLoc,
    visibleLocales,
} from "../shared/locales.mjs";

describe("справочник локалей", () => {
    it("восемь языков клиента не потеряны по дороге", () => {
        assert.ok(LOCALES.length >= 7, `локалей всего ${LOCALES.length}`);
        for (const locale of LOCALES) {
            assert.ok(locale.code && locale.dbc && locale.label, `неполная запись: ${JSON.stringify(locale)}`);
        }
    });

    it("коды колонок совпадают с тем, что ждёт tswow", () => {
        assert.equal(dbcOf("ru"), "ruRU");
        assert.equal(dbcOf("en"), "enGB");
        assert.equal(dbcOf("de"), "deDE");
        assert.equal(dbcOf("такого-нет"), "");
    });

    it("подпись языка — на нём самом", () => {
        assert.equal(labelOf("de"), "Deutsch");
        assert.equal(labelOf("ru"), "Русский");
    });

    it("проверка кода не пропускает мусор", () => {
        assert.equal(isLocaleCode("ru"), true);
        assert.equal(isLocaleCode("ruRU"), false, "имя колонки — не код языка");
        assert.equal(isLocaleCode("__proto__"), false);
        assert.equal(isLocaleCode(undefined), false);
    });
});

describe("чтение значения с языками", () => {
    it("старая пара { ru, en } читается как была", () => {
        assert.deepEqual(normalizeLoc({ ru: "Огненная стрела", en: "Fire arrow" }), { ru: "Огненная стрела", en: "Fire arrow" });
    });

    it("пустые языки выбрасываются", () => {
        assert.deepEqual(normalizeLoc({ ru: "Стрела", en: "", de: "   " }), { ru: "Стрела" });
    });

    it("голая строка считается русской — так выглядели самые старые записи", () => {
        assert.deepEqual(normalizeLoc("Стрела"), { ru: "Стрела" });
        assert.deepEqual(normalizeLoc("Стрела", { bare: "en" }), { en: "Стрела" });
        assert.deepEqual(normalizeLoc("   "), {});
    });

    it("имена колонок tswow тоже понимаются — так значения приходят из импорта", () => {
        assert.deepEqual(normalizeLoc({ ruRU: "Стрела", enGB: "Arrow" }), { ru: "Стрела", en: "Arrow" });
    });

    it("пустота и мусор дают пустой словарь, а не падение", () => {
        assert.deepEqual(normalizeLoc(null), {});
        assert.deepEqual(normalizeLoc(undefined), {});
        assert.deepEqual(normalizeLoc(42), {});
        assert.deepEqual(normalizeLoc({ выдумка: "текст" }), {});
        assert.deepEqual(normalizeLoc({ ru: 5 }), {}, "не строка — не текст");
    });

    it("список заполненных языков идёт в порядке справочника", () => {
        assert.deepEqual(filledLocales({ de: "Pfeil", ru: "Стрела", en: "Arrow" }), ["ru", "en", "de"]);
        assert.deepEqual(filledLocales({}), []);
    });
});

describe("выбор текста для показа", () => {
    const value = { ru: "Стрела", en: "Arrow", de: "Pfeil" };

    it("главный язык побеждает", () => {
        assert.equal(locText(value, "de"), "Pfeil");
        assert.equal(locText(value, "en"), "Arrow");
        assert.equal(locText(value, "ru"), "Стрела");
    });

    it("нет главного — берётся английский, потом русский", () => {
        assert.equal(locText({ en: "Arrow", ru: "Стрела" }, "fr"), "Arrow");
        assert.equal(locText({ ru: "Стрела" }, "fr"), "Стрела");
    });

    it("нет ни того, ни другого — берётся что есть", () => {
        assert.equal(locText({ ko: "화살" }, "fr"), "화살");
    });

    it("пусто — пустая строка, а не «undefined» в списке", () => {
        assert.equal(locText({}, "ru"), "");
        assert.equal(locText(null, "ru"), "");
        assert.equal(locText({ ru: "" }, "ru"), "");
    });

    it("старая запись без английского открывается у англоязычного", () => {
        // Ровно тот случай, ради которого всё затевалось: модуль написан по-русски,
        // человек работает по-английски — в списке должно быть имя, а не идентификатор.
        assert.equal(locText({ ru: "Огненная стрела" }, "en"), "Огненная стрела");
    });
});

describe("видимые в форме языки", () => {
    it("главный всегда первый и всегда есть", () => {
        assert.deepEqual(visibleLocales("de", ["ru", "en"]), ["de", "ru", "en"]);
        assert.deepEqual(visibleLocales("en", ["ru", "en"]), ["en", "ru"]);
    });

    it("мусор в настройке не ломает список", () => {
        assert.deepEqual(visibleLocales("выдумка", ["ru", "нет-такого"]), ["ru"]);
        assert.deepEqual(visibleLocales("en", "не массив"), ["en", "ru"]);
    });
});
