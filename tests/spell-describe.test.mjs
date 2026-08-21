// Автоописания заклинаний: русский и английский варианты должны покрывать все
// рецепты и говорить одно и то же.
//
// Тест появился после находки: describeSpellEn знал только девять рецептов из
// тридцати четырёх, и на английском клиенте подсказка оставалась пустой. Проверка
// покрытия не даст находке вернуться.

import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { KIND_RECIPES, recipeDefaults } from "../shared/recipes/index.mjs";
import { describeSpell, describeSpellEn } from "../shared/recipes/spell-describe.mjs";

// Экспертный режим описывать нечем: эффекты там задаёт автор вручную, рецепт о них
// ничего не знает. Обе функции возвращают для него пустую строку намеренно.
const WITHOUT_DESCRIPTION = new Set(["custom"]);

const spellRecipes = KIND_RECIPES.spell.recipes.filter((recipe) => !WITHOUT_DESCRIPTION.has(recipe.id));

/** Набор макросов клиента ($s1, $t1, $d, …) в тексте — отсортированный, без повторов. */
function macros(text) {
    return [...new Set([...String(text).matchAll(/\$[a-z]\d*/gi)].map((match) => match[0]))].sort();
}

describe("автоописание заклинаний", () => {
    it("оба языка знают все рецепты", () => {
        const empty = spellRecipes
            .filter((recipe) => {
                const values = recipeDefaults(recipe);
                return !describeSpell(recipe.id, values) || !describeSpellEn(recipe.id, values);
            })
            .map((recipe) => recipe.id);
        assert.deepEqual(empty, [], `без описания остались рецепты: ${empty.join(", ")}`);
    });

    it("экспертный режим описания не имеет — это осознанно", () => {
        const custom = KIND_RECIPES.spell.recipes.find((recipe) => recipe.id === "custom");
        assert.ok(custom, "рецепт custom должен существовать");
        const values = recipeDefaults(custom);
        assert.equal(describeSpell("custom", values), "");
        assert.equal(describeSpellEn("custom", values), "");
    });

    it("макросы клиента в обоих языках совпадают", () => {
        const broken = [];
        for (const recipe of spellRecipes) {
            const values = recipeDefaults(recipe);
            const ru = macros(describeSpell(recipe.id, values));
            const en = macros(describeSpellEn(recipe.id, values));
            if (ru.join(",") !== en.join(",")) broken.push(`${recipe.id}: ru [${ru}] ≠ en [${en}]`);
        }
        assert.deepEqual(broken, [], `макросы разошлись: ${broken.join(" | ")}`);
    });

    it("макросы совпадают и у необязательных эффектов", () => {
        // Плоская добавка к урону оружия и урон при отбрасывании включаются только
        // ненулевым значением и печатаются вторым эффектом — макросом $s2.
        for (const [recipeId, values] of [
            ["weapon-strike", { percent: 120, bonus: 50 }],
            ["knockback", { radius: 10, damage: 300 }],
            ["charge", { stunSeconds: 2 }],
        ]) {
            assert.deepEqual(
                macros(describeSpellEn(recipeId, values)),
                macros(describeSpell(recipeId, values)),
                `${recipeId}: набор макросов разошёлся`,
            );
        }
    });

    it("в английских описаниях нет кириллицы", () => {
        const cyrillic = spellRecipes
            .map((recipe) => [recipe.id, describeSpellEn(recipe.id, recipeDefaults(recipe))])
            .filter(([, text]) => /[А-Яа-яЁё]/.test(text))
            .map(([id]) => id);
        assert.deepEqual(cyrillic, [], `по-русски написаны: ${cyrillic.join(", ")}`);
    });

    it("английский текст заканчивается точкой", () => {
        const broken = spellRecipes
            .map((recipe) => [recipe.id, describeSpellEn(recipe.id, recipeDefaults(recipe))])
            .filter(([, text]) => !text.endsWith("."))
            .map(([id]) => id);
        assert.deepEqual(broken, [], `без точки в конце: ${broken.join(", ")}`);
    });

    it("двойных пробелов от незаполненных подстановок нет", () => {
        // Школа без значения раньше давала «Deals $s1  damage» с двумя пробелами.
        for (const recipeId of ["damage", "aoe-damage", "dot", "leech"]) {
            assert.doesNotMatch(describeSpellEn(recipeId, {}), / {2}/, `${recipeId}: двойной пробел`);
        }
    });
});

describe("ветвления автоописания", () => {
    /** Все варианты дают разный текст — и по-русски, и по-английски. */
    function branches(recipeId, variants) {
        const ru = variants.map((values) => describeSpell(recipeId, values));
        const en = variants.map((values) => describeSpellEn(recipeId, values));
        assert.equal(new Set(ru).size, variants.length, `${recipeId}: русские варианты совпали — ${ru.join(" | ")}`);
        assert.equal(new Set(en).size, variants.length, `${recipeId}: английские варианты совпали — ${en.join(" | ")}`);
        assert.ok(
            en.every((text) => text.length > 0),
            `${recipeId}: пустой английский вариант`,
        );
    }

    it("контроль различает шесть видов", () => {
        branches(
            "control",
            ["stun", "root", "fear", "silence", "disarm", "confuse"].map((control) => ({ control })),
        );
        assert.match(describeSpellEn("control", { control: "fear" }), /flee in terror/);
        assert.match(describeSpellEn("control", { control: "silence" }), /Silences/);
    });

    it("неуязвимость различает три режима", () => {
        branches("immunity", [
            { mode: "school", school: "FIRE" },
            { mode: "damage" },
            { mode: "unattackable" },
        ]);
        assert.match(describeSpellEn("immunity", { mode: "school", school: "FIRE" }), /fire damage/);
    });

    it("ускорение различает атаки и заклинания", () => {
        branches("haste", [
            { melee: true, casting: true, percent: 30 },
            { melee: false, casting: true, percent: 30 },
            { melee: true, casting: false, percent: 30 },
        ]);
    });

    it("восстановление ресурса называет ресурс", () => {
        branches("restore-power", [{ power: "MANA" }, { power: "RAGE" }, { power: "ENERGY" }, { power: "RUNIC_POWER" }]);
        assert.match(describeSpellEn("restore-power", { power: "RUNIC_POWER" }), /runic power/);
    });

    it("скрытность различает незаметность и невидимость", () => {
        branches("stealth", [{ mode: "stealth" }, { mode: "invisibility" }]);
    });

    it("числа из значений попадают в текст", () => {
        assert.match(describeSpellEn("speed", { percent: 70 }), /by 70% for \$d\./);
        assert.match(describeSpellEn("aoe-damage", { school: "FROST", radius: 12 }), /frost damage to all enemies within 12 yards/);
        assert.match(describeSpellEn("resurrect", { healthPercent: 60, manaPercent: 20 }), /60% health and 20% mana/);
        assert.match(describeSpellEn("dispel", { count: 1 }), /Removes 1 effect from an ally\./);
        assert.match(describeSpellEn("dispel", { count: 3, enemy: true }), /Removes 3 effects from an enemy\./);
    });

    it("«только на себя» меняет адресата", () => {
        assert.match(describeSpellEn("heal", { self: true }), /Heals you/);
        assert.match(describeSpellEn("heal", { self: false }), /Heals the target/);
        assert.match(describeSpellEn("thorns", { self: true }), /strikes you in melee/);
        assert.match(describeSpellEn("transform", { self: true }), /Transforms you/);
    });
});
