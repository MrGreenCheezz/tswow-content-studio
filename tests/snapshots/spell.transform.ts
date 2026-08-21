// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: превращение
// Не заполнено обязательное поле «В кого превращать» — без него запись создастся, но работать не будет.
export const SPELL_SNAP_TRANSFORM = std.Spells.create(MODULE, "snap-transform", 118);

// Описание собрано автоматически из рецепта; $s1 и $d клиент заменит числами.
SPELL_SNAP_TRANSFORM
    .Name.ruRU.set("Снимок")
    .Name.enGB.set("Snapshot")
    .Description.ruRU.set("Превращает цель в другое существо на $d.")
    .AuraDescription.ruRU.set("Превращает цель в другое существо на $d.")
    .Description.enGB.set("Transforms the target into another creature for $d.")
    .AuraDescription.enGB.set("Transforms the target into another creature for $d.");

SPELL_SNAP_TRANSFORM.SchoolMask.set(["ARCANE"]);
SPELL_SNAP_TRANSFORM.CastTime.setSimple(1500);
SPELL_SNAP_TRANSFORM.Power.Type.MANA.set();
SPELL_SNAP_TRANSFORM.Power.CostBase.set(60);
SPELL_SNAP_TRANSFORM.Range.setSimple(0, 30);
SPELL_SNAP_TRANSFORM.Duration.setSimple(30000);

// Эффекты собираются заново, чтобы от заклинания-основы ничего лишнего не осталось.
SPELL_SNAP_TRANSFORM.Effects.clearAll();

// Эффект 1 — Смена облика
// Меняет внешний вид цели на другое существо.
SPELL_SNAP_TRANSFORM.Effects.addMod((effect) => {
    effect.Type.APPLY_AURA.set()
        .Aura.TRANSFORM.set()
        .ImplicitTargetA.UNIT_TARGET_ENEMY.set();
    effect.MiscValueA.set(0);
});
