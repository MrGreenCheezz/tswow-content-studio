// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: обучение заклинанию
// Не заполнено обязательное поле «Чему обучить» — без него запись создастся, но работать не будет.
export const SPELL_SNAP_LEARN = std.Spells.create(MODULE, "snap-learn");

// Описание собрано автоматически из рецепта; $s1 и $d клиент заменит числами.
SPELL_SNAP_LEARN
    .Name.ruRU.set("Снимок")
    .Name.enGB.set("Snapshot")
    .Description.ruRU.set("Обучает новому заклинанию.")
    .AuraDescription.ruRU.set("Обучает новому заклинанию.")
    .Description.enGB.set("Teaches you a new spell.")
    .AuraDescription.enGB.set("Teaches you a new spell.");

SPELL_SNAP_LEARN.SchoolMask.set(["PHYSICAL"]);
SPELL_SNAP_LEARN.CastTime.setSimple(0);

// Эффекты собираются заново, чтобы от заклинания-основы ничего лишнего не осталось.
SPELL_SNAP_LEARN.Effects.clearAll();

// Эффект 1 — Изучение заклинания
// Обучает игрока заклинанию навсегда.
SPELL_SNAP_LEARN.Effects.addMod((effect) => {
    effect.Type.LEARN_SPELL.set()
        .ImplicitTargetA.UNIT_CASTER.set()
        .LearntSpell.set(0);
});
