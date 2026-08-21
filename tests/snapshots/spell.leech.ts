// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: похищение здоровья
export const SPELL_SNAP_LEECH = std.Spells.create(MODULE, "snap-leech", 689);

// Описание собрано автоматически из рецепта; $s1 и $d клиент заменит числами.
SPELL_SNAP_LEECH
    .Name.ruRU.set("Снимок")
    .Name.enGB.set("Snapshot")
    .Description.ruRU.set("Наносит цели $s1 ед. урона от тёмной магии и восстанавливает вам здоровье на 100% от нанесённого урона.")
    .AuraDescription.ruRU.set("Наносит цели $s1 ед. урона от тёмной магии и восстанавливает вам здоровье на 100% от нанесённого урона.")
    .Description.enGB.set("Deals $s1 shadow damage to the target and restores health to you equal to 100% of the damage dealt.")
    .AuraDescription.enGB.set("Deals $s1 shadow damage to the target and restores health to you equal to 100% of the damage dealt.");

SPELL_SNAP_LEECH.SchoolMask.set(["SHADOW"]);
SPELL_SNAP_LEECH.CastTime.setSimple(0);
SPELL_SNAP_LEECH.Power.Type.MANA.set();
SPELL_SNAP_LEECH.Power.CostBase.set(70);
SPELL_SNAP_LEECH.Range.setSimple(0, 30);

// Флаги поведения заклинания
SPELL_SNAP_LEECH.Attributes.IS_NEGATIVE.set(true);

// Эффекты собираются заново, чтобы от заклинания-основы ничего лишнего не осталось.
SPELL_SNAP_LEECH.Effects.clearAll();

// Эффект 1 — Урон с возвратом здоровья заклинателю
// Наносит урон и возвращает заклинателю часть нанесённого как здоровье.
SPELL_SNAP_LEECH.Effects.addMod((effect) => {
    effect.Type.HEALTH_LEECH.set()
        .ImplicitTargetA.UNIT_TARGET_ENEMY.set()
        .DamageBase.set(100);
    effect.MultipleValue.set(1);
});
