// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: станок для профессии
export const GO_SNAP_SPELL_FOCUS = std.GameObjectTemplates.SpellFocus.create(MODULE, "snap-spell-focus");

GO_SNAP_SPELL_FOCUS.Name.ruRU.set("Снимок");
GO_SNAP_SPELL_FOCUS.Name.enGB.set("Snapshot");

// Станок для рецептов: рядом с ним профессия видит свои рецепты
GO_SNAP_SPELL_FOCUS.Focus.set(0);
GO_SNAP_SPELL_FOCUS.Distance.set(5);
