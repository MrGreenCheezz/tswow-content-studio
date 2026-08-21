// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: сундук с добычей
export const GO_SNAP_CHEST = std.GameObjectTemplates.Chests.create(MODULE, "snap-chest");

GO_SNAP_CHEST.Name.ruRU.set("Снимок");
GO_SNAP_CHEST.Name.enGB.set("Snapshot");

// Настройки сундука
GO_SNAP_CHEST.Level.set(1);
GO_SNAP_CHEST.RestockTime.set(300);
GO_SNAP_CHEST.IsConsumable.set(0);
