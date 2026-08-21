// ── Снимок ────────────────────────────────────────────────────────────────────
// Рецепт: удар оружием
export const SPELL_SNAP_WEAPON_STRIKE = std.Spells.create(MODULE, "snap-weapon-strike", 1464);

// Описание собрано автоматически из рецепта; $s1 и $d клиент заменит числами.
SPELL_SNAP_WEAPON_STRIKE
    .Name.ruRU.set("Снимок")
    .Name.enGB.set("Snapshot")
    .Description.ruRU.set("Наносит 120% урона от оружия.")
    .AuraDescription.ruRU.set("Наносит 120% урона от оружия.")
    .Description.enGB.set("Deals 120% weapon damage.")
    .AuraDescription.enGB.set("Deals 120% weapon damage.");

SPELL_SNAP_WEAPON_STRIKE.SchoolMask.set(["PHYSICAL"]);
SPELL_SNAP_WEAPON_STRIKE.CastTime.setSimple(0);
SPELL_SNAP_WEAPON_STRIKE.Cooldown.Time.set(6000);
SPELL_SNAP_WEAPON_STRIKE.Range.setSimple(0, 5);

// Флаги поведения заклинания
SPELL_SNAP_WEAPON_STRIKE.Attributes.IS_ABILITY.set(true);

// Эффекты собираются заново, чтобы от заклинания-основы ничего лишнего не осталось.
SPELL_SNAP_WEAPON_STRIKE.Effects.clearAll();

// Эффект 1 — Урон от оружия
// Удар оружием на долю от его обычного урона.
SPELL_SNAP_WEAPON_STRIKE.Effects.addMod((effect) => {
    effect.Type.WEAPON_PERCENT_DAMAGE.set()
        .ImplicitTargetA.UNIT_TARGET_ENEMY.set()
        .DamagePctBase.set(120);
});
