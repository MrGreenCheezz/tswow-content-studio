// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: читаемый предмет
export const ITEM_SNAP_BOOK = std.Items.create(MODULE, "snap-book");

ITEM_SNAP_BOOK.Name.ruRU.set("Снимок");
ITEM_SNAP_BOOK.Name.enGB.set("Snapshot");

ITEM_SNAP_BOOK.Class.MISC.set();
ITEM_SNAP_BOOK.InventoryType.NON_EQUIPPABLE.set();
ITEM_SNAP_BOOK.Quality.WHITE.set();
ITEM_SNAP_BOOK.Bonding.NO_BOUNDS.set();
ITEM_SNAP_BOOK.MaxStack.set(1);
ITEM_SNAP_BOOK.Price.setAsCopper(10, 0);

// Собственная запись отображения — только ради иконки.
ITEM_SNAP_BOOK.DisplayInfo.setSimpleIcon(MODULE, "snap-book-display", "INV_Misc_Book_09");
