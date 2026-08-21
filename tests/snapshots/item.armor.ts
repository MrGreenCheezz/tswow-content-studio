// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: броня (кольчуга, грудь)
export const ITEM_SNAP_ARMOR = std.Items.create(MODULE, "snap-armor");

ITEM_SNAP_ARMOR.Name.ruRU.set("Снимок");
ITEM_SNAP_ARMOR.Name.enGB.set("Snapshot");

ITEM_SNAP_ARMOR.Class.MAIL_EQUIP.set();
ITEM_SNAP_ARMOR.InventoryType.CHEST.set();
ITEM_SNAP_ARMOR.Material.CHAIN.set();
ITEM_SNAP_ARMOR.Quality.GREEN.set();
ITEM_SNAP_ARMOR.ItemLevel.set(20);
ITEM_SNAP_ARMOR.RequiredLevel.set(15);
ITEM_SNAP_ARMOR.Bonding.BINDS_ON_EQUIP.set();
ITEM_SNAP_ARMOR.Durability.set(60);
ITEM_SNAP_ARMOR.Armor.set(120);

// Собственная запись отображения — только ради иконки.
ITEM_SNAP_ARMOR.DisplayInfo.setSimpleIcon(MODULE, "snap-armor-display", "INV_Chest_Chain_05");
