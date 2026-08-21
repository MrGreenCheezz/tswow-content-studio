// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: неуязвимость
export const SPELL_SNAP_IMMUNITY = std.Spells.create(MODULE, "snap-immunity", 642);

// Описание собрано автоматически из рецепта; $s1 и $d клиент заменит числами.
SPELL_SNAP_IMMUNITY
    .Name.ruRU.set("Снимок")
    .Name.enGB.set("Snapshot")
    .Description.ruRU.set("Даёт полную защиту от светлой магии на $d.")
    .AuraDescription.ruRU.set("Даёт полную защиту от светлой магии на $d.")
    .Description.enGB.set("Grants complete immunity to holy damage for $d.")
    .AuraDescription.enGB.set("Grants complete immunity to holy damage for $d.");

SPELL_SNAP_IMMUNITY.SchoolMask.set(["HOLY"]);
SPELL_SNAP_IMMUNITY.CastTime.setSimple(0);
SPELL_SNAP_IMMUNITY.Cooldown.Time.set(300000);
SPELL_SNAP_IMMUNITY.Power.Type.MANA.set();
SPELL_SNAP_IMMUNITY.Power.CostBase.set(30);
SPELL_SNAP_IMMUNITY.Duration.setSimple(8000);

// Эффекты собираются заново, чтобы от заклинания-основы ничего лишнего не осталось.
SPELL_SNAP_IMMUNITY.Effects.clearAll();

// Эффект 1 — Защита от урона
// Полная невосприимчивость к выбранной школе магии.
SPELL_SNAP_IMMUNITY.Effects.addMod((effect) => {
    effect.Type.APPLY_AURA.set()
        .Aura.SCHOOL_IMMUNITY.set()
        .ImplicitTargetA.UNIT_CASTER.set()
        .Schools.set(["HOLY"]);
});
