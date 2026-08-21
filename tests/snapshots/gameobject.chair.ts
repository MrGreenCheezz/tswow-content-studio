// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: стул
export const GO_SNAP_CHAIR = std.GameObjectTemplates.Chairs.create(MODULE, "snap-chair");

GO_SNAP_CHAIR.Name.ruRU.set("Снимок");
GO_SNAP_CHAIR.Name.enGB.set("Snapshot");

// Стул: сколько мест и на какой высоте сидит персонаж
GO_SNAP_CHAIR.Slots.set(1);
GO_SNAP_CHAIR.Height.set(1);
