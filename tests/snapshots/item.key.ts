// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: ключ (предмет + заклинание открытия замка)
const ITEM_SNAP_KEY_KEY = std.Keys.create(MODULE, "snap-key", "GAMEOBJECT");
export const ITEM_SNAP_KEY = ITEM_SNAP_KEY_KEY.AsItem.get();

ITEM_SNAP_KEY.Name.ruRU.set("Снимок");
ITEM_SNAP_KEY.Name.enGB.set("Snapshot");

ITEM_SNAP_KEY.Quality.WHITE.set();
ITEM_SNAP_KEY.Bonding.BINDS_ON_PICKUP.set();

// Собственная запись отображения — только ради иконки.
ITEM_SNAP_KEY.DisplayInfo.setSimpleIcon(MODULE, "snap-key-display", "INV_Misc_Key_03");
