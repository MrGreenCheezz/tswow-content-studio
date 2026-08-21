// Автоматическое описание заклинания по рецепту.
//
// Использует макросы клиента: $s1 — величина первого эффекта, $d — длительность,
// $t1 — период тика. Клиент подставит числа сам, поэтому описание останется
// верным, даже если потом поменять урон.

const SCHOOL_GENITIVE = {
    PHYSICAL: "физического урона",
    HOLY: "урона от светлой магии",
    FIRE: "урона от огня",
    NATURE: "урона от сил природы",
    FROST: "урона от магии льда",
    SHADOW: "урона от тёмной магии",
    ARCANE: "урона от тайной магии",
};

const STAT_ACCUSATIVE = {
    STRENGTH: "силу",
    AGILITY: "ловкость",
    STAMINA: "выносливость",
    INTELLECT: "интеллект",
    SPIRIT: "дух",
    ALL: "все характеристики",
};

const CONTROL_TEXT = {
    stun: "Оглушает цель на $d.",
    root: "Обездвиживает цель на $d.",
    fear: "Обращает цель в бегство на $d.",
    silence: "Лишает цель возможности произносить заклинания на $d.",
    disarm: "Обезоруживает цель на $d.",
    confuse: "Дезориентирует цель на $d.",
};

const num = (value, fallback = 0) => (Number.isFinite(Number(value)) ? Number(value) : fallback);
const school = (values) => SCHOOL_GENITIVE[values.school] ?? "урона";

/** Русское описание для рецепта заклинания. Пустая строка — рецепт не умеет описывать себя. */
export function describeSpell(recipeId, values = {}) {
    switch (recipeId) {
        case "damage":
            return `Наносит цели $s1 ед. ${school(values)}.`;
        case "aoe-damage":
            return `Наносит $s1 ед. ${school(values)} всем врагам в радиусе ${num(values.radius, 8)} м.`;
        case "dot":
            return `Наносит цели $s1 ед. ${school(values)} каждые $t1 сек. в течение $d.`;
        case "heal":
            return `Восстанавливает ${values.self ? "вам" : "союзнику"} $s1 ед. здоровья.`;
        case "hot":
            return `Восстанавливает ${values.self ? "вам" : "цели"} $s1 ед. здоровья каждые $t1 сек. в течение $d.`;
        case "shield":
            return `Поглощает $s1 ед. ${values.allSchools ? "любого урона" : school(values)} в течение $d.`;
        case "buff-stat":
            return values.percent
                ? `Увеличивает ${STAT_ACCUSATIVE[values.stat] ?? "характеристику"} на $s1% на $d.`
                : `Увеличивает ${STAT_ACCUSATIVE[values.stat] ?? "характеристику"} на $s1 на $d.`;
        case "slow":
            return `Снижает скорость передвижения цели на ${Math.abs(num(values.percent, 50))}% на $d.`;
        case "control":
            return CONTROL_TEXT[values.control] ?? "Лишает цель возможности действовать на $d.";
        case "leech":
            return `Наносит цели $s1 ед. ${school(values)} и восстанавливает вам здоровье на ${num(values.leechPercent, 100)}% от нанесённого урона.`;
        case "weapon-strike":
            return `Наносит ${num(values.percent, 100)}% урона от оружия${num(values.bonus, 0) > 0 ? " и дополнительно $s2 ед. урона" : ""}.`;
        case "restore-power":
            return `Мгновенно восстанавливает $s1 ед. ${values.power === "RAGE" ? "ярости" : values.power === "ENERGY" ? "энергии" : values.power === "RUNIC_POWER" ? "рунной силы" : "маны"}.`;
        case "thorns":
            return `В течение $d наносит $s1 ед. урона каждому, кто атакует ${values.self ? "вас" : "цель"} в ближнем бою.`;
        case "speed":
            return `Увеличивает скорость передвижения на ${num(values.percent, 40)}% на $d.`;
        case "haste":
            return `Увеличивает скорость ${values.melee && values.casting ? "атаки и произнесения заклинаний" : values.casting ? "произнесения заклинаний" : "атаки"} на ${num(values.percent, 30)}% на $d.`;
        case "group-buff":
            return `Даёт всей группе в радиусе ${num(values.radius, 40)} м усиление на $d.`;
        case "dispel":
            return `Снимает с ${values.enemy ? "врага" : "союзника"} ${num(values.count, 1)} ${num(values.count, 1) === 1 ? "эффект" : "эффекта"}.`;
        case "interrupt":
            return `Прерывает произносимое целью заклинание и не даёт применять заклинания той же школы в течение $d.`;
        case "taunt":
            return "Провоцирует цель атаковать вас.";
        case "knockback":
            return `Отбрасывает врагов в радиусе ${num(values.radius, 8)} м${num(values.damage, 0) > 0 ? " и наносит им $s2 ед. урона" : ""}.`;
        case "charge":
            return `Совершает рывок к цели${num(values.stunSeconds, 0) > 0 ? " и оглушает её на $d" : ""}.`;
        case "transform":
            return `Превращает ${values.self ? "вас" : "цель"} в другое существо на $d.`;
        case "mount":
            return `Призывает ездовое животное. Скорость передвижения увеличена на ${num(values.speed, 60)}%.`;
        case "create-item":
            return `Создаёт ${num(values.count, 1)} шт. предмета.`;
        case "learn":
            return "Обучает новому заклинанию.";
        case "place-object":
            return `Устанавливает объект, который простоит $d.`;
        case "resurrect":
            return `Возвращает погибшего союзника к жизни с ${num(values.healthPercent, 35)}% здоровья и ${num(values.manaPercent, 35)}% маны.`;
        case "immunity":
            return values.mode === "damage" ? "Делает вас неуязвимым к любому урону на $d." : values.mode === "unattackable" ? "Вас нельзя выбрать целью в течение $d." : `Даёт полную защиту от ${school(values).replace("урона от ", "")} на $d.`;
        case "stealth":
            return values.mode === "invisibility" ? "Делает вас невидимым." : "Позволяет незаметно передвигаться. Любое действие снимает эффект.";
        case "passive-buff":
            return "Постоянный эффект, пока способность изучена.";
        case "proc":
            return `С вероятностью ${num(values.chance, 10)}% применяет дополнительное заклинание.`;
        case "summon":
            return "Призывает существо на помощь.";
        case "teleport":
            return "Переносит вас в другое место.";
        default:
            return "";
    }
}

// ── Английские таблицы ────────────────────────────────────────────────────────
// Отдельные словари, а не перевод русских строк: у школ и характеристик в
// подсказках WoW свои устоявшиеся написания.

const SCHOOL_ENGLISH = {
    PHYSICAL: "physical",
    HOLY: "holy",
    FIRE: "fire",
    NATURE: "nature",
    FROST: "frost",
    SHADOW: "shadow",
    ARCANE: "arcane",
};

const STAT_ENGLISH = {
    STRENGTH: "Strength",
    AGILITY: "Agility",
    STAMINA: "Stamina",
    INTELLECT: "Intellect",
    SPIRIT: "Spirit",
    ALL: "all stats",
};

const POWER_ENGLISH = {
    MANA: "mana",
    RAGE: "rage",
    ENERGY: "energy",
    RUNIC_POWER: "runic power",
};

// Те же шесть видов контроля, что в CONTROL_TEXT, но словами игры.
const CONTROL_TEXT_EN = {
    stun: "Stuns the target for $d.",
    root: "Roots the target in place for $d.",
    fear: "Causes the target to flee in terror for $d.",
    silence: "Silences the target, preventing it from casting spells for $d.",
    disarm: "Disarms the target for $d.",
    confuse: "Disorients the target for $d.",
};

/** Английское название школы: "fire", "frost", … Пустая строка — школа не выбрана. */
const schoolEn = (values) => SCHOOL_ENGLISH[values.school] ?? "";

/** «$s1 fire damage», а без школы — просто «$s1 damage», без двойного пробела. */
const damageEn = (values) => ["$s1", schoolEn(values), "damage"].filter(Boolean).join(" ");

/** Множественное число по-английски: 1 effect / 2 effects. */
const plural = (count, one, many) => (count === 1 ? one : many);

/**
 * Английское описание для рецепта заклинания.
 *
 * Ветвления повторяют describeSpell один в один: где русский текст меняется от
 * значений, английский обязан меняться так же. Макросы клиента ($s1, $s2, $t1, $d)
 * переносятся без изменений — номер эффекта у них общий на оба языка.
 */
export function describeSpellEn(recipeId, values = {}) {
    switch (recipeId) {
        case "damage":
            return `Deals ${damageEn(values)} to the target.`;
        case "aoe-damage":
            return `Deals ${damageEn(values)} to all enemies within ${num(values.radius, 8)} yards.`;
        case "dot":
            return `Deals ${damageEn(values)} every $t1 sec for $d.`;
        case "heal":
            return values.self ? "Heals you for $s1." : "Heals the target for $s1.";
        case "hot":
            return values.self
                ? "Heals you for $s1 every $t1 sec for $d."
                : "Heals the target for $s1 every $t1 sec for $d.";
        case "shield":
            // allSchools — щит от любой школы; иначе поглощается только выбранная.
            return values.allSchools ? "Absorbs $s1 damage for $d." : `Absorbs $s1 ${schoolEn(values)} damage for $d.`;
        case "buff-stat":
            return values.percent
                ? `Increases ${STAT_ENGLISH[values.stat] ?? "a stat"} by $s1% for $d.`
                : `Increases ${STAT_ENGLISH[values.stat] ?? "a stat"} by $s1 for $d.`;
        case "slow":
            return `Reduces movement speed by ${Math.abs(num(values.percent, 50))}% for $d.`;
        case "control":
            return CONTROL_TEXT_EN[values.control] ?? "Disables the target for $d.";
        case "leech":
            return `Deals ${damageEn(values)} to the target and restores health to you equal to ${num(values.leechPercent, 100)}% of the damage dealt.`;
        case "weapon-strike":
            return `Deals ${num(values.percent, 100)}% weapon damage${num(values.bonus, 0) > 0 ? " plus an additional $s2 damage" : ""}.`;
        case "restore-power":
            return `Instantly restores $s1 ${POWER_ENGLISH[values.power] ?? "mana"}.`;
        case "thorns":
            return `For $d, deals $s1 damage to anyone who strikes ${values.self ? "you" : "the target"} in melee.`;
        case "speed":
            return `Increases movement speed by ${num(values.percent, 40)}% for $d.`;
        case "haste":
            return `Increases ${values.melee && values.casting ? "attack and spell casting speed" : values.casting ? "spell casting speed" : "attack speed"} by ${num(values.percent, 30)}% for $d.`;
        case "group-buff":
            // Какой именно эффект — выбирает автор рецепта, поэтому и русский текст
            // говорит обобщённо «усиление».
            return `Grants a beneficial effect to all party members within ${num(values.radius, 40)} yards for $d.`;
        case "dispel":
            return `Removes ${num(values.count, 1)} ${plural(num(values.count, 1), "effect", "effects")} from ${values.enemy ? "an enemy" : "an ally"}.`;
        case "interrupt":
            return "Interrupts spellcasting and prevents any spell from that school from being cast for $d.";
        case "taunt":
            return "Taunts the target to attack you.";
        case "knockback":
            return `Knocks back all enemies within ${num(values.radius, 8)} yards${num(values.damage, 0) > 0 ? " and deals $s2 damage to them" : ""}.`;
        case "charge":
            return `Charges the target${num(values.stunSeconds, 0) > 0 ? ", stunning it for $d" : ""}.`;
        case "transform":
            return `Transforms ${values.self ? "you" : "the target"} into another creature for $d.`;
        case "mount":
            return `Summons a rideable mount. Movement speed is increased by ${num(values.speed, 60)}%.`;
        case "create-item":
            return `Creates ${num(values.count, 1)} ${plural(num(values.count, 1), "item", "items")}.`;
        case "learn":
            return "Teaches you a new spell.";
        case "place-object":
            return "Places an object that remains for $d.";
        case "resurrect":
            return `Brings a dead ally back to life with ${num(values.healthPercent, 35)}% health and ${num(values.manaPercent, 35)}% mana.`;
        case "immunity":
            return values.mode === "damage"
                ? "Makes you immune to all damage for $d."
                : values.mode === "unattackable"
                  ? "You cannot be targeted for $d."
                  : `Grants complete immunity to ${schoolEn(values) || "magic"} damage for $d.`;
        case "stealth":
            return values.mode === "invisibility"
                ? "Makes you invisible."
                : "Allows you to move about unseen. Any action cancels the effect.";
        case "passive-buff":
            return "A permanent effect that stays active while the ability is known.";
        case "proc":
            return `Has a ${num(values.chance, 10)}% chance to cast an additional spell.`;
        case "summon":
            return "Summons a creature to aid you.";
        case "teleport":
            return "Teleports you to another location.";
        default:
            return "";
    }
}
