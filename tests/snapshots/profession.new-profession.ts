// ── Снимок ────────────────────────────────────────────────────────────────────
// Новая профессия
export const RECIPE_SNAP_NEW_PROFESSION = std.Professions.create(MODULE, "snap-new-profession");

RECIPE_SNAP_NEW_PROFESSION.Name.set({ ruRU: "Снимок", enGB: "Snapshot" });
RECIPE_SNAP_NEW_PROFESSION.setHasCrafting(true);
// Ступени профессии: предел навыка и подпись ступени.
RECIPE_SNAP_NEW_PROFESSION.Ranks.add(MODULE, "snap-new-profession-rank-1", 75, { ruRU: "Ученик", enGB: "Apprentice" });
RECIPE_SNAP_NEW_PROFESSION.Ranks.add(MODULE, "snap-new-profession-rank-2", 150, { ruRU: "Подмастерье", enGB: "Journeyman" });
RECIPE_SNAP_NEW_PROFESSION.Ranks.add(MODULE, "snap-new-profession-rank-3", 225, { ruRU: "Умелец", enGB: "Expert" });
RECIPE_SNAP_NEW_PROFESSION.Ranks.add(MODULE, "snap-new-profession-rank-4", 300, { ruRU: "Искусник", enGB: "Artisan" });
RECIPE_SNAP_NEW_PROFESSION.Ranks.add(MODULE, "snap-new-profession-rank-5", 375, { ruRU: "Мастер", enGB: "Master" });
RECIPE_SNAP_NEW_PROFESSION.Ranks.add(MODULE, "snap-new-profession-rank-6", 450, { ruRU: "Великий мастер", enGB: "Grand Master" });
