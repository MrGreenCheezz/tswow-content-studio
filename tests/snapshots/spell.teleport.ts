// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: телепорт
export const SPELL_SNAP_TELEPORT = std.Spells.create(MODULE, "snap-teleport", 3561);

// Описание собрано автоматически из рецепта; $s1 и $d клиент заменит числами.
SPELL_SNAP_TELEPORT
    .Name.ruRU.set("Снимок")
    .Name.enGB.set("Snapshot")
    .Description.ruRU.set("Переносит вас в другое место.")
    .AuraDescription.ruRU.set("Переносит вас в другое место.")
    .Description.enGB.set("Teleports you to another location.")
    .AuraDescription.enGB.set("Teleports you to another location.");

SPELL_SNAP_TELEPORT.SchoolMask.set(["ARCANE"]);
SPELL_SNAP_TELEPORT.CastTime.setSimple(10000);
SPELL_SNAP_TELEPORT.Cooldown.Time.set(1800000);
SPELL_SNAP_TELEPORT.Power.Type.MANA.set();
SPELL_SNAP_TELEPORT.Power.CostBase.set(100);

// Эффекты собираются заново, чтобы от заклинания-основы ничего лишнего не осталось.
SPELL_SNAP_TELEPORT.Effects.clearAll();

// Эффект 1 — Перенос в указанную точку
// Мгновенно переносит цель в заданную точку карты.
SPELL_SNAP_TELEPORT.Effects.addMod((effect) => {
    effect.Type.TELEPORT_UNITS.set();
    effect.ImplicitTargetA.UNIT_CASTER.set();
    effect.ImplicitTargetB.DEST_DB.set();
    effect.TargetPosition.setSpread(0, 0, 0, 0, 0);
});
