// ── Снимок ────────────────────────────────────────────────────────────────────
// Экспертный режим: свойства заданы вручную
export const ITEM_SNAP_CUSTOM = std.Items.create(MODULE, "snap-custom");

ITEM_SNAP_CUSTOM.Name.ruRU.set("Снимок");
ITEM_SNAP_CUSTOM.Name.enGB.set("Snapshot");

ITEM_SNAP_CUSTOM.Class.MISC.set();
ITEM_SNAP_CUSTOM.InventoryType.NON_EQUIPPABLE.set();
ITEM_SNAP_CUSTOM.Quality.GREEN.set();
ITEM_SNAP_CUSTOM.ItemLevel.set(1);
ITEM_SNAP_CUSTOM.RequiredLevel.set(0);
ITEM_SNAP_CUSTOM.Bonding.NO_BOUNDS.set();
ITEM_SNAP_CUSTOM.MaxStack.set(1);

// Собственная запись отображения — только ради иконки.
ITEM_SNAP_CUSTOM.DisplayInfo.setSimpleIcon(MODULE, "snap-custom-display", "INV_Misc_QuestionMark");
