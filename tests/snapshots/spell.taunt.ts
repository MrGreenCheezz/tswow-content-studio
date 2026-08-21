// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: провокация
export const SPELL_SNAP_TAUNT = std.Spells.create(MODULE, "snap-taunt", 355);

// Описание собрано автоматически из рецепта; $s1 и $d клиент заменит числами.
SPELL_SNAP_TAUNT
    .Name.ruRU.set("Снимок")
    .Name.enGB.set("Snapshot")
    .Description.ruRU.set("Провоцирует цель атаковать вас.")
    .AuraDescription.ruRU.set("Провоцирует цель атаковать вас.")
    .Description.enGB.set("Taunts the target to attack you.")
    .AuraDescription.enGB.set("Taunts the target to attack you.");

SPELL_SNAP_TAUNT.SchoolMask.set(["PHYSICAL"]);
SPELL_SNAP_TAUNT.CastTime.setSimple(0);
SPELL_SNAP_TAUNT.Cooldown.Time.set(8000);
SPELL_SNAP_TAUNT.Range.setSimple(0, 30);

// Флаги поведения заклинания
SPELL_SNAP_TAUNT.Attributes.IS_ABILITY.set(true);

// Эффекты собираются заново, чтобы от заклинания-основы ничего лишнего не осталось.
SPELL_SNAP_TAUNT.Effects.clearAll();

// Эффект 1 — Провокация
// Провокация: заставляет существо атаковать заклинателя.
SPELL_SNAP_TAUNT.Effects.addMod((effect) => {
    effect.Type.ATTACK_ME.set().ImplicitTargetA.UNIT_TARGET_ENEMY.set();
});
