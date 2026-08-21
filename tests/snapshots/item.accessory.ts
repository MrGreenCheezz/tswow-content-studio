// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: кольцо
export const ITEM_SNAP_ACCESSORY = std.Items.create(MODULE, "snap-accessory");

ITEM_SNAP_ACCESSORY.Name.ruRU.set("Снимок");
ITEM_SNAP_ACCESSORY.Name.enGB.set("Snapshot");

ITEM_SNAP_ACCESSORY.Class.MISC.set();
ITEM_SNAP_ACCESSORY.InventoryType.FINGER.set();
ITEM_SNAP_ACCESSORY.Quality.GREEN.set();
ITEM_SNAP_ACCESSORY.ItemLevel.set(20);
ITEM_SNAP_ACCESSORY.RequiredLevel.set(15);
ITEM_SNAP_ACCESSORY.Bonding.BINDS_ON_EQUIP.set();

// Собственная запись отображения — только ради иконки.
ITEM_SNAP_ACCESSORY.DisplayInfo.setSimpleIcon(MODULE, "snap-accessory-display", "INV_Jewelry_Ring_03");
