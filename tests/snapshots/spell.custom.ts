// ── Снимок ────────────────────────────────────────────────────────────────────
// Экспертный режим: эффекты заданы вручную
export const SPELL_SNAP_CUSTOM = std.Spells.create(MODULE, "snap-custom");

SPELL_SNAP_CUSTOM
    .Name.ruRU.set("Снимок")
    .Name.enGB.set("Snapshot");

SPELL_SNAP_CUSTOM.SchoolMask.set(["PHYSICAL"]);
SPELL_SNAP_CUSTOM.CastTime.setSimple(0);
SPELL_SNAP_CUSTOM.Cooldown.GlobalTime.set(1500);
SPELL_SNAP_CUSTOM.Range.setSimple(0, 30);

// Эффекты собираются заново, чтобы от заклинания-основы ничего лишнего не осталось.
SPELL_SNAP_CUSTOM.Effects.clearAll();
