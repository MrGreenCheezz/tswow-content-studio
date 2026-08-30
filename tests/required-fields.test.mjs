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
import { generateModule, inspectGenerationInput, requiredFieldDiagnostics } from "../server/codegen/index.mjs";
import { KIND_RECIPES, recipeDefaults } from "../shared/recipes/index.mjs";
import { requiredDiagnostics, requiredNotes } from "../shared/recipes/common.mjs";

const installed = existsSync(join(installPaths().root ?? "", "modules"));
const DIAGNOSTIC_KEYS = ["severity", "code", "message", "entity", "path", "hint", "source"];

/** Черновик на значениях по умолчанию — то есть с пустыми обязательными полями. */
function draft(kind, recipeId, params = {}) {
    const recipe = KIND_RECIPES[kind].recipes.find((item) => item.id === recipeId);
    if (!recipe) throw new Error(`нет рецепта ${kind}/${recipeId}`);
    return {
        entity: { kind, recipe: recipeId, id: `probe-${recipeId}`, name: { ru: "Проба", en: "Probe" }, params: { ...recipeDefaults(recipe), ...params }, enabled: true },
        recipe,
    };
}

describe("предупреждения о пустых обязательных полях", () => {
    it("возвращает canonical blocker с точной записью и JSON Pointer", () => {
        const { recipe, entity } = draft("spell", "learn");
        const diagnostics = requiredDiagnostics(recipe, entity.params, entity);
        assert.equal(diagnostics.length, 1);
        assert.deepEqual(Object.keys(diagnostics[0]), DIAGNOSTIC_KEYS);
        assert.deepEqual(diagnostics[0], {
            severity: "blocker",
            code: "REQUIRED_FIELD",
            message: "Заполните обязательное поле «Чему обучить» перед сборкой. Черновик можно сохранить.",
            entity: { kind: "spell", id: "probe-learn", label: "Проба" },
            path: "/params/spell",
            hint: "",
            source: "recipe",
        });
    });

    it("экранирует имя поля по RFC6901", () => {
        const recipe = { fields: [{ name: "spell/id~", label: "Ссылка", type: "spell", required: true }] };
        const [diagnostic] = requiredDiagnostics(recipe, { "spell/id~": 0 }, { kind: "spell", id: "escaped", name: { en: "Escaped" } });
        assert.equal(diagnostic.path, "/params/spell~1id~0");
        assert.deepEqual(diagnostic.entity, { kind: "spell", id: "escaped", label: "Escaped" });
    });

    it("проверяет common name по primary locale и ставит root path", () => {
        const recipe = KIND_RECIPES.spell.recipes.find((item) => item.id === "damage");
        const entity = {
            kind: "spell",
            recipe: "damage",
            id: "primary-locale-probe",
            name: { ru: "Только по-русски", en: "" },
            params: recipeDefaults(recipe),
            enabled: true,
        };

        const missing = requiredFieldDiagnostics(entity, "spell", { primaryLocale: "en" });
        assert.deepEqual(missing.map((diagnostic) => diagnostic.path), ["/name"]);
        assert.equal(missing[0].entity.label, "Только по-русски");

        entity.name.en = "English name";
        assert.deepEqual(requiredFieldDiagnostics(entity, "spell", { primaryLocale: "en" }), []);
        entity.name = "Legacy scalar name";
        assert.deepEqual(requiredFieldDiagnostics(entity, "spell", { primaryLocale: "en" }), []);
    });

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
        assert.deepEqual(
            requiredDiagnostics(recipe, entity.params, entity).map((diagnostic) => diagnostic.path),
            ["/params/startPos", "/params/endPos"],
            "requiredNote='' отключает только legacy warning, но не blocker",
        );
    });

    it("список известных пустых обязательных полей не растёт молча", () => {
        // Снимок сегодняшнего положения дел: какие рецепты на значениях по
        // умолчанию требуют ручного заполнения. Если строка исчезла — поле стало
        // необязательным или у него появилось значение; если появилась новая —
        // в рецепте завели обязательное поле без значения по умолчанию.
        const found = [];
        for (const [kind, group] of Object.entries(KIND_RECIPES)) {
            for (const recipe of group.recipes ?? []) {
                const diagnostics = requiredDiagnostics(recipe, recipeDefaults(recipe), { kind, id: recipe.id });
                if (diagnostics.length) found.push(`${kind}/${recipe.id}`);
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
                "world/flight-path",
            ],
            "изменился список рецептов с незаполненными обязательными полями",
        );
    });
});

describe("required blockers в серверном preflight", () => {
    it("inspectGenerationInput и generateModule блокируют неполную включённую запись", () => {
        const { entity } = draft("spell", "learn");
        const direct = requiredFieldDiagnostics(entity);
        assert.equal(direct.length, 1);
        assert.equal(direct[0].path, "/params/spell");

        const inspected = inspectGenerationInput({ spell: [entity] });
        const blocker = inspected.diagnostics.find((diagnostic) => diagnostic.code === "REQUIRED_FIELD");
        assert.ok(blocker, JSON.stringify(inspected));
        assert.equal(blocker.severity, "blocker");
        assert.deepEqual(blocker.entity, { kind: "spell", id: "probe-learn", label: "Проба" });

        const generated = generateModule("test", { spell: [entity] }, { auras: [], effects: [] });
        assert.ok(generated.errors.some((error) => error.code === "REQUIRED_FIELD"), JSON.stringify(generated.errors));
        assert.equal(generated.diagnostics.filter((diagnostic) => diagnostic.code === "REQUIRED_FIELD").length, 1, "canonical blocker не дублируется warning-адаптером");
        assert.deepEqual(generated.outputs, [], "неполный кандидат нельзя передать в публикацию");
    });

    it("выключенная неполная запись остаётся исключённой, а не blocker", () => {
        const { entity } = draft("spell", "learn");
        entity.enabled = false;
        const inspected = inspectGenerationInput({ spell: [entity] });
        assert.equal(inspected.diagnostics.some((diagnostic) => diagnostic.code === "REQUIRED_FIELD"), false);
        assert.equal(inspected.excluded.length, 1);
    });

    it("не принимает пустые строки точек за заполненный required-список", () => {
        const { entity } = draft("world", "flight-path", { startPos: [{}], endPos: [{}] });
        entity.name = "Legacy scalar name";

        const direct = requiredFieldDiagnostics(entity, "world");
        assert.deepEqual(
            direct.map((diagnostic) => diagnostic.path),
            ["/params/startPos", "/params/endPos"],
        );
        assert.deepEqual(generateModule("test", { world: [entity] }, {}).outputs, []);

        entity.params.startPos = [{ x: 0, y: 0 }];
        entity.params.endPos = [{ x: 0, y: 0 }];
        assert.deepEqual(requiredFieldDiagnostics(entity, "world"), []);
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
