// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: кликабельный объект
export const GO_SNAP_BUTTON = std.GameObjectTemplates.Goobers.create(MODULE, "snap-button");

GO_SNAP_BUTTON.Name.ruRU.set("Снимок");
GO_SNAP_BUTTON.Name.enGB.set("Snapshot");

// Что происходит при использовании
GO_SNAP_BUTTON.Cooldown.set(5);
GO_SNAP_BUTTON.Consumable.set(0);
