// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: контроль (оглушение)
export const SPELL_SNAP_CONTROL = std.Spells.create(MODULE, "snap-control", 853);

// Описание собрано автоматически из рецепта; $s1 и $d клиент заменит числами.
SPELL_SNAP_CONTROL
    .Name.ruRU.set("Снимок")
    .Name.enGB.set("Snapshot")
    .Description.ruRU.set("Оглушает цель на $d.")
    .AuraDescription.ruRU.set("Оглушает цель на $d.")
    .Description.enGB.set("Disables the target for $d.")
    .AuraDescription.enGB.set("Disables the target for $d.");

SPELL_SNAP_CONTROL.SchoolMask.set(["PHYSICAL"]);
SPELL_SNAP_CONTROL.CastTime.setSimple(0);
SPELL_SNAP_CONTROL.Cooldown.Time.set(30000);
SPELL_SNAP_CONTROL.Power.Type.MANA.set();
SPELL_SNAP_CONTROL.Power.CostBase.set(50);
SPELL_SNAP_CONTROL.Range.setSimple(0, 20);
SPELL_SNAP_CONTROL.Duration.setSimple(5000);

// Флаги поведения заклинания
SPELL_SNAP_CONTROL.Attributes.IS_NEGATIVE.set(true);

// Эффекты собираются заново, чтобы от заклинания-основы ничего лишнего не осталось.
SPELL_SNAP_CONTROL.Effects.clearAll();

// Эффект 1 — Оглушение
// Оглушает цель: она не может действовать.
SPELL_SNAP_CONTROL.Effects.addMod((effect) => {
    effect.Type.APPLY_AURA.set()
        .Aura.MOD_STUN.set()
        .ImplicitTargetA.UNIT_TARGET_ENEMY.set();
    effect.Mechanic.STUNNED.set();
});
