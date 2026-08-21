// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: лечение
export const SPELL_SNAP_HEAL = std.Spells.create(MODULE, "snap-heal", 2050);

// Описание собрано автоматически из рецепта; $s1 и $d клиент заменит числами.
SPELL_SNAP_HEAL
    .Name.ruRU.set("Снимок")
    .Name.enGB.set("Snapshot")
    .Description.ruRU.set("Восстанавливает союзнику $s1 ед. здоровья.")
    .AuraDescription.ruRU.set("Восстанавливает союзнику $s1 ед. здоровья.")
    .Description.enGB.set("Heals the target for $s1.")
    .AuraDescription.enGB.set("Heals the target for $s1.");

SPELL_SNAP_HEAL.SchoolMask.set(["HOLY"]);
SPELL_SNAP_HEAL.CastTime.setSimple(1500);
SPELL_SNAP_HEAL.Power.Type.MANA.set();
SPELL_SNAP_HEAL.Power.CostBase.set(80);
SPELL_SNAP_HEAL.Range.setSimple(0, 40);

// Эффекты собираются заново, чтобы от заклинания-основы ничего лишнего не осталось.
SPELL_SNAP_HEAL.Effects.clearAll();

// Эффект 1 — Восстановление здоровья
// Разовое восстановление здоровья цели.
SPELL_SNAP_HEAL.Effects.addMod((effect) => {
    effect.Type.HEAL.set()
        .ImplicitTargetA.UNIT_TARGET_ALLY.set()
        .HealBase.set(200);
});
