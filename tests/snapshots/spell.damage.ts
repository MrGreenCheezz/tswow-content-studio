// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: мгновенный урон (Огонь)
export const SPELL_SNAP_DAMAGE = std.Spells.create(MODULE, "snap-damage", 133);

// Описание собрано автоматически из рецепта; $s1 и $d клиент заменит числами.
SPELL_SNAP_DAMAGE
    .Name.ruRU.set("Снимок")
    .Name.enGB.set("Snapshot")
    .Description.ruRU.set("Наносит цели $s1 ед. урона от огня.")
    .AuraDescription.ruRU.set("Наносит цели $s1 ед. урона от огня.")
    .Description.enGB.set("Deals $s1 fire damage to the target.")
    .AuraDescription.enGB.set("Deals $s1 fire damage to the target.");

SPELL_SNAP_DAMAGE.SchoolMask.set(["FIRE"]);
SPELL_SNAP_DAMAGE.CastTime.setSimple(1500);
SPELL_SNAP_DAMAGE.Power.Type.MANA.set();
SPELL_SNAP_DAMAGE.Power.CostBase.set(60);
SPELL_SNAP_DAMAGE.Range.setSimple(0, 30);

// Эффекты собираются заново, чтобы от заклинания-основы ничего лишнего не осталось.
SPELL_SNAP_DAMAGE.Effects.clearAll();

// Эффект 1 — Урон по выбранной цели
// Разовый урон выбранной школы магии. Школа берётся из настроек самого заклинания.
SPELL_SNAP_DAMAGE.Effects.addMod((effect) => {
    effect.Type.SCHOOL_DAMAGE.set()
        .ImplicitTargetA.UNIT_TARGET_ENEMY.set()
        .DamageBase.set(120);
});
