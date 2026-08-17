// Автоматическое описание заклинания по рецепту.
//
// Использует макросы клиента: $s1 — величина первого эффекта, $d — длительность,
// $t1 — период тика. Клиент подставит числа сам, поэтому описание останется
// верным, даже если потом поменять урон.

import { SCHOOL_OPTIONS } from "./spell.mjs";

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

/** Английский вариант — простые шаблоны для тех же рецептов. */
export function describeSpellEn(recipeId, values = {}) {
    const schoolEn = SCHOOL_OPTIONS.find((option) => option.value === values.school)?.value?.toLowerCase() ?? "";
    switch (recipeId) {
        case "damage":
            return `Deals $s1 ${schoolEn} damage to the target.`;
        case "aoe-damage":
            return `Deals $s1 ${schoolEn} damage to all enemies within ${num(values.radius, 8)} yards.`;
        case "dot":
            return `Deals $s1 ${schoolEn} damage every $t1 sec for $d.`;
        case "heal":
            return "Heals the target for $s1.";
        case "hot":
            return "Heals the target for $s1 every $t1 sec for $d.";
        case "shield":
            return "Absorbs $s1 damage for $d.";
        case "buff-stat":
            return values.percent ? "Increases a stat by $s1% for $d." : "Increases a stat by $s1 for $d.";
        case "slow":
            return `Reduces movement speed by ${Math.abs(num(values.percent, 50))}% for $d.`;
        case "control":
            return "Disables the target for $d.";
        default:
            return "";
    }
}
