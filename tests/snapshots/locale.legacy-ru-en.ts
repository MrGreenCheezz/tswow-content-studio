// ── Огненная стрела ───────────────────────────────────────────────────────────
// Рецепт: оружие (меч (одноручный))
export const ITEM_SNAP_WEAPON = std.Items.create(MODULE, "snap-weapon");

ITEM_SNAP_WEAPON.Name.ruRU.set("Огненная стрела");
ITEM_SNAP_WEAPON.Name.enGB.set("Fire Arrow");

ITEM_SNAP_WEAPON.Class.SWORD_1H.set();
ITEM_SNAP_WEAPON.InventoryType.WEAPON.set();
ITEM_SNAP_WEAPON.Sheath.ONE_HANDED.set();
ITEM_SNAP_WEAPON.Material.METAL.set();
ITEM_SNAP_WEAPON.Quality.GREEN.set();
ITEM_SNAP_WEAPON.ItemLevel.set(20);
ITEM_SNAP_WEAPON.RequiredLevel.set(15);
ITEM_SNAP_WEAPON.Bonding.BINDS_ON_EQUIP.set();
ITEM_SNAP_WEAPON.Durability.set(75);
ITEM_SNAP_WEAPON.Damage.addPhysical(20, 34);
ITEM_SNAP_WEAPON.Delay.setAsMilliseconds(2600);

// Собственная запись отображения — только ради иконки.
ITEM_SNAP_WEAPON.DisplayInfo.setSimpleIcon(MODULE, "snap-weapon-display", "INV_Sword_04");
