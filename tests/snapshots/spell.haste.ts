// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: ускорение атак и заклинаний
export const SPELL_SNAP_HASTE = std.Spells.create(MODULE, "snap-haste", 2825);

// Описание собрано автоматически из рецепта; $s1 и $d клиент заменит числами.
SPELL_SNAP_HASTE
    .Name.ruRU.set("Снимок")
    .Name.enGB.set("Snapshot")
    .Description.ruRU.set("Увеличивает скорость атаки и произнесения заклинаний на 30% на $d.")
    .AuraDescription.ruRU.set("Увеличивает скорость атаки и произнесения заклинаний на 30% на $d.")
    .Description.enGB.set("Increases attack and spell casting speed by 30% for $d.")
    .AuraDescription.enGB.set("Increases attack and spell casting speed by 30% for $d.");

SPELL_SNAP_HASTE.SchoolMask.set(["NATURE"]);
SPELL_SNAP_HASTE.CastTime.setSimple(0);
SPELL_SNAP_HASTE.Cooldown.Time.set(300000);
SPELL_SNAP_HASTE.Power.Type.MANA.set();
SPELL_SNAP_HASTE.Power.CostBase.set(100);
SPELL_SNAP_HASTE.Range.setSimple(0, 30);
SPELL_SNAP_HASTE.Duration.setSimple(40000);

// Эффекты собираются заново, чтобы от заклинания-основы ничего лишнего не осталось.
SPELL_SNAP_HASTE.Effects.clearAll();

// Эффект 1 — Ускорение физических атак
// Ускоряет все физические атаки.
SPELL_SNAP_HASTE.Effects.addMod((effect) => {
    effect.Type.APPLY_AURA.set()
        .Aura.MOD_MELEE_RANGED_HASTE.set()
        .ImplicitTargetA.UNIT_TARGET_ALLY.set()
        .PercentBase.set(30);
});

// Эффект 2 — Ускорение сотворения заклинаний
// Ускоряет сотворение заклинаний. С другими такими же эффектами не складывается.
SPELL_SNAP_HASTE.Effects.addMod((effect) => {
    effect.Type.APPLY_AURA.set()
        .Aura.MOD_CASTING_SPEED_NOT_STACK.set()
        .ImplicitTargetA.UNIT_TARGET_ALLY.set()
        .PercentBase.set(30);
});
