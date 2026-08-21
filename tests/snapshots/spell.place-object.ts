// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: установка игрового объекта
// Не заполнено обязательное поле «Какой объект поставить» — без него запись создастся, но работать не будет.
export const SPELL_SNAP_PLACE_OBJECT = std.Spells.create(MODULE, "snap-place-object");

// Описание собрано автоматически из рецепта; $s1 и $d клиент заменит числами.
SPELL_SNAP_PLACE_OBJECT
    .Name.ruRU.set("Снимок")
    .Name.enGB.set("Snapshot")
    .Description.ruRU.set("Устанавливает объект, который простоит $d.")
    .AuraDescription.ruRU.set("Устанавливает объект, который простоит $d.")
    .Description.enGB.set("Places an object that remains for $d.")
    .AuraDescription.enGB.set("Places an object that remains for $d.");

SPELL_SNAP_PLACE_OBJECT.SchoolMask.set(["PHYSICAL"]);
SPELL_SNAP_PLACE_OBJECT.CastTime.setSimple(1000);
SPELL_SNAP_PLACE_OBJECT.Cooldown.Time.set(30000);
SPELL_SNAP_PLACE_OBJECT.Duration.setSimple(120000);

// Эффекты собираются заново, чтобы от заклинания-основы ничего лишнего не осталось.
SPELL_SNAP_PLACE_OBJECT.Effects.clearAll();

// Эффект 1 — Появление объекта в мире
// Ставит в мире игровой объект (портал, дверь, знамя, лагерь). Объект исчезнет по истечении
// длительности заклинания.
SPELL_SNAP_PLACE_OBJECT.Effects.addMod((effect) => {
    effect.Type.TRANS_DOOR.set()
        .ImplicitTargetA.DEST_CASTER.set()
        .GOTemplate.set(0);
});
