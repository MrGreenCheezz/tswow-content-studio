// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: отбрасывание
export const SPELL_SNAP_KNOCKBACK = std.Spells.create(MODULE, "snap-knockback", 6360);

// Описание собрано автоматически из рецепта; $s1 и $d клиент заменит числами.
SPELL_SNAP_KNOCKBACK
    .Name.ruRU.set("Снимок")
    .Name.enGB.set("Snapshot")
    .Description.ruRU.set("Отбрасывает врагов в радиусе 8 м.")
    .AuraDescription.ruRU.set("Отбрасывает врагов в радиусе 8 м.")
    .Description.enGB.set("Knocks back all enemies within 8 yards.")
    .AuraDescription.enGB.set("Knocks back all enemies within 8 yards.");

SPELL_SNAP_KNOCKBACK.SchoolMask.set(["PHYSICAL"]);
SPELL_SNAP_KNOCKBACK.CastTime.setSimple(0);
SPELL_SNAP_KNOCKBACK.Cooldown.Time.set(30000);
SPELL_SNAP_KNOCKBACK.Power.Type.MANA.set();
SPELL_SNAP_KNOCKBACK.Power.CostBase.set(40);

// Эффекты собираются заново, чтобы от заклинания-основы ничего лишнего не осталось.
SPELL_SNAP_KNOCKBACK.Effects.clearAll();

// Эффект 1 — Отбрасывание врагов вокруг
// Отбрасывает цель от заклинателя.
SPELL_SNAP_KNOCKBACK.Effects.addMod((effect) => {
    effect.Type.KNOCK_BACK.set()
        .ImplicitTargetA.UNIT_SRC_AREA_ENEMY.set()
        .KnockbackAmount.set(200)
        .HeightBase.set(15);
    effect.Radius.setSimple(8);
});
