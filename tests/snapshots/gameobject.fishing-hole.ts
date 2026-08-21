// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: рыбное место
export const GO_SNAP_FISHING_HOLE = std.GameObjectTemplates.FishingHoles.create(MODULE, "snap-fishing-hole");

GO_SNAP_FISHING_HOLE.Name.ruRU.set("Снимок");
GO_SNAP_FISHING_HOLE.Name.enGB.set("Snapshot");

// Рыбное место: радиус заброса и сколько раз с него можно поймать
GO_SNAP_FISHING_HOLE.Radius.set(3);
GO_SNAP_FISHING_HOLE.MinSuccessOpens.set(3);
GO_SNAP_FISHING_HOLE.MaxSuccessOpens.set(6);
