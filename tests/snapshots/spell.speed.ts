// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: ускорение бега
export const SPELL_SNAP_SPEED = std.Spells.create(MODULE, "snap-speed", 2983);

// Описание собрано автоматически из рецепта; $s1 и $d клиент заменит числами.
SPELL_SNAP_SPEED
    .Name.ruRU.set("Снимок")
    .Name.enGB.set("Snapshot")
    .Description.ruRU.set("Увеличивает скорость передвижения на 40% на $d.")
    .AuraDescription.ruRU.set("Увеличивает скорость передвижения на 40% на $d.")
    .Description.enGB.set("Increases movement speed by 40% for $d.")
    .AuraDescription.enGB.set("Increases movement speed by 40% for $d.");

SPELL_SNAP_SPEED.SchoolMask.set(["PHYSICAL"]);
SPELL_SNAP_SPEED.CastTime.setSimple(0);
SPELL_SNAP_SPEED.Cooldown.Time.set(180000);
SPELL_SNAP_SPEED.Duration.setSimple(15000);

// Эффекты собираются заново, чтобы от заклинания-основы ничего лишнего не осталось.
SPELL_SNAP_SPEED.Effects.clearAll();

// Эффект 1 — Повышение скорости передвижения
// Меняет скорость передвижения, действует и в бою.
SPELL_SNAP_SPEED.Effects.addMod((effect) => {
    effect.Type.APPLY_AURA.set()
        .Aura.MOD_SPEED_ALWAYS.set()
        .ImplicitTargetA.UNIT_CASTER.set()
        .PercentBase.set(40);
});
