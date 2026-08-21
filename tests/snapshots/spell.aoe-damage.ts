// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: урон по площади
export const SPELL_SNAP_AOE_DAMAGE = std.Spells.create(MODULE, "snap-aoe-damage", 1449);

// Описание собрано автоматически из рецепта; $s1 и $d клиент заменит числами.
SPELL_SNAP_AOE_DAMAGE
    .Name.ruRU.set("Снимок")
    .Name.enGB.set("Snapshot")
    .Description.ruRU.set("Наносит $s1 ед. урона от тайной магии всем врагам в радиусе 8 м.")
    .AuraDescription.ruRU.set("Наносит $s1 ед. урона от тайной магии всем врагам в радиусе 8 м.")
    .Description.enGB.set("Deals $s1 arcane damage to all enemies within 8 yards.")
    .AuraDescription.enGB.set("Deals $s1 arcane damage to all enemies within 8 yards.");

SPELL_SNAP_AOE_DAMAGE.SchoolMask.set(["ARCANE"]);
SPELL_SNAP_AOE_DAMAGE.CastTime.setSimple(0);
SPELL_SNAP_AOE_DAMAGE.Power.Type.MANA.set();
SPELL_SNAP_AOE_DAMAGE.Power.CostBase.set(90);

// Эффекты собираются заново, чтобы от заклинания-основы ничего лишнего не осталось.
SPELL_SNAP_AOE_DAMAGE.Effects.clearAll();

// Эффект 1 — Урон всем врагам (Вокруг заклинателя)
// Разовый урон выбранной школы магии. Школа берётся из настроек самого заклинания.
SPELL_SNAP_AOE_DAMAGE.Effects.addMod((effect) => {
    effect.Type.SCHOOL_DAMAGE.set()
        .ImplicitTargetA.UNIT_SRC_AREA_ENEMY.set()
        .DamageBase.set(90);
    effect.Radius.setSimple(8);
});
