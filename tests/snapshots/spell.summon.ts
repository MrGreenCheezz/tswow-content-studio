// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: призыв существа (временное существо (исчезает по времени))
// Не заполнено обязательное поле «ID существа» — без него запись создастся, но работать не будет.
export const SPELL_SNAP_SUMMON = std.Spells.create(MODULE, "snap-summon", 688);

// Описание собрано автоматически из рецепта; $s1 и $d клиент заменит числами.
SPELL_SNAP_SUMMON
    .Name.ruRU.set("Снимок")
    .Name.enGB.set("Snapshot")
    .Description.ruRU.set("Призывает существо на помощь.")
    .AuraDescription.ruRU.set("Призывает существо на помощь.")
    .Description.enGB.set("Summons a creature to aid you.")
    .AuraDescription.enGB.set("Summons a creature to aid you.");

SPELL_SNAP_SUMMON.SchoolMask.set(["SHADOW"]);
SPELL_SNAP_SUMMON.CastTime.setSimple(2000);
SPELL_SNAP_SUMMON.Cooldown.Time.set(60000);
SPELL_SNAP_SUMMON.Power.Type.MANA.set();
SPELL_SNAP_SUMMON.Power.CostBase.set(100);
SPELL_SNAP_SUMMON.Duration.setSimple(60000);

// Эффекты собираются заново, чтобы от заклинания-основы ничего лишнего не осталось.
SPELL_SNAP_SUMMON.Effects.clearAll();

// Эффект 1 — Призыв существа
// Призывает существо: питомца, стража, тотем — зависит от свойств призыва.
SPELL_SNAP_SUMMON.Effects.addMod((effect) => {
    effect.Type.SUMMON.set()
        .ImplicitTargetA.DEST_CASTER.set()
        .SummonProperties.set(64);
    effect.MiscValueA.set(0);
});
