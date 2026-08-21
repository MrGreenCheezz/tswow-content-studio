// Пустое обязательное поле обязано говорить о себе.
//
// Раньше каждый эмиттер решал это сам, и половина молчала: заклинание «обучение»
// с незаполненным полем печатало `.LearntSpell.set(0)`, собиралось без единого
// замечания и в игре не работало. Узнать об этом было неоткуда.
//
// Проверка одна на все рецепты и опирается на признак `required`, которым форма
// помечает поле звёздочкой, — этот тест следит, чтобы они не разошлись.

import { strict as assert } from "node:assert";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { installPaths } from "../server/config.mjs";
import { KIND_RECIPES, recipeDefaults } from "../shared/recipes/index.mjs";
import { requiredNotes } from "../shared/recipes/common.mjs";

const installed = existsSync(join(installPaths().root ?? "", "modules"));

/** Черновик на значениях по умолчанию — то есть с пустыми обязательными полями. */
function draft(kind, recipeId, params = {}) {
    const recipe = KIND_RECIPES[kind].recipes.find((item) => item.id === recipeId);
    if (!recipe) throw new Error(`нет рецепта ${kind}/${recipeId}`);
    return {
        entity: { kind, recipe: recipeId, id: `probe-${recipeId}`, name: { ru: "Проба" }, params: { ...recipeDefaults(recipe), ...params }, enabled: true },
        recipe,
    };
}

describe("предупреждения о пустых обязательных полях", () => {
    it("пустая обязательная ссылка порождает замечание", () => {
        const { recipe, entity } = draft("spell", "learn");
        const notes = requiredNotes(recipe, entity.params);
        assert.equal(notes.length, 1, `ожидалось одно замечание, вышло: ${JSON.stringify(notes)}`);
        assert.match(notes[0], /Чему обучить/);
    });

    it("заполненная ссылка замечаний не даёт", () => {
        const { recipe, entity } = draft("spell", "learn", { spell: 133 });
        assert.deepEqual(requiredNotes(recipe, entity.params), []);
    });

    it("локальная ссылка на запись модуля считается заполненной", () => {
        const { recipe, entity } = draft("spell", "learn", { spell: { local: "spell", id: "other" } });
        assert.deepEqual(requiredNotes(recipe, entity.params), []);
    });

    it("обязательное число тоже проверяется", () => {
        // spell/summon: без номера существа печатается MiscValueA.set(0) —
        // код собирается, а в игре не призывается никто.
        const empty = draft("spell", "summon");
        assert.equal(requiredNotes(empty.recipe, empty.entity.params).length, 1);
        const filled = draft("spell", "summon", { creature: 299 });
        assert.deepEqual(requiredNotes(filled.recipe, filled.entity.params), []);
    });

    it("рецепт может отдать своё сообщение вместо общего", () => {
        // Пустая строка в requiredNote означает «поле обязательное, но говорит
        // о нём генератор сам» — иначе человек получил бы два сообщения об одном.
        const { recipe, entity } = draft("world", "flight-path");
        const points = recipe.fields.filter((field) => field.requiredNote === "");
        assert.ok(points.length >= 2, "у маршрута полёта обе точки помечены так");
        assert.deepEqual(requiredNotes(recipe, entity.params), []);
    });

    it("список известных пустых обязательных полей не растёт молча", () => {
        // Снимок сегодняшнего положения дел: какие рецепты на значениях по
        // умолчанию требуют ручного заполнения. Если строка исчезла — поле стало
        // необязательным или у него появилось значение; если появилась новая —
        // в рецепте завели обязательное поле без значения по умолчанию.
        const found = [];
        for (const [kind, group] of Object.entries(KIND_RECIPES)) {
            for (const recipe of group.recipes ?? []) {
                const notes = requiredNotes(recipe, recipeDefaults(recipe));
                if (notes.length) found.push(`${kind}/${recipe.id}`);
            }
        }
        assert.deepEqual(
            found.sort(),
            [
                "classkit/glyph",
                "classkit/mount",
                "item/consumable",
                "profession/craft",
                "quest/collect",
                "quest/kill",
                "spell/create-item",
                "spell/learn",
                "spell/mount",
                "spell/place-object",
                "spell/proc",
                "spell/summon",
                "spell/transform",
            ],
            "изменился список рецептов с незаполненными обязательными полями",
        );
    });
});

describe("замечания доходят до сборки", { skip: installed ? false : "нет установки tswow" }, () => {
    it("предупреждение видно и в предпросмотре, и в сборке модуля — и ровно один раз", async () => {
        const { buildCatalog } = await import("../server/catalog/index.mjs");
        const { emitEntity, generateModule } = await import("../server/codegen/index.mjs");
        const catalog = buildCatalog();
        const { entity } = draft("spell", "learn");

        const preview = emitEntity(entity, catalog, "test");
        const about = (list) => list.filter((text) => /Чему обучить/.test(text));
        assert.equal(about(preview.warnings).length, 1, `в предпросмотре: ${JSON.stringify(preview.warnings)}`);

        const built = generateModule("test", { spell: [entity] }, catalog);
        assert.equal(about(built.warnings).length, 1, `в сборке: ${JSON.stringify(built.warnings)}`);
    });
});
