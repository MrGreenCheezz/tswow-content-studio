// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: восстановление ресурса
export const SPELL_SNAP_RESTORE_POWER = std.Spells.create(MODULE, "snap-restore-power", 2687);

// Описание собрано автоматически из рецепта; $s1 и $d клиент заменит числами.
SPELL_SNAP_RESTORE_POWER
    .Name.ruRU.set("Снимок")
    .Name.enGB.set("Snapshot")
    .Description.ruRU.set("Мгновенно восстанавливает $s1 ед. маны.")
    .AuraDescription.ruRU.set("Мгновенно восстанавливает $s1 ед. маны.")
    .Description.enGB.set("Instantly restores $s1 mana.")
    .AuraDescription.enGB.set("Instantly restores $s1 mana.");

SPELL_SNAP_RESTORE_POWER.SchoolMask.set(["PHYSICAL"]);
SPELL_SNAP_RESTORE_POWER.CastTime.setSimple(0);
SPELL_SNAP_RESTORE_POWER.Cooldown.Time.set(120000);
SPELL_SNAP_RESTORE_POWER.Range.setSimple(0, 30);

// Эффекты собираются заново, чтобы от заклинания-основы ничего лишнего не осталось.
SPELL_SNAP_RESTORE_POWER.Effects.clearAll();

// Эффект 1 — Восстановление ресурса
// Восстанавливает ресурс: ману, ярость, энергию или рунную силу.
SPELL_SNAP_RESTORE_POWER.Effects.addMod((effect) => {
    effect.Type.ENERGIZE.set()
        .ImplicitTargetA.UNIT_CASTER.set()
        .PowerBase.set(300)
        .PowerType.MANA.set();
});
