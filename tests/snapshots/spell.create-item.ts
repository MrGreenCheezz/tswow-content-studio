// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: создание предмета
// Не заполнено обязательное поле «Какой предмет создать» — без него запись создастся, но работать не будет.
export const SPELL_SNAP_CREATE_ITEM = std.Spells.create(MODULE, "snap-create-item", 587);

// Описание собрано автоматически из рецепта; $s1 и $d клиент заменит числами.
SPELL_SNAP_CREATE_ITEM
    .Name.ruRU.set("Снимок")
    .Name.enGB.set("Snapshot")
    .Description.ruRU.set("Создаёт 1 шт. предмета.")
    .AuraDescription.ruRU.set("Создаёт 1 шт. предмета.")
    .Description.enGB.set("Creates 1 item.")
    .AuraDescription.enGB.set("Creates 1 item.");

SPELL_SNAP_CREATE_ITEM.SchoolMask.set(["ARCANE"]);
SPELL_SNAP_CREATE_ITEM.CastTime.setSimple(3000);
SPELL_SNAP_CREATE_ITEM.Power.Type.MANA.set();
SPELL_SNAP_CREATE_ITEM.Power.CostBase.set(50);

// Эффекты собираются заново, чтобы от заклинания-основы ничего лишнего не осталось.
SPELL_SNAP_CREATE_ITEM.Effects.clearAll();

// Эффект 1 — Создание предмета в сумке
// Создаёт предмет в сумке.
SPELL_SNAP_CREATE_ITEM.Effects.addMod((effect) => {
    effect.Type.CREATE_ITEM.set()
        .ImplicitTargetA.UNIT_CASTER.set()
        .Item.set(0)
        .ItemCount.set(1);
});
