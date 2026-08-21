// ── Снимок ────────────────────────────────────────────────────────────────────
// Символ
// Не заполнено обязательное поле «Заклинание-эффект символа» — без него запись создастся, но работать не будет.
export const GLYPH_SNAP_GLYPH = std.Glyphs.create(MODULE, "snap-glyph");
GLYPH_SNAP_GLYPH.Spell.set(0);
GLYPH_SNAP_GLYPH.Icon.setPath("INV_Glyph_MajorMage");
GLYPH_SNAP_GLYPH.Flags.set([]);
// Предмет-символ, который изучает игрок (в сумке, класс — по маске)
GLYPH_SNAP_GLYPH.Items.addMod(MODULE, "snap-glyph-item", (item) => {
    item.Name.set({ ruRU: "Снимок", enGB: "Snapshot" });
    item.GetItem().ClassMask.set(["MAGE"]);
});
