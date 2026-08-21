// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: воскрешение
export const SPELL_SNAP_RESURRECT = std.Spells.create(MODULE, "snap-resurrect", 2006);

// Описание собрано автоматически из рецепта; $s1 и $d клиент заменит числами.
SPELL_SNAP_RESURRECT
    .Name.ruRU.set("Снимок")
    .Name.enGB.set("Snapshot")
    .Description.ruRU.set("Возвращает погибшего союзника к жизни с 35% здоровья и 35% маны.")
    .AuraDescription.ruRU.set("Возвращает погибшего союзника к жизни с 35% здоровья и 35% маны.")
    .Description.enGB.set("Brings a dead ally back to life with 35% health and 35% mana.")
    .AuraDescription.enGB.set("Brings a dead ally back to life with 35% health and 35% mana.");

SPELL_SNAP_RESURRECT.SchoolMask.set(["HOLY"]);
SPELL_SNAP_RESURRECT.CastTime.setSimple(10000);
SPELL_SNAP_RESURRECT.Power.Type.MANA.set();
SPELL_SNAP_RESURRECT.Power.CostBase.set(300);
SPELL_SNAP_RESURRECT.Range.setSimple(0, 30);

// Флаги поведения заклинания
SPELL_SNAP_RESURRECT.Attributes.CAN_TARGET_DEAD.set(true);

// Эффекты собираются заново, чтобы от заклинания-основы ничего лишнего не осталось.
SPELL_SNAP_RESURRECT.Effects.clearAll();

// Эффект 1 — Предложение воскрешения
// Предлагает мёртвому игроку воскрешение.
SPELL_SNAP_RESURRECT.Effects.addMod((effect) => {
    effect.Type.RESURRECT.set()
        .ImplicitTargetA.UNIT_TARGET_ALLY.set()
        .HealBase.set(35);
    effect.MiscValueA.set(35);
});
