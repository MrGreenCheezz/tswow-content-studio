// ── Снимок ────────────────────────────────────────────────────────────────────
// Экспертный режим: тип и поля заданы вручную
export const GO_SNAP_CUSTOM = std.GameObjectTemplates.All.create(MODULE, "snap-custom");

GO_SNAP_CUSTOM.Name.ruRU.set("Снимок");
GO_SNAP_CUSTOM.Name.enGB.set("Snapshot");

// Экспертный режим: тип объекта и служебные поля как в gameobject_template
GO_SNAP_CUSTOM.Type.set(5);
