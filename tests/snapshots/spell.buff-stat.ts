// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: бафф характеристики
export const SPELL_SNAP_BUFF_STAT = std.Spells.create(MODULE, "snap-buff-stat", 1243);

// Описание собрано автоматически из рецепта; $s1 и $d клиент заменит числами.
SPELL_SNAP_BUFF_STAT
    .Name.ruRU.set("Снимок")
    .Name.enGB.set("Snapshot")
    .Description.ruRU.set("Увеличивает силу на $s1 на $d.")
    .AuraDescription.ruRU.set("Увеличивает силу на $s1 на $d.")
    .Description.enGB.set("Increases Strength by $s1 for $d.")
    .AuraDescription.enGB.set("Increases Strength by $s1 for $d.");

SPELL_SNAP_BUFF_STAT.SchoolMask.set(["HOLY"]);
SPELL_SNAP_BUFF_STAT.CastTime.setSimple(0);
SPELL_SNAP_BUFF_STAT.Power.Type.MANA.set();
SPELL_SNAP_BUFF_STAT.Power.CostBase.set(60);
SPELL_SNAP_BUFF_STAT.Range.setSimple(0, 30);
SPELL_SNAP_BUFF_STAT.Duration.setSimple(1800000);

// Эффекты собираются заново, чтобы от заклинания-основы ничего лишнего не осталось.
SPELL_SNAP_BUFF_STAT.Effects.clearAll();

// Эффект 1 — Повышение характеристики: Сила
// Меняет характеристику на фиксированное число очков.
SPELL_SNAP_BUFF_STAT.Effects.addMod((effect) => {
    effect.Type.APPLY_AURA.set()
        .Aura.MOD_STAT.set()
        .ImplicitTargetA.UNIT_TARGET_ALLY.set()
        .PointsBase.set(20)
        .Stat.STRENGTH.set();
});
