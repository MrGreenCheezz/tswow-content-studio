// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: прерывание
export const SPELL_SNAP_INTERRUPT = std.Spells.create(MODULE, "snap-interrupt", 6552);

// Описание собрано автоматически из рецепта; $s1 и $d клиент заменит числами.
SPELL_SNAP_INTERRUPT
    .Name.ruRU.set("Снимок")
    .Name.enGB.set("Snapshot")
    .Description.ruRU.set("Прерывает произносимое целью заклинание и не даёт применять заклинания той же школы в течение $d.")
    .AuraDescription.ruRU.set("Прерывает произносимое целью заклинание и не даёт применять заклинания той же школы в течение $d.")
    .Description.enGB.set("Interrupts spellcasting and prevents any spell from that school from being cast for $d.")
    .AuraDescription.enGB.set("Interrupts spellcasting and prevents any spell from that school from being cast for $d.");

SPELL_SNAP_INTERRUPT.SchoolMask.set(["PHYSICAL"]);
SPELL_SNAP_INTERRUPT.CastTime.setSimple(0);
SPELL_SNAP_INTERRUPT.Cooldown.Time.set(10000);
SPELL_SNAP_INTERRUPT.Range.setSimple(0, 5);
SPELL_SNAP_INTERRUPT.Duration.setSimple(4000);

// Флаги поведения заклинания
SPELL_SNAP_INTERRUPT.Attributes.IS_ABILITY.set(true);

// Эффекты собираются заново, чтобы от заклинания-основы ничего лишнего не осталось.
SPELL_SNAP_INTERRUPT.Effects.clearAll();

// Эффект 1 — Прерывание применяемого заклинания
// Прерывает применяемое целью заклинание и на время закрывает её школу магии.
SPELL_SNAP_INTERRUPT.Effects.addMod((effect) => {
    effect.Type.INTERRUPT_CAST.set().ImplicitTargetA.UNIT_TARGET_ENEMY.set();
});
