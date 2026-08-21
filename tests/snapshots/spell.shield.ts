// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: щит поглощения
export const SPELL_SNAP_SHIELD = std.Spells.create(MODULE, "snap-shield", 17);

// Описание собрано автоматически из рецепта; $s1 и $d клиент заменит числами.
SPELL_SNAP_SHIELD
    .Name.ruRU.set("Снимок")
    .Name.enGB.set("Snapshot")
    .Description.ruRU.set("Поглощает $s1 ед. любого урона в течение $d.")
    .AuraDescription.ruRU.set("Поглощает $s1 ед. любого урона в течение $d.")
    .Description.enGB.set("Absorbs $s1 damage for $d.")
    .AuraDescription.enGB.set("Absorbs $s1 damage for $d.");

SPELL_SNAP_SHIELD.SchoolMask.set(["HOLY"]);
SPELL_SNAP_SHIELD.CastTime.setSimple(0);
SPELL_SNAP_SHIELD.Power.Type.MANA.set();
SPELL_SNAP_SHIELD.Power.CostBase.set(100);
SPELL_SNAP_SHIELD.Range.setSimple(0, 40);
SPELL_SNAP_SHIELD.Duration.setSimple(30000);

// Эффекты собираются заново, чтобы от заклинания-основы ничего лишнего не осталось.
SPELL_SNAP_SHIELD.Effects.clearAll();

// Эффект 1 — Поглощение входящего урона
// Щит: поглощает входящий урон выбранных школ, пока не израсходуется.
SPELL_SNAP_SHIELD.Effects.addMod((effect) => {
    effect.Type.APPLY_AURA.set()
        .Aura.SCHOOL_ABSORB.set()
        .ImplicitTargetA.UNIT_TARGET_ALLY.set()
        .DamageBase.set(300)
        .School.set(["PHYSICAL", "HOLY", "FIRE", "NATURE", "FROST", "SHADOW", "ARCANE"]);
});
