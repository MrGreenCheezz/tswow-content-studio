// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: ритуал призыва
export const GO_SNAP_RITUAL = std.GameObjectTemplates.Rituals.create(MODULE, "snap-ritual");

GO_SNAP_RITUAL.Name.ruRU.set("Снимок");
GO_SNAP_RITUAL.Name.enGB.set("Snapshot");

// Ритуал: сколько игроков должно щёлкнуть и что сработает
GO_SNAP_RITUAL.RequiredParticipants.set(3);
