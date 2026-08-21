// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: рассеивание
export const SPELL_SNAP_DISPEL = std.Spells.create(MODULE, "snap-dispel", 527);

// Описание собрано автоматически из рецепта; $s1 и $d клиент заменит числами.
SPELL_SNAP_DISPEL
    .Name.ruRU.set("Снимок")
    .Name.enGB.set("Snapshot")
    .Description.ruRU.set("Снимает с союзника 1 эффект.")
    .AuraDescription.ruRU.set("Снимает с союзника 1 эффект.")
    .Description.enGB.set("Removes 1 effect from an ally.")
    .AuraDescription.enGB.set("Removes 1 effect from an ally.");

SPELL_SNAP_DISPEL.SchoolMask.set(["HOLY"]);
SPELL_SNAP_DISPEL.CastTime.setSimple(0);
SPELL_SNAP_DISPEL.Cooldown.Time.set(8000);
SPELL_SNAP_DISPEL.Power.Type.MANA.set();
SPELL_SNAP_DISPEL.Power.CostBase.set(60);
SPELL_SNAP_DISPEL.Range.setSimple(0, 30);

// Эффекты собираются заново, чтобы от заклинания-основы ничего лишнего не осталось.
SPELL_SNAP_DISPEL.Effects.clearAll();

// Эффект 1 — Снятие эффектов
// Снимает с цели положительные или отрицательные эффекты выбранного типа.
SPELL_SNAP_DISPEL.Effects.addMod((effect) => {
    effect.Type.DISPEL.set()
        .ImplicitTargetA.UNIT_TARGET_ALLY.set()
        .PointsBase.set(1)
        .DispelType.DISPEL_MAGIC.set();
});
