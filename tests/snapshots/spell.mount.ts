// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: ездовое животное
// Не заполнено обязательное поле «Модель транспорта (существо)» — без него запись создастся, но работать не будет.
export const SPELL_SNAP_MOUNT = std.Spells.create(MODULE, "snap-mount", 458);

// Описание собрано автоматически из рецепта; $s1 и $d клиент заменит числами.
SPELL_SNAP_MOUNT
    .Name.ruRU.set("Снимок")
    .Name.enGB.set("Snapshot")
    .Description.ruRU.set("Призывает ездовое животное. Скорость передвижения увеличена на 60%.")
    .AuraDescription.ruRU.set("Призывает ездовое животное. Скорость передвижения увеличена на 60%.")
    .Description.enGB.set("Summons a rideable mount. Movement speed is increased by 60%.")
    .AuraDescription.enGB.set("Summons a rideable mount. Movement speed is increased by 60%.");

SPELL_SNAP_MOUNT.SchoolMask.set(["PHYSICAL"]);
SPELL_SNAP_MOUNT.CastTime.setSimple(3000);
SPELL_SNAP_MOUNT.Duration.setSimple(-1);

// Эффекты собираются заново, чтобы от заклинания-основы ничего лишнего не осталось.
SPELL_SNAP_MOUNT.Effects.clearAll();

// Эффект 1 — Посадка на транспорт
// Сажает цель на ездовое животное.
SPELL_SNAP_MOUNT.Effects.addMod((effect) => {
    effect.Type.APPLY_AURA.set()
        .Aura.MOUNTED.set()
        .ImplicitTargetA.UNIT_CASTER.set();
    effect.MiscValueA.set(0);
});

// Эффект 2 — Скорость передвижения верхом
// Накладывает на цель ауру — постоянный эффект, который действует, пока не кончится длительность.
// Что именно делает аура, выбирается отдельно.
SPELL_SNAP_MOUNT.Effects.addMod((effect) => {
    effect.Type.APPLY_AURA.set()
        .Aura.MOD_INCREASE_MOUNTED_SPEED.set()
        .ImplicitTargetA.UNIT_CASTER.set()
        .PercentBase.set(60);
});
