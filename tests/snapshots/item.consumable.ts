// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: расходник
// Не заполнено обязательное поле «Что делает при использовании» — без него запись создастся, но работать не будет.
export const ITEM_SNAP_CONSUMABLE = std.Items.create(MODULE, "snap-consumable");

ITEM_SNAP_CONSUMABLE.Name.ruRU.set("Снимок");
ITEM_SNAP_CONSUMABLE.Name.enGB.set("Snapshot");

ITEM_SNAP_CONSUMABLE.Class.POTION.set();
ITEM_SNAP_CONSUMABLE.InventoryType.NON_EQUIPPABLE.set();
ITEM_SNAP_CONSUMABLE.Material.CONSUMABLES.set();
ITEM_SNAP_CONSUMABLE.Quality.WHITE.set();
ITEM_SNAP_CONSUMABLE.RequiredLevel.set(1);
ITEM_SNAP_CONSUMABLE.Bonding.NO_BOUNDS.set();
ITEM_SNAP_CONSUMABLE.MaxStack.set(20);
ITEM_SNAP_CONSUMABLE.Price.setAsCopper(100, 500);

// Собственная запись отображения — только ради иконки.
ITEM_SNAP_CONSUMABLE.DisplayInfo.setSimpleIcon(MODULE, "snap-consumable-display", "INV_Potion_51");
