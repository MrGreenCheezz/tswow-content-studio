// Реестр рецептов по типам контента. Используется и формой, и генератором кода.

import { ACHIEVEMENT_COMMON_FIELDS, ACHIEVEMENT_RECIPES, buildAchievementIR } from "./achievement.mjs";
import { buildClasskitIR, CLASSKIT_COMMON_FIELDS, CLASSKIT_RECIPES } from "./classkit.mjs";
import { buildCreatureIR, CREATURE_COMMON_FIELDS, CREATURE_RECIPES } from "./creature.mjs";
import { buildGameObjectIR, GAMEOBJECT_COMMON_FIELDS, GAMEOBJECT_RECIPES } from "./gameobject.mjs";
import { buildItemIR, ITEM_COMMON_FIELDS, ITEM_RECIPES } from "./item.mjs";
import { buildProfessionIR, PROFESSION_COMMON_FIELDS, PROFESSION_RECIPES } from "./profession.mjs";
import { buildQuestIR, QUEST_COMMON_FIELDS, QUEST_RECIPES } from "./quest.mjs";
import { buildSpellIR, SPELL_COMMON_FIELDS, SPELL_RECIPES } from "./spell.mjs";
import { buildWorldIR, WORLD_COMMON_FIELDS, WORLD_RECIPES } from "./world.mjs";

import { checkLoot } from "../loot-sim.mjs";
import { recipeDefaults, requiredDiagnostics, requiredNotes, withNotes } from "./common.mjs";

/**
 * Обёртка сборки промежуточного описания: после рецепта проверяет, не осталось
 * ли пустым обязательное поле, и добавляет canonical blocker. Legacy-текст в
 * notes сохраняется для старых клиентов и комментария в коде, но в canonical
 * diagnostics второй warning не создаётся.
 *
 * Место выбрано намеренно одно на все виды контента. Раньше каждый эмиттер
 * решал это сам, и половина о пустых ссылках молчала: заклинание «обучение»
 * печатало `.LearntSpell.set(0)`, собиралось без единого замечания и не
 * работало в игре. Здесь же проверка достаётся и всем будущим рецептам.
 */
function checkedBuild(recipes, build) {
    return (entity) => {
        const ir = build(entity);
        const recipe = recipes.find((item) => item.id === entity.recipe) ?? recipes[0];
        if (!recipe) return ir;
        const values = { ...recipeDefaults(recipe), ...(entity.params ?? {}) };
        ir.diagnostics = [...(ir.diagnostics ?? []), ...requiredDiagnostics(recipe, values, entity)];
        // Здесь ловим только то, что до генератора не доживает: рецепт выбрасывает
        // строки без предмета (cleanLoot) раньше, чем генератор их увидит, и
        // «строка 3: предмет не выбран» просто терялось по дороге.
        //
        // Остальные придирки к таблице — сумма шансов в группе, «от» больше «до»,
        // шанс вне диапазона — видны и в промежуточном описании, и о них говорит
        // сам генератор. Повторять их здесь значило бы показать человеку одно и
        // то же дважды.
        const lootNotes = [];
        for (const field of recipe.fields ?? []) {
            if (field.type !== "lootList") continue;
            for (const problem of checkLoot(values[field.name])) {
                if (problem.kind !== "empty") continue;
                lootNotes.push(`${field.label}: ${problem.text}`);
            }
        }
        return withNotes(ir, [...requiredNotes(recipe, values), ...lootNotes]);
    };
}

export const KIND_RECIPES = {
    spell: { recipes: SPELL_RECIPES, common: SPELL_COMMON_FIELDS, build: checkedBuild(SPELL_RECIPES, buildSpellIR) },
    item: { recipes: ITEM_RECIPES, common: ITEM_COMMON_FIELDS, build: checkedBuild(ITEM_RECIPES, buildItemIR) },
    creature: { recipes: CREATURE_RECIPES, common: CREATURE_COMMON_FIELDS, build: checkedBuild(CREATURE_RECIPES, buildCreatureIR) },
    gameobject: { recipes: GAMEOBJECT_RECIPES, common: GAMEOBJECT_COMMON_FIELDS, build: checkedBuild(GAMEOBJECT_RECIPES, buildGameObjectIR) },
    quest: { recipes: QUEST_RECIPES, common: QUEST_COMMON_FIELDS, build: checkedBuild(QUEST_RECIPES, buildQuestIR) },
    profession: { recipes: PROFESSION_RECIPES, common: PROFESSION_COMMON_FIELDS, build: checkedBuild(PROFESSION_RECIPES, buildProfessionIR) },
    achievement: { recipes: ACHIEVEMENT_RECIPES, common: ACHIEVEMENT_COMMON_FIELDS, build: checkedBuild(ACHIEVEMENT_RECIPES, buildAchievementIR) },
    classkit: { recipes: CLASSKIT_RECIPES, common: CLASSKIT_COMMON_FIELDS, build: checkedBuild(CLASSKIT_RECIPES, buildClasskitIR) },
    world: { recipes: WORLD_RECIPES, common: WORLD_COMMON_FIELDS, build: checkedBuild(WORLD_RECIPES, buildWorldIR) },
};

export function recipesFor(kind) {
    return KIND_RECIPES[kind];
}

export { recipeDefaults, requiredDiagnostics } from "./common.mjs";
