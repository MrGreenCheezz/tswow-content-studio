// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: Кузнечное дело
// Не заполнено обязательное поле «Что создаётся» — без него запись создастся, но работать не будет.
// Рецепт добавляется к существующей профессии №164.
export const RECIPE_SNAP_CRAFT = std.Professions.load(164).Recipes.addGet(MODULE, "snap-craft");

RECIPE_SNAP_CRAFT.OutputCount.set(1);
// Цвета сложности: до 50 — оранжевый, с 50 — жёлтый, с 90 — серый.
RECIPE_SNAP_CRAFT.Ranks.set(50, 90);
RECIPE_SNAP_CRAFT.CastTime.setSimple(3000);
// Рецепт выучивается автоматически при достижении ступени.
RECIPE_SNAP_CRAFT.LearnOnRank("Apprentice");

// Название и описание самого заклинания создания
RECIPE_SNAP_CRAFT.AsSpell().Name.ruRU.set("Снимок");
RECIPE_SNAP_CRAFT.AsSpell().Name.enGB.set("Snapshot");
