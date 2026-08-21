// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: периодическое лечение
export const SPELL_SNAP_HOT = std.Spells.create(MODULE, "snap-hot", 774);

// Описание собрано автоматически из рецепта; $s1 и $d клиент заменит числами.
SPELL_SNAP_HOT
    .Name.ruRU.set("Снимок")
    .Name.enGB.set("Snapshot")
    .Description.ruRU.set("Восстанавливает цели $s1 ед. здоровья каждые $t1 сек. в течение $d.")
    .AuraDescription.ruRU.set("Восстанавливает цели $s1 ед. здоровья каждые $t1 сек. в течение $d.")
    .Description.enGB.set("Heals the target for $s1 every $t1 sec for $d.")
    .AuraDescription.enGB.set("Heals the target for $s1 every $t1 sec for $d.");

SPELL_SNAP_HOT.SchoolMask.set(["NATURE"]);
SPELL_SNAP_HOT.CastTime.setSimple(0);
SPELL_SNAP_HOT.Power.Type.MANA.set();
SPELL_SNAP_HOT.Power.CostBase.set(70);
SPELL_SNAP_HOT.Range.setSimple(0, 40);
SPELL_SNAP_HOT.Duration.setSimple(12000);

// Эффекты собираются заново, чтобы от заклинания-основы ничего лишнего не осталось.
SPELL_SNAP_HOT.Effects.clearAll();

// Эффект 1 — Периодическое восстановление здоровья
// Лечит через равные промежутки времени.
SPELL_SNAP_HOT.Effects.addMod((effect) => {
    effect.Type.APPLY_AURA.set()
        .Aura.PERIODIC_HEAL.set()
        .ImplicitTargetA.UNIT_TARGET_ALLY.set()
        .HealBase.set(60)
        .HealPeriod.set(3000);
});
