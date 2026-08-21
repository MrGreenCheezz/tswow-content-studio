// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: рывок к цели
export const SPELL_SNAP_CHARGE = std.Spells.create(MODULE, "snap-charge", 100);

// Описание собрано автоматически из рецепта; $s1 и $d клиент заменит числами.
SPELL_SNAP_CHARGE
    .Name.ruRU.set("Снимок")
    .Name.enGB.set("Snapshot")
    .Description.ruRU.set("Совершает рывок к цели и оглушает её на $d.")
    .AuraDescription.ruRU.set("Совершает рывок к цели и оглушает её на $d.")
    .Description.enGB.set("Charges the target, stunning it for $d.")
    .AuraDescription.enGB.set("Charges the target, stunning it for $d.");

SPELL_SNAP_CHARGE.SchoolMask.set(["PHYSICAL"]);
SPELL_SNAP_CHARGE.CastTime.setSimple(0);
SPELL_SNAP_CHARGE.Cooldown.Time.set(15000);
SPELL_SNAP_CHARGE.Range.setSimple(8, 25);
SPELL_SNAP_CHARGE.Duration.setSimple(1000);

// Флаги поведения заклинания
SPELL_SNAP_CHARGE.Attributes.IS_ABILITY.set(true);

// Эффекты собираются заново, чтобы от заклинания-основы ничего лишнего не осталось.
SPELL_SNAP_CHARGE.Effects.clearAll();

// Эффект 1 — Сближение с целью
// Рывок к цели с последующей атакой.
SPELL_SNAP_CHARGE.Effects.addMod((effect) => {
    effect.Type.CHARGE.set().ImplicitTargetA.UNIT_TARGET_ENEMY.set();
});

// Эффект 2 — Короткое оглушение
// Оглушает цель: она не может действовать.
SPELL_SNAP_CHARGE.Effects.addMod((effect) => {
    effect.Type.APPLY_AURA.set()
        .Aura.MOD_STUN.set()
        .ImplicitTargetA.UNIT_TARGET_ENEMY.set();
    effect.Mechanic.STUNNED.set();
});
