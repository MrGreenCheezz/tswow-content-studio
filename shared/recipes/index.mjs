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

export const KIND_RECIPES = {
    spell: { recipes: SPELL_RECIPES, common: SPELL_COMMON_FIELDS, build: buildSpellIR },
    item: { recipes: ITEM_RECIPES, common: ITEM_COMMON_FIELDS, build: buildItemIR },
    creature: { recipes: CREATURE_RECIPES, common: CREATURE_COMMON_FIELDS, build: buildCreatureIR },
    gameobject: { recipes: GAMEOBJECT_RECIPES, common: GAMEOBJECT_COMMON_FIELDS, build: buildGameObjectIR },
    quest: { recipes: QUEST_RECIPES, common: QUEST_COMMON_FIELDS, build: buildQuestIR },
    profession: { recipes: PROFESSION_RECIPES, common: PROFESSION_COMMON_FIELDS, build: buildProfessionIR },
    achievement: { recipes: ACHIEVEMENT_RECIPES, common: ACHIEVEMENT_COMMON_FIELDS, build: buildAchievementIR },
    classkit: { recipes: CLASSKIT_RECIPES, common: CLASSKIT_COMMON_FIELDS, build: buildClasskitIR },
    world: { recipes: WORLD_RECIPES, common: WORLD_COMMON_FIELDS, build: buildWorldIR },
};

export function recipesFor(kind) {
    return KIND_RECIPES[kind];
}

export { recipeDefaults } from "./common.mjs";
