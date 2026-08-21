// ── Снимок ────────────────────────────────────────────────────────────────────
// Камень: RED, +10 STRENGTH
export const GEM_SNAP_GEM = std.Gems.create(MODULE, "snap-gem", "RED");
GEM_SNAP_GEM.Name.ruRU.set("Снимок");
GEM_SNAP_GEM.Name.enGB.set("Snapshot");
GEM_SNAP_GEM.DisplayInfo.setSimpleIcon(MODULE, "snap-gem-display", "INV_Misc_Gem_Ruby_02");
// Эффект чар камня: прибавка к характеристике
GEM_SNAP_GEM.Effects.clearAll();
GEM_SNAP_GEM.Effects.addMod((effect) => {
    effect.Type.STAT.set().Stat.STRENGTH.set().MinStat.set(10).MaxStat.set(10);
});
GEM_SNAP_GEM.EffectDescription.ruRU.set("+10 к силе");
