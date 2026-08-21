// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: замедление
export const SPELL_SNAP_SLOW = std.Spells.create(MODULE, "snap-slow", 1715);

// Описание собрано автоматически из рецепта; $s1 и $d клиент заменит числами.
SPELL_SNAP_SLOW
    .Name.ruRU.set("Снимок")
    .Name.enGB.set("Snapshot")
    .Description.ruRU.set("Снижает скорость передвижения цели на 50% на $d.")
    .AuraDescription.ruRU.set("Снижает скорость передвижения цели на 50% на $d.")
    .Description.enGB.set("Reduces movement speed by 50% for $d.")
    .AuraDescription.enGB.set("Reduces movement speed by 50% for $d.");

SPELL_SNAP_SLOW.SchoolMask.set(["FROST"]);
SPELL_SNAP_SLOW.CastTime.setSimple(0);
SPELL_SNAP_SLOW.Power.Type.MANA.set();
SPELL_SNAP_SLOW.Power.CostBase.set(40);
SPELL_SNAP_SLOW.Range.setSimple(0, 30);
SPELL_SNAP_SLOW.Duration.setSimple(8000);

// Флаги поведения заклинания
SPELL_SNAP_SLOW.Attributes.IS_NEGATIVE.set(true);

// Эффекты собираются заново, чтобы от заклинания-основы ничего лишнего не осталось.
SPELL_SNAP_SLOW.Effects.clearAll();

// Эффект 1 — Снижение скорости передвижения
// Замедляет передвижение цели.
SPELL_SNAP_SLOW.Effects.addMod((effect) => {
    effect.Type.APPLY_AURA.set()
        .Aura.MOD_DECREASE_SPEED.set()
        .ImplicitTargetA.UNIT_TARGET_ENEMY.set()
        .PercentBase.set(-50);
    effect.Mechanic.SNARED.set();
});
