// Снимки кодогенерации: node --test tests/codegen-snapshot.test.mjs
//
// Каждый рецепт из KIND_RECIPES прогоняется через emitEntity() с одним и тем же
// черновиком, и результат сверяется с эталоном в tests/snapshots/.
//
// Снимки — детектор изменений, а не спецификация. Они не утверждают, что
// напечатанный код правильный: они лишь ловят момент, когда правка в одном
// рецепте молча меняет вывод в двадцати других. Поэтому расхождение — это не
// «тест сломался», а «посмотри глазами, ты этого хотел?».
//
// Эталоны зависят от версии tswow: каталог собирается из .d.ts установки, и
// после её обновления вывод законно меняется. Обновлять снимки — только
// осознанно, через UPDATE_SNAPSHOTS=1, и объяснять в коммите, что именно
// поехало и почему это нормально.

import { strict as assert } from "node:assert";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { installPaths } from "../server/config.mjs";
import { emitEntity } from "../server/codegen/index.mjs";
import { KIND_RECIPES, recipeDefaults } from "../shared/recipes/index.mjs";

const SNAP_DIR = join(fileURLToPath(new URL(".", import.meta.url)), "snapshots");
const UPDATE = Boolean(process.env.UPDATE_SNAPSHOTS);

// Без установки каталог не собрать, а без каталога генератор печатает не то же
// самое — сравнивать нечего, тесты пропускаются, а не падают.
const installed = existsSync(join(installPaths().root ?? "", "modules"));
const catalog = installed ? (await import("../server/catalog/index.mjs")).buildCatalog() : null;

/**
 * Черновик для снимка. Всё зафиксировано намертво: ни дат, ни случайных чисел,
 * ни путей этой машины — иначе снимок расходился бы сам с собой при каждом
 * прогоне и перестал бы что-либо ловить.
 */
function snapshotDraft(kind, recipe, name = { ru: "Снимок", en: "Snapshot" }) {
    return {
        kind,
        recipe: recipe.id,
        id: `snap-${recipe.id}`,
        name,
        description: { ru: "", en: "" },
        icon: "",
        parent: 0,
        params: recipeDefaults(recipe),
        enabled: true,
    };
}

/** Сверить код с эталоном на диске (или переписать эталон при UPDATE_SNAPSHOTS). */
function checkSnapshot(fileName, code) {
    const file = join(SNAP_DIR, fileName);
    if (UPDATE) {
        writeFileSync(file, code, "utf8");
        return;
    }
    assert.ok(
        existsSync(file),
        `нет эталона ${fileName} — создайте его: UPDATE_SNAPSHOTS=1 node --test tests/codegen-snapshot.test.mjs`,
    );
    assert.equal(code, readFileSync(file, "utf8"), `вывод ${fileName} разошёлся с эталоном`);
}

describe("снимки кодогенерации", { skip: installed ? false : "нет установки tswow" }, () => {
    if (UPDATE) mkdirSync(SNAP_DIR, { recursive: true });

    for (const [kind, group] of Object.entries(KIND_RECIPES)) {
        // У некоторых видов контента (generic, addon) рецептов нет вовсе — их в
        // реестре просто не будет, но пустую группу лучше пережить, чем упасть.
        for (const recipe of group?.recipes ?? []) {
            it(`${kind}/${recipe.id}`, () => {
                const { code } = emitEntity(snapshotDraft(kind, recipe), catalog, "snap");
                checkSnapshot(`${kind}.${recipe.id}.ts`, code);
            });
        }
    }

    it("вывод не зависит от прогона", () => {
        // Дважды подряд один и тот же черновик обязан дать один и тот же код:
        // если сюда просочится дата, счётчик или обход Map с плавающим порядком,
        // все снимки станут шумом и их начнут обновлять не глядя.
        const drifted = [];
        for (const [kind, group] of Object.entries(KIND_RECIPES)) {
            for (const recipe of group?.recipes ?? []) {
                const draft = snapshotDraft(kind, recipe);
                const first = emitEntity(draft, catalog, "snap").code;
                const second = emitEntity(snapshotDraft(kind, recipe), catalog, "snap").code;
                if (first !== second) drifted.push(`${kind}/${recipe.id}`);
            }
        }
        assert.deepEqual(drifted, [], `вывод плавает у: ${drifted.join(", ")}`);
    });

    it("ни один снимок не пустой и без следов undefined", () => {
        // Пустой файл или NaN в числе означают, что рецепт сломан, — эталон с
        // таким содержимым закрепил бы поломку как «правильный» вывод.
        const bad = [];
        for (const [kind, group] of Object.entries(KIND_RECIPES)) {
            for (const recipe of group?.recipes ?? []) {
                const { code } = emitEntity(snapshotDraft(kind, recipe), catalog, "snap");
                if (!code.trim()) bad.push(`${kind}/${recipe.id}: пустой вывод`);
                else if (/\b(undefined|NaN)\b/.test(code)) bad.push(`${kind}/${recipe.id}: ${code.match(/.*\b(?:undefined|NaN)\b.*/)[0].trim()}`);
            }
        }
        assert.deepEqual(bad, [], bad.join("\n"));
    });

    // Язык записи (этап 5). Берётся оружие: у него из локализованного печатается
    // одно название, и по коду сразу видно, какие колонки генератор считает
    // обязательными.
    describe("язык записи", () => {
        const weapon = KIND_RECIPES.item?.recipes.find((recipe) => recipe.id === "weapon");
        const itemCode = (name) => emitEntity(snapshotDraft("item", weapon, name), catalog, "snap").code;

        it("только немецкое название — печатается deDE, русского нет", () => {
            const code = itemCode({ de: "Feuerpfeil" });
            checkSnapshot("locale.german-only.ts", code);
            assert.match(code, /\.Name\.deDE\.set\("Feuerpfeil"\);/);
            assert.ok(!code.includes("ruRU"), `в коде появилась русская колонка:\n${code}`);
            // Подпись блока тоже берётся из заполненного языка, а не из идентификатора.
            assert.match(code, /── Feuerpfeil /);
        });

        it("старая запись {ru, en} печатается как прежде", () => {
            const code = itemCode({ ru: "Огненная стрела", en: "Fire Arrow" });
            checkSnapshot("locale.legacy-ru-en.ts", code);
            assert.match(code, /\.Name\.ruRU\.set\("Огненная стрела"\);/);
            assert.match(code, /\.Name\.enGB\.set\("Fire Arrow"\);/);
            // Кроме названия старая запись обязана давать ровно тот же код, что и
            // любая другая: этап 5 не должен был тронуть ничего, кроме локалей.
            const reference = readFileSync(join(SNAP_DIR, "item.weapon.ts"), "utf8");
            const strip = (text) => text.replace(/^.*\.Name\.\w+\.set\(.*$\n?/gm, "").replace(/^\/\/ ── .*$\n?/m, "");
            assert.equal(strip(code), strip(reference));
        });
    });
});
