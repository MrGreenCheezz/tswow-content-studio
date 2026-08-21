// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: ловушка
export const GO_SNAP_TRAP = std.GameObjectTemplates.Traps.create(MODULE, "snap-trap");

GO_SNAP_TRAP.Name.ruRU.set("Снимок");
GO_SNAP_TRAP.Name.enGB.set("Snapshot");

// Ловушка: срабатывает сама, когда игрок оказывается рядом
GO_SNAP_TRAP.Diameter.set(5);
GO_SNAP_TRAP.Cooldown.set(5);
GO_SNAP_TRAP.Level.set(1);
