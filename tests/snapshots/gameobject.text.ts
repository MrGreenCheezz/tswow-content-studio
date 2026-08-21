// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: табличка с текстом
export const GO_SNAP_TEXT = std.GameObjectTemplates.Text.create(MODULE, "snap-text");

GO_SNAP_TEXT.Name.ruRU.set("Снимок");
GO_SNAP_TEXT.Name.enGB.set("Snapshot");

// Табличка: страница текста из page_text
GO_SNAP_TEXT.Page.set(0);
