// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: скрытность
export const SPELL_SNAP_STEALTH = std.Spells.create(MODULE, "snap-stealth", 1784);

// Описание собрано автоматически из рецепта; $s1 и $d клиент заменит числами.
SPELL_SNAP_STEALTH
    .Name.ruRU.set("Снимок")
    .Name.enGB.set("Snapshot")
    .Description.ruRU.set("Позволяет незаметно передвигаться. Любое действие снимает эффект.")
    .AuraDescription.ruRU.set("Позволяет незаметно передвигаться. Любое действие снимает эффект.")
    .Description.enGB.set("Allows you to move about unseen. Any action cancels the effect.")
    .AuraDescription.enGB.set("Allows you to move about unseen. Any action cancels the effect.");

SPELL_SNAP_STEALTH.SchoolMask.set(["PHYSICAL"]);
SPELL_SNAP_STEALTH.CastTime.setSimple(0);
SPELL_SNAP_STEALTH.Cooldown.Time.set(10000);
SPELL_SNAP_STEALTH.Duration.setSimple(-1);

// Эффекты собираются заново, чтобы от заклинания-основы ничего лишнего не осталось.
SPELL_SNAP_STEALTH.Effects.clearAll();

// Эффект 1 — Скрытность
// Незаметность: цель скрыта, пока не атакует.
SPELL_SNAP_STEALTH.Effects.addMod((effect) => {
    effect.Type.APPLY_AURA.set()
        .Aura.MOD_STEALTH.set()
        .ImplicitTargetA.UNIT_CASTER.set()
        .PointsBase.set(250);
});
