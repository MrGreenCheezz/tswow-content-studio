// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: постоянная пассивная способность
export const SPELL_SNAP_PASSIVE_BUFF = std.Spells.create(MODULE, "snap-passive-buff");

// Описание собрано автоматически из рецепта; $s1 и $d клиент заменит числами.
SPELL_SNAP_PASSIVE_BUFF
    .Name.ruRU.set("Снимок")
    .Name.enGB.set("Snapshot")
    .Description.ruRU.set("Постоянный эффект, пока способность изучена.")
    .AuraDescription.ruRU.set("Постоянный эффект, пока способность изучена.")
    .Description.enGB.set("A permanent effect that stays active while the ability is known.")
    .AuraDescription.enGB.set("A permanent effect that stays active while the ability is known.");

SPELL_SNAP_PASSIVE_BUFF.SchoolMask.set(["PHYSICAL"]);
SPELL_SNAP_PASSIVE_BUFF.Duration.setSimple(-1);

// Флаги поведения заклинания
SPELL_SNAP_PASSIVE_BUFF.Attributes.IS_PASSIVE.set(true);
SPELL_SNAP_PASSIVE_BUFF.Attributes.IS_HIDDEN_IN_SPELLBOOK.set(true);

// Эффекты собираются заново, чтобы от заклинания-основы ничего лишнего не осталось.
SPELL_SNAP_PASSIVE_BUFF.Effects.clearAll();

// Эффект 1 — Постоянный эффект
// Меняет весь наносимый урон в процентах.
SPELL_SNAP_PASSIVE_BUFF.Effects.addMod((effect) => {
    effect.Type.APPLY_AURA.set()
        .Aura.MOD_DAMAGE_PERCENT_DONE.set()
        .ImplicitTargetA.UNIT_CASTER.set()
        .PercentBase.set(5)
        .Schools.set(["PHYSICAL", "HOLY", "FIRE", "NATURE", "FROST", "SHADOW", "ARCANE"]);
});
