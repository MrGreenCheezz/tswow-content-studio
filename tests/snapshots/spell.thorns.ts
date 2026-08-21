// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: ответный урон атакующим
export const SPELL_SNAP_THORNS = std.Spells.create(MODULE, "snap-thorns", 467);

// Описание собрано автоматически из рецепта; $s1 и $d клиент заменит числами.
SPELL_SNAP_THORNS
    .Name.ruRU.set("Снимок")
    .Name.enGB.set("Snapshot")
    .Description.ruRU.set("В течение $d наносит $s1 ед. урона каждому, кто атакует цель в ближнем бою.")
    .AuraDescription.ruRU.set("В течение $d наносит $s1 ед. урона каждому, кто атакует цель в ближнем бою.")
    .Description.enGB.set("For $d, deals $s1 damage to anyone who strikes the target in melee.")
    .AuraDescription.enGB.set("For $d, deals $s1 damage to anyone who strikes the target in melee.");

SPELL_SNAP_THORNS.SchoolMask.set(["NATURE"]);
SPELL_SNAP_THORNS.CastTime.setSimple(0);
SPELL_SNAP_THORNS.Power.Type.MANA.set();
SPELL_SNAP_THORNS.Power.CostBase.set(80);
SPELL_SNAP_THORNS.Range.setSimple(0, 30);
SPELL_SNAP_THORNS.Duration.setSimple(600000);

// Эффекты собираются заново, чтобы от заклинания-основы ничего лишнего не осталось.
SPELL_SNAP_THORNS.Effects.clearAll();

// Эффект 1 — Ответный урон при получении удара
// Наносит ответный урон тому, кто ударил в ближнем бою.
SPELL_SNAP_THORNS.Effects.addMod((effect) => {
    effect.Type.APPLY_AURA.set()
        .Aura.DAMAGE_SHIELD.set()
        .ImplicitTargetA.UNIT_TARGET_ALLY.set()
        .DamagePctBase.set(25);
});
