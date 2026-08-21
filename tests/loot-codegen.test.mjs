// Печать и проверка таблицы добычи: node --test tests/loot-codegen.test.mjs
//
// Два независимых сюжета в одном файле, потому что источник у них один — строка
// добычи:
//   1. числа строки печатаются целыми. Запись, написанную прежним выпуском студии
//      или руками в content/*.json, никто не обязан заполнять полностью, а
//      `addItem(123, undefined, undefined, undefined)` — это не кривая добыча,
//      а падение tsc на сборке модуля;
//   2. придирки checkLoot() (shared/loot-sim.mjs) доезжают до сборки. Раньше их
//      видел только тот, кто открыл форму, — недостижимая строка уезжала в
//      собранный модуль молча.
//
// Часть проверок опирается на настоящую установку tswow (без неё не собрать
// каталог) и без неё пропускается, а не падает — как в tests/studio.test.mjs.

import { strict as assert } from "node:assert";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { installPaths } from "../server/config.mjs";
import { buildIR, emitEntity, generateModule } from "../server/codegen/index.mjs";
import { emitCreature } from "../server/codegen/creature.mjs";
import { lootCall } from "../server/codegen/world.mjs";
import { KIND_RECIPES, recipeDefaults } from "../shared/recipes/index.mjs";

const installed = existsSync(join(installPaths().root ?? "", "modules"));
const catalog = installed ? (await import("../server/catalog/index.mjs")).buildCatalog() : null;

/** Черновик любого вида контента с подставленными значениями рецепта. */
function draft(kind, recipeId, name, params = {}) {
    const recipe = KIND_RECIPES[kind].recipes.find((item) => item.id === recipeId);
    return { kind, recipe: recipeId, id: `test-${recipeId}`, name, params: { ...recipeDefaults(recipe), ...params } };
}

/** Существо с рецептом «враждебное существо»: у него одна таблица добычи. */
const creature = (params) => draft("creature", "enemy", { ru: "Подопытный", en: "Test mob" }, params);

/** Две строки одной группы: вместе они дают больше 100 % — хвост группы недостижим. */
const overfilledGroup = [
    { item: 11, chance: 100, min: 1, max: 1, group: 1 },
    { item: 12, chance: 50, min: 1, max: 1, group: 1 },
];

/**
 * Только придирки к добыче. У записи хватает и других предупреждений («не выбран
 * внешний вид»), и проверять их здесь нечего — а сорваться на них тест мог бы.
 */
const lootOnly = (warnings) => (warnings ?? []).filter((text) => text.includes("таблица"));

describe("строка добычи в коде", () => {
    it("строка без полей печатается значениями по умолчанию", () => {
        // Главный случай находки: в JSON есть только предмет.
        const call = lootCall({ item: 5 }, { imports: new Set() });
        assert.equal(call, "addItem(5, 100, 1, 1)");
        assert.doesNotMatch(call, /\b(undefined|NaN|Infinity)\b/);
    });

    it("пустые и испорченные значения тоже заменяются", () => {
        // Пустое поле формы приезжает строкой, а не числом; «три» не приезжает ниоткуда,
        // но пережить его надо: файл записи правят руками.
        assert.equal(lootCall({ item: 5, chance: "", min: null, max: "три", group: undefined }), "addItem(5, 100, 1, 1)");
    });

    it("нормальная строка печатается как прежде", () => {
        assert.equal(lootCall({ item: 1234, chance: 35, min: 1, max: 3, group: 0 }), "addItem(1234, 35, 1, 3)");
    });

    it("группа даёт позиционный false перед номером группы", () => {
        // Четвёртый аргумент addItem — quest, и пропустить его нельзя: номер группы
        // стоит пятым (Loot.d.ts: addItem(item, chance, minCount, maxCount, quest?, groupId?)).
        assert.equal(lootCall({ item: 1234, chance: 20, min: 1, max: 1, group: 2 }), "addItem(1234, 20, 1, 1, false, 2)");
    });

    it("дробное количество округляется до штук", () => {
        assert.equal(lootCall({ item: 5, chance: 100, min: 1.4, max: 2.6 }), "addItem(5, 100, 1, 3)");
    });

    it("ссылка на запись модуля остаётся константой", () => {
        const ctx = { imports: new Set() };
        assert.equal(lootCall({ item: { local: "item", id: "sword" } }, ctx), "addItem(ITEM_SWORD.ID, 100, 1, 1)");
        assert.equal(ctx.imports.size, 1, "ссылка обязана попросить import");
    });
});

describe("добыча в сборке", { skip: installed ? false : "нет установки tswow" }, () => {
    it("строка без полей доезжает до кода целым вызовом", () => {
        const { code } = emitEntity(creature({ loot: [{ item: 5 }] }), catalog, "test");
        assert.match(code, /loot\.addItem\(5, 100, 1, 1\);/);
        assert.doesNotMatch(code, /\b(undefined|NaN)\b/, "в коде модуля не должно быть ни undefined, ни NaN");
    });

    it("сумма шансов в группе больше 100 — предупреждение", () => {
        const { warnings } = emitEntity(creature({ loot: overfilledGroup }), catalog, "test");
        assert.equal(lootOnly(warnings).length, 1, `ожидалась одна придирка, получено: ${warnings.join(" | ")}`);
        assert.match(lootOnly(warnings)[0], /в группе 1 сумма шансов 150% — часть строк недостижима/);
    });

    it("«от» больше «до» — предупреждение", () => {
        const { warnings } = emitEntity(creature({ loot: [{ item: 11, chance: 100, min: 3, max: 1, group: 0 }] }), catalog, "test");
        assert.match(lootOnly(warnings).join(" | "), /строка 1: «от» больше «до»/);
    });

    it("предупреждение называет таблицу — у существа их три", () => {
        const skinning = [
            { item: 11, chance: 80, min: 1, max: 1, group: 3 },
            { item: 12, chance: 80, min: 1, max: 1, group: 3 },
        ];
        const { warnings } = emitEntity(draft("creature", "custom", { ru: "Подопытный" }, { skinning }), catalog, "test");
        assert.match(lootOnly(warnings).join(" | "), /таблица «Добыча при снятии шкуры»/);
    });

    it("у объекта, рыбалки и узла профессии проверка та же", () => {
        const pair = [
            { item: 11, chance: 90, min: 1, max: 1, group: 1 },
            { item: 12, chance: 90, min: 1, max: 1, group: 1 },
        ];
        const cases = [
            draft("gameobject", "chest", { ru: "Сундук" }, { loot: pair }),
            draft("world", "fishing", { ru: "Пруд" }, { area: 1, loot: pair }),
            draft("classkit", "gathering-node", { ru: "Жила" }, { loot: pair }),
        ];
        for (const entity of cases) {
            const { warnings } = emitEntity(entity, catalog, "test");
            assert.match(lootOnly(warnings).join(" | "), /сумма шансов 180% — часть строк недостижима/, `молчит ${entity.kind}/${entity.recipe}`);
        }
    });

    it("сборка модуля показывает те же придирки", () => {
        // emitEntity зовёт предпросмотр, generateModule — кнопка «Собрать»: замечание
        // обязано дойти до обеих, иначе его увидит только тот, кто открыл запись.
        const { warnings } = generateModule("test", { creature: [creature({ loot: overfilledGroup })] }, catalog);
        assert.match(lootOnly(warnings).join(" | "), /в группе 1 сумма шансов 150%/);
    });

    it("чистая таблица предупреждений не порождает", () => {
        // Иначе придирки превратятся в шум и их перестанут читать.
        const clean = [
            { item: 11, chance: 35, min: 1, max: 3, group: 0 },
            { item: 12, chance: 60, min: 1, max: 1, group: 1 },
            { item: 13, chance: 40, min: 1, max: 1, group: 1 },
        ];
        const { warnings } = emitEntity(creature({ loot: clean }), catalog, "test");
        assert.deepEqual(lootOnly(warnings), []);
        const module = generateModule("test", { creature: [creature({ loot: clean })] }, catalog);
        assert.deepEqual(lootOnly(module.warnings), []);
    });

    it("строка без предмета — предупреждение эмиттера", () => {
        // Через emitEntity такую строку не провести: cleanLoot в shared/recipes
        // выбрасывает строки без предмета ещё до генератора, и предупреждать было бы
        // уже не о чем. Проверяем сам эмиттер — он же остаётся последним рубежом для
        // описаний, собранных не рецептом.
        const ir = buildIR(creature());
        ir.loot = [{ item: 0, chance: 100, min: 1, max: 1, group: 0 }];
        const warnings = [];
        emitCreature(ir, catalog, "test", warnings);
        assert.match(lootOnly(warnings).join(" | "), /строка 1: предмет не выбран/);
    });
});
