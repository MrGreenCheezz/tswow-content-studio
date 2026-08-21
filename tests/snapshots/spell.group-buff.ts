// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: групповой бафф
export const SPELL_SNAP_GROUP_BUFF = std.Spells.create(MODULE, "snap-group-buff", 1126);

// Описание собрано автоматически из рецепта; $s1 и $d клиент заменит числами.
SPELL_SNAP_GROUP_BUFF
    .Name.ruRU.set("Снимок")
    .Name.enGB.set("Snapshot")
    .Description.ruRU.set("Даёт всей группе в радиусе 40 м усиление на $d.")
    .AuraDescription.ruRU.set("Даёт всей группе в радиусе 40 м усиление на $d.")
    .Description.enGB.set("Grants a beneficial effect to all party members within 40 yards for $d.")
    .AuraDescription.enGB.set("Grants a beneficial effect to all party members within 40 yards for $d.");

SPELL_SNAP_GROUP_BUFF.SchoolMask.set(["HOLY"]);
SPELL_SNAP_GROUP_BUFF.CastTime.setSimple(0);
SPELL_SNAP_GROUP_BUFF.Power.Type.MANA.set();
SPELL_SNAP_GROUP_BUFF.Power.CostBase.set(100);
SPELL_SNAP_GROUP_BUFF.Duration.setSimple(1800000);

// Эффекты собираются заново, чтобы от заклинания-основы ничего лишнего не осталось.
SPELL_SNAP_GROUP_BUFF.Effects.clearAll();

// Эффект 1 — Эффект для всей группы рядом
// Меняет все характеристики в процентах.
SPELL_SNAP_GROUP_BUFF.Effects.addMod((effect) => {
    effect.Type.APPLY_AREA_AURA_PARTY.set()
        .Aura.MOD_TOTAL_STAT_PERCENTAGE.set()
        .ImplicitTargetA.UNIT_CASTER_AREA_PARTY.set()
        .PercentBase.set(5)
        .Stat.ALL.set();
    effect.Radius.setSimple(40);
});
