// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: пассивная способность с проком
// Не заполнено обязательное поле «Какое заклинание применить» — без него запись создастся, но работать не будет.
export const SPELL_SNAP_PROC = std.Spells.create(MODULE, "snap-proc");

// Описание собрано автоматически из рецепта; $s1 и $d клиент заменит числами.
SPELL_SNAP_PROC
    .Name.ruRU.set("Снимок")
    .Name.enGB.set("Snapshot")
    .Description.ruRU.set("С вероятностью 10% применяет дополнительное заклинание.")
    .AuraDescription.ruRU.set("С вероятностью 10% применяет дополнительное заклинание.")
    .Description.enGB.set("Has a 10% chance to cast an additional spell.")
    .AuraDescription.enGB.set("Has a 10% chance to cast an additional spell.");

SPELL_SNAP_PROC.SchoolMask.set(["PHYSICAL"]);
SPELL_SNAP_PROC.Duration.setSimple(-1);

// Флаги поведения заклинания
SPELL_SNAP_PROC.Attributes.IS_PASSIVE.set(true);
SPELL_SNAP_PROC.Attributes.IS_HIDDEN_IN_SPELLBOOK.set(true);

// Эффекты собираются заново, чтобы от заклинания-основы ничего лишнего не осталось.
SPELL_SNAP_PROC.Effects.clearAll();

// Эффект 1 — Прок применяет выбранное заклинание
// Прок: при заданном событии (удар, крит, получение урона) применяет выбранное заклинание. Условия
// срабатывания настраиваются отдельно.
SPELL_SNAP_PROC.Effects.addMod((effect) => {
    effect.Type.APPLY_AURA.set()
        .Aura.PROC_TRIGGER_SPELL.set()
        .ImplicitTargetA.UNIT_CASTER.set()
        .TriggeredSpell.set(0);
});

// Условия срабатывания прока.
// Значения записаны числами по SpellMgr.h ядра: одноимённое перечисление
// внутри tswow смещено, и по именам прок молча не сработал бы.
// Срабатывает: удары в ближнем бою
// DONE_MELEE_AUTO_ATTACK | DONE_SPELL_MELEE_DMG_CLASS
(SPELL_SNAP_PROC.Proc.TriggerMask as any).set(0x14);
SPELL_SNAP_PROC.Proc.Chance.set(10);
