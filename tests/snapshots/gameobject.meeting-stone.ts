// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: камень встреч
export const GO_SNAP_MEETING_STONE = std.GameObjectTemplates.MeetingStones.create(MODULE, "snap-meeting-stone");

GO_SNAP_MEETING_STONE.Name.ruRU.set("Снимок");
GO_SNAP_MEETING_STONE.Name.enGB.set("Snapshot");

// Камень встреч: для каких уровней работает
GO_SNAP_MEETING_STONE.MinLevel.set(1);
GO_SNAP_MEETING_STONE.MaxLevel.set(80);
