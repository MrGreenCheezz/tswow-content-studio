// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: обычный предмет
export const ITEM_SNAP_MISC = std.Items.create(MODULE, "snap-misc");

ITEM_SNAP_MISC.Name.ruRU.set("Снимок");
ITEM_SNAP_MISC.Name.enGB.set("Snapshot");

ITEM_SNAP_MISC.Class.MISC.set();
ITEM_SNAP_MISC.InventoryType.NON_EQUIPPABLE.set();
ITEM_SNAP_MISC.Quality.WHITE.set();
ITEM_SNAP_MISC.Bonding.NO_BOUNDS.set();
ITEM_SNAP_MISC.MaxStack.set(20);
ITEM_SNAP_MISC.Price.setAsCopper(50, 200);

// Собственная запись отображения — только ради иконки.
ITEM_SNAP_MISC.DisplayInfo.setSimpleIcon(MODULE, "snap-misc-display", "INV_Misc_Gem_Variety_01");
