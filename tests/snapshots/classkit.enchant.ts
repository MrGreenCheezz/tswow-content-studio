// ── Снимок ────────────────────────────────────────────────────────────────────
// Чары
export const ENCHANT_SNAP_ENCHANT = std.Enchantments.create(MODULE, "snap-enchant");
ENCHANT_SNAP_ENCHANT.Name.ruRU.set("Снимок");
ENCHANT_SNAP_ENCHANT.Name.enGB.set("Snapshot");
ENCHANT_SNAP_ENCHANT.Effects.clearAll();
ENCHANT_SNAP_ENCHANT.Effects.addMod((effect) => {
    effect.Type.STAT.set().Stat.AGILITY.set().MinStat.set(15).MaxStat.set(15);
});
// Чтобы наложить чары в игре, создайте заклинание с эффектом «Наложить чары (постоянно)» и укажите номер этих чар (Enchant).
