// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: периодический урон
export const SPELL_SNAP_DOT = std.Spells.create(MODULE, "snap-dot", 172);

// Описание собрано автоматически из рецепта; $s1 и $d клиент заменит числами.
SPELL_SNAP_DOT
    .Name.ruRU.set("Снимок")
    .Name.enGB.set("Snapshot")
    .Description.ruRU.set("Наносит цели $s1 ед. урона от тёмной магии каждые $t1 сек. в течение $d.")
    .AuraDescription.ruRU.set("Наносит цели $s1 ед. урона от тёмной магии каждые $t1 сек. в течение $d.")
    .Description.enGB.set("Deals $s1 shadow damage every $t1 sec for $d.")
    .AuraDescription.enGB.set("Deals $s1 shadow damage every $t1 sec for $d.");

SPELL_SNAP_DOT.SchoolMask.set(["SHADOW"]);
SPELL_SNAP_DOT.CastTime.setSimple(0);
SPELL_SNAP_DOT.Power.Type.MANA.set();
SPELL_SNAP_DOT.Power.CostBase.set(70);
SPELL_SNAP_DOT.Range.setSimple(0, 30);
SPELL_SNAP_DOT.Duration.setSimple(18000);

// Флаги поведения заклинания
SPELL_SNAP_DOT.Attributes.IS_NEGATIVE.set(true);

// Эффекты собираются заново, чтобы от заклинания-основы ничего лишнего не осталось.
SPELL_SNAP_DOT.Effects.clearAll();

// Эффект 1 — Периодический урон на цели
// Наносит урон через равные промежутки времени, пока действует.
SPELL_SNAP_DOT.Effects.addMod((effect) => {
    effect.Type.APPLY_AURA.set()
        .Aura.PERIODIC_DAMAGE.set()
        .ImplicitTargetA.UNIT_TARGET_ENEMY.set()
        .DamageBase.set(40)
        .DamagePeriod.set(3000);
});
