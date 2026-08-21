// Рецепты заклинаний.
//
// Рецепт — это понятная человеку форма («Мгновенный урон», «Периодическое
// лечение»), которая превращается в промежуточное описание заклинания (IR).
// Генератор кода умеет печатать только IR, поэтому рецепты и экспертный режим
// дают одинаково качественный результат.
//
// Файл общий для сервера и браузера: интерфейс строит форму по описанию полей,
// сервер по тем же данным собирает код.

import { hasRef, labelOf, numberOr, numberRefOr, recipeDefaults, refOr, withNotes } from "./common.mjs";

/** Флаги проков ЯДРА TrinityCore 3.3.5 (SpellMgr.h).
 *
 * ВАЖНО: одноимённое перечисление внутри tswow смещено относительно ядра,
 * поэтому студия всегда пишет числовые значения — иначе прок молча не работает.
 */
export const CORE_PROC_FLAGS = {
    KILL: 0x00000002,
    DONE_MELEE_AUTO_ATTACK: 0x00000004,
    TAKEN_MELEE_AUTO_ATTACK: 0x00000008,
    DONE_SPELL_MELEE_DMG_CLASS: 0x00000010,
    TAKEN_SPELL_MELEE_DMG_CLASS: 0x00000020,
    DONE_RANGED_AUTO_ATTACK: 0x00000040,
    TAKEN_RANGED_AUTO_ATTACK: 0x00000080,
    DONE_SPELL_RANGED_DMG_CLASS: 0x00000100,
    TAKEN_SPELL_RANGED_DMG_CLASS: 0x00000200,
    DONE_SPELL_NONE_DMG_CLASS_POS: 0x00000400,
    TAKEN_SPELL_NONE_DMG_CLASS_POS: 0x00000800,
    DONE_SPELL_NONE_DMG_CLASS_NEG: 0x00001000,
    TAKEN_SPELL_NONE_DMG_CLASS_NEG: 0x00002000,
    DONE_SPELL_MAGIC_DMG_CLASS_POS: 0x00004000,
    TAKEN_SPELL_MAGIC_DMG_CLASS_POS: 0x00008000,
    DONE_SPELL_MAGIC_DMG_CLASS_NEG: 0x00010000,
    TAKEN_SPELL_MAGIC_DMG_CLASS_NEG: 0x00020000,
    DONE_PERIODIC: 0x00040000,
    TAKEN_PERIODIC: 0x00080000,
    TAKEN_DAMAGE: 0x00100000,
    DONE_MAINHAND_ATTACK: 0x00400000,
    DONE_OFFHAND_ATTACK: 0x00800000,
};

/** Понятные наборы условий срабатывания прока. */
export const PROC_TRIGGERS = [
    {
        value: "melee",
        label: "Удары в ближнем бою",
        flags: ["DONE_MELEE_AUTO_ATTACK", "DONE_SPELL_MELEE_DMG_CLASS"],
    },
    {
        value: "ranged",
        label: "Дальние атаки",
        flags: ["DONE_RANGED_AUTO_ATTACK", "DONE_SPELL_RANGED_DMG_CLASS"],
    },
    {
        value: "spell-damage",
        label: "Урон заклинаниями",
        flags: ["DONE_SPELL_MAGIC_DMG_CLASS_NEG", "DONE_SPELL_NONE_DMG_CLASS_NEG"],
    },
    {
        value: "spell-heal",
        label: "Исцеление",
        flags: ["DONE_SPELL_MAGIC_DMG_CLASS_POS", "DONE_SPELL_NONE_DMG_CLASS_POS"],
    },
    {
        value: "periodic",
        label: "Периодический урон и лечение",
        flags: ["DONE_PERIODIC"],
    },
    {
        value: "taken-damage",
        label: "Получение урона",
        flags: ["TAKEN_DAMAGE"],
    },
    {
        value: "kill",
        label: "Убийство противника",
        flags: ["KILL"],
    },
    {
        value: "any-damage",
        label: "Любой нанесённый урон",
        flags: [
            "DONE_MELEE_AUTO_ATTACK",
            "DONE_SPELL_MELEE_DMG_CLASS",
            "DONE_RANGED_AUTO_ATTACK",
            "DONE_SPELL_RANGED_DMG_CLASS",
            "DONE_SPELL_MAGIC_DMG_CLASS_NEG",
            "DONE_SPELL_NONE_DMG_CLASS_NEG",
            "DONE_PERIODIC",
        ],
    },
];

/**
 * Биты маски школ так, как их понимает ядро (SPELL_SCHOOL_MASK_*).
 * Нужны там, где маску приходится писать числом: у перечисления SchoolMask в tswow
 * PHYSICAL = 0, а часть шаблонов (DamageImmunity) вообще не имеет поля-маски.
 */
export const SCHOOL_MASK_BITS = { PHYSICAL: 1, HOLY: 2, FIRE: 4, NATURE: 8, FROST: 16, SHADOW: 32, ARCANE: 64 };
/** Все школы разом — SPELL_SCHOOL_MASK_ALL. */
export const ALL_SCHOOLS_MASK = 0x7f;

export const SCHOOL_OPTIONS = [
    { value: "PHYSICAL", label: "Физический" },
    { value: "HOLY", label: "Свет" },
    { value: "FIRE", label: "Огонь" },
    { value: "NATURE", label: "Природа" },
    { value: "FROST", label: "Лёд" },
    { value: "SHADOW", label: "Тьма" },
    { value: "ARCANE", label: "Тайная магия" },
];

const STAT_OPTIONS = [
    { value: "STRENGTH", label: "Сила" },
    { value: "AGILITY", label: "Ловкость" },
    { value: "STAMINA", label: "Выносливость" },
    { value: "INTELLECT", label: "Интеллект" },
    { value: "SPIRIT", label: "Дух" },
    { value: "ALL", label: "Все характеристики" },
];

const AOE_SHAPE_OPTIONS = [
    { value: "self", label: "Вокруг заклинателя" },
    { value: "target", label: "Вокруг выбранной цели" },
    { value: "ground", label: "В выбранной точке на земле" },
];

/**
 * Вид призыва — строка SummonProperties.dbc (MiscValueB эффекта SUMMON).
 * Без неё ядро 3.3.5 не находит запись и не призывает вообще ничего
 * (Spell::EffectSummonType выходит, если SummonProperties не найдены).
 *
 * Номера сверены с SummonProperties.dbc датасета tswow
 * (колонки Control / Title / Slot по SharedDefines.h ядра):
 *   64  — Control 0 (WILD),  Title 0 (NONE)      → временное существо само по себе;
 *   61  — Control 1 (ALLY),  Title 2 (GUARDIAN)  → страж, дерётся за заклинателя;
 *   41  — Control 1 (ALLY),  Title 5 (COMPANION) → спутник в слоте некомбатных питомцев;
 *   63  — Control 1 (ALLY),  Title 4 (TOTEM), слот 1 → тотем.
 */
export const SUMMON_KIND_OPTIONS = [
    { value: "temporary", label: "Временное существо (исчезает по времени)", properties: 64 },
    { value: "guardian", label: "Страж (сражается за заклинателя)", properties: 61 },
    { value: "companion", label: "Спутник (некомбатный питомец)", properties: 41 },
    { value: "totem", label: "Тотем (первый слот)", properties: 63 },
];

// Названия механик берутся из перечисления tswow SpellEffectMechanic
// (там они в форме причастия: STUNNED, ROOTED, ...).
const CONTROL_OPTIONS = [
    { value: "stun", label: "Оглушение", aura: "MOD_STUN", mechanic: "STUNNED" },
    { value: "root", label: "Обездвиживание", aura: "MOD_ROOT", mechanic: "ROOTED" },
    { value: "fear", label: "Страх", aura: "MOD_FEAR", mechanic: "FLEEING" },
    { value: "silence", label: "Немота", aura: "MOD_SILENCE", mechanic: "SILENCED" },
    { value: "disarm", label: "Обезоруживание", aura: "MOD_DISARM", mechanic: "DISARMED" },
    { value: "confuse", label: "Дезориентация", aura: "MOD_CONFUSE", mechanic: "DISORIENTED" },
];

/** Поля, общие для всех рецептов заклинания. */
export const SPELL_COMMON_FIELDS = [
    {
        name: "name",
        label: "Название",
        type: "loc",
        required: true,
        hint: "Русское название видно игроку. Английское желательно указать для совместимости.",
    },
    {
        name: "description",
        label: "Описание",
        type: "locLong",
        hint: "Текст в подсказке заклинания.",
    },
    {
        name: "icon",
        label: "Иконка",
        type: "icon",
        hint: "Иконка из клиента игры.",
    },
    {
        name: "parent",
        label: "Заклинание-основа",
        type: "spell",
        hint:
            "Новое заклинание создаётся копией существующего: от него берутся визуальные эффекты, " +
            "анимация и звук. Рецепт подставляет подходящую основу, менять её не обязательно.",
    },
    {
        name: "visual",
        label: "Внешний вид и звук",
        type: "spellVisual",
        hint:
            "Как заклинание выглядит и звучит в игре. Берётся у существующего заклинания: «как у Огненного шара». " +
            "Пусто — вид достанется от заклинания-основы.",
    },
    {
        name: "sounds",
        label: "Звуки",
        type: "spellSounds",
        hint:
            "Необязательно. Клиент держит звук не у заклинания, а у наборов его визуала, поэтому звуков три и они разные. " +
            "Студия копирует визуал целиком и правит копию — звук штатных заклинаний игры не пострадает.",
    },
    {
        name: "learn",
        label: "Кто и как получает заклинание",
        type: "learnBlock",
        hint: "Необязательно. Без этого заклинание существует, но выдать его придётся другим способом (предмет, тренер, скрипт).",
    },
    {
        name: "ranks",
        label: "Ранги",
        type: "ranks",
        hint: "Необязательно. Каждый ранг — копия заклинания с другой силой и уровнем; ранги связаны в цепочку, как в игре.",
    },
];

const casting = (defaults = {}) => [
    { name: "castTime", label: "Время сотворения", type: "seconds", default: defaults.castTime ?? 0, step: 0.1, hint: "0 — мгновенное." },
    { name: "cooldown", label: "Перезарядка", type: "seconds", default: defaults.cooldown ?? 0, step: 0.5 },
    { name: "mana", label: "Стоимость маны", type: "number", default: defaults.mana ?? 0, min: 0 },
    { name: "rangeMax", label: "Дальность, м", type: "number", default: defaults.rangeMax ?? 30, min: 0 },
    { name: "level", label: "Требуемый уровень", type: "number", default: defaults.level ?? 1, min: 1, max: 80 },
];

/** Пустой IR-каркас заклинания. */
function base(entity) {
    // notes — предупреждения рецепта; buildSpellIR допишет их в комментарий записи.
    const notes = [];
    return {
        kind: "spell",
        id: entity.id,
        label: entity.name?.ru || entity.id,
        // Основа печатается числом (std.Spells.create(MODULE, id, parent)) — ссылка на
        // заклинание модуля сюда не подставляется, поэтому предупреждаем.
        parent: numberRefOr(entity.parent, 0, notes, "Заклинание-основа"),
        name: entity.name ?? { ru: "", en: "" },
        description: entity.description ?? { ru: "", en: "" },
        icon: entity.icon ?? "",
        attributes: [],
        effects: [],
        clearEffects: true,
        notes,
    };
}

/** Общая часть: время каста, кулдаун, мана, дальность, уровень. */
function applyCasting(ir, values) {
    const castTime = numberOr(values.castTime, 0);
    const cooldown = numberOr(values.cooldown, 0);
    const mana = numberOr(values.mana, 0);
    const rangeMax = numberOr(values.rangeMax, 0);
    const level = numberOr(values.level, 1);

    ir.castTimeMs = Math.round(castTime * 1000);
    if (cooldown > 0) ir.cooldownMs = Math.round(cooldown * 1000);
    if (mana > 0) ir.power = { type: "MANA", costBase: mana };
    if (rangeMax > 0) ir.range = { min: 0, max: rangeMax };
    if (level > 1) ir.levels = { spell: level, base: level, max: level };
    return ir;
}

function aoeTargets(shape) {
    if (shape === "ground") return { targetA: "UNIT_DEST_AREA_ENEMY", targetB: "DEST_DEST" };
    if (shape === "target") return { targetA: "UNIT_DEST_AREA_ENEMY", targetB: "DEST_TARGET_ENEMY" };
    return { targetA: "UNIT_SRC_AREA_ENEMY" };
}

export const SPELL_RECIPES = [
    {
        id: "damage",
        label: "Мгновенный урон",
        hint: "Бьёт по одной выбранной цели.",
        emoji: "🔥",
        defaults: { parent: 133 },
        fields: [
            { name: "school", label: "Школа магии", type: "select", options: SCHOOL_OPTIONS, default: "FIRE" },
            { name: "damage", label: "Урон", type: "number", default: 120, min: 0 },
            ...casting({ castTime: 1.5, cooldown: 0, mana: 60, rangeMax: 30 }),
        ],
        build(entity, values) {
            const ir = applyCasting(base(entity), values);
            ir.comment = `Рецепт: мгновенный урон (${labelOf(SCHOOL_OPTIONS, values.school)})`;
            ir.schoolMask = [values.school];
            ir.effects.push({
                comment: "Урон по выбранной цели",
                type: "SCHOOL_DAMAGE",
                targetA: "UNIT_TARGET_ENEMY",
                value: numberOr(values.damage, 0),
            });
            return ir;
        },
    },
    {
        id: "aoe-damage",
        label: "Урон по площади",
        hint: "Задевает всех врагов в радиусе.",
        emoji: "💥",
        defaults: { parent: 1449 },
        fields: [
            { name: "school", label: "Школа магии", type: "select", options: SCHOOL_OPTIONS, default: "ARCANE" },
            { name: "damage", label: "Урон каждой цели", type: "number", default: 90, min: 0 },
            { name: "shape", label: "Область", type: "select", options: AOE_SHAPE_OPTIONS, default: "self" },
            { name: "radius", label: "Радиус, м", type: "number", default: 8, min: 1, max: 100 },
            { name: "maxTargets", label: "Максимум целей (0 — без ограничения)", type: "number", default: 0, min: 0 },
            ...casting({ castTime: 0, cooldown: 0, mana: 90, rangeMax: 0 }),
        ],
        build(entity, values) {
            const ir = applyCasting(base(entity), values);
            ir.comment = "Рецепт: урон по площади";
            ir.schoolMask = [values.school];
            const targets = aoeTargets(values.shape);
            if (numberOr(values.maxTargets, 0) > 0) ir.maxTargets = numberOr(values.maxTargets, 0);
            ir.effects.push({
                comment: `Урон всем врагам (${labelOf(AOE_SHAPE_OPTIONS, values.shape)})`,
                type: "SCHOOL_DAMAGE",
                ...targets,
                radius: numberOr(values.radius, 8),
                value: numberOr(values.damage, 0),
            });
            return ir;
        },
    },
    {
        id: "dot",
        label: "Периодический урон (DoT)",
        hint: "Наносит урон раз в несколько секунд, пока действует.",
        emoji: "☠️",
        defaults: { parent: 172 },
        fields: [
            { name: "school", label: "Школа магии", type: "select", options: SCHOOL_OPTIONS, default: "SHADOW" },
            { name: "tick", label: "Урон за тик", type: "number", default: 40, min: 0 },
            { name: "period", label: "Интервал тиков, с", type: "seconds", default: 3, step: 0.5 },
            { name: "duration", label: "Длительность, с", type: "seconds", default: 18, step: 1 },
            ...casting({ castTime: 0, cooldown: 0, mana: 70, rangeMax: 30 }),
        ],
        build(entity, values) {
            const ir = applyCasting(base(entity), values);
            ir.comment = "Рецепт: периодический урон";
            ir.schoolMask = [values.school];
            ir.durationMs = Math.round(numberOr(values.duration, 18) * 1000);
            ir.attributes.push("IS_NEGATIVE");
            ir.effects.push({
                comment: "Периодический урон на цели",
                type: "APPLY_AURA",
                aura: "PERIODIC_DAMAGE",
                targetA: "UNIT_TARGET_ENEMY",
                value: numberOr(values.tick, 0),
                fields: { DamagePeriod: Math.round(numberOr(values.period, 3) * 1000) },
            });
            return ir;
        },
    },
    {
        id: "heal",
        label: "Лечение",
        hint: "Мгновенно восстанавливает здоровье союзнику.",
        emoji: "💚",
        defaults: { parent: 2050 },
        fields: [
            { name: "amount", label: "Величина лечения", type: "number", default: 200, min: 0 },
            { name: "self", label: "Только на себя", type: "bool", default: false },
            ...casting({ castTime: 1.5, cooldown: 0, mana: 80, rangeMax: 40 }),
        ],
        build(entity, values) {
            const ir = applyCasting(base(entity), values);
            ir.comment = "Рецепт: лечение";
            ir.schoolMask = ["HOLY"];
            ir.effects.push({
                comment: "Восстановление здоровья",
                type: "HEAL",
                targetA: values.self ? "UNIT_CASTER" : "UNIT_TARGET_ALLY",
                value: numberOr(values.amount, 0),
            });
            return ir;
        },
    },
    {
        id: "hot",
        label: "Периодическое лечение (HoT)",
        hint: "Лечит понемногу в течение времени.",
        emoji: "🌿",
        defaults: { parent: 774 },
        fields: [
            { name: "tick", label: "Лечение за тик", type: "number", default: 60, min: 0 },
            { name: "period", label: "Интервал тиков, с", type: "seconds", default: 3, step: 0.5 },
            { name: "duration", label: "Длительность, с", type: "seconds", default: 12, step: 1 },
            { name: "self", label: "Только на себя", type: "bool", default: false },
            ...casting({ castTime: 0, cooldown: 0, mana: 70, rangeMax: 40 }),
        ],
        build(entity, values) {
            const ir = applyCasting(base(entity), values);
            ir.comment = "Рецепт: периодическое лечение";
            ir.schoolMask = ["NATURE"];
            ir.durationMs = Math.round(numberOr(values.duration, 12) * 1000);
            ir.effects.push({
                comment: "Периодическое восстановление здоровья",
                type: "APPLY_AURA",
                aura: "PERIODIC_HEAL",
                targetA: values.self ? "UNIT_CASTER" : "UNIT_TARGET_ALLY",
                value: numberOr(values.tick, 0),
                fields: { HealPeriod: Math.round(numberOr(values.period, 3) * 1000) },
            });
            return ir;
        },
    },
    {
        id: "shield",
        label: "Щит поглощения",
        hint: "Поглощает урон, пока не иссякнет.",
        emoji: "🛡️",
        defaults: { parent: 17 },
        fields: [
            { name: "amount", label: "Сколько урона поглощает", type: "number", default: 300, min: 0 },
            { name: "duration", label: "Длительность, с", type: "seconds", default: 30, step: 1 },
            { name: "school", label: "Поглощаемая школа", type: "select", options: SCHOOL_OPTIONS, default: "PHYSICAL" },
            { name: "allSchools", label: "Поглощать любой урон", type: "bool", default: true },
            { name: "self", label: "Только на себя", type: "bool", default: false },
            ...casting({ castTime: 0, cooldown: 0, mana: 100, rangeMax: 40 }),
        ],
        build(entity, values) {
            const ir = applyCasting(base(entity), values);
            ir.comment = "Рецепт: щит поглощения";
            ir.schoolMask = ["HOLY"];
            ir.durationMs = Math.round(numberOr(values.duration, 30) * 1000);
            const schools = values.allSchools
                ? ["PHYSICAL", "HOLY", "FIRE", "NATURE", "FROST", "SHADOW", "ARCANE"]
                : [values.school];
            ir.effects.push({
                comment: "Поглощение входящего урона",
                type: "APPLY_AURA",
                aura: "SCHOOL_ABSORB",
                targetA: values.self ? "UNIT_CASTER" : "UNIT_TARGET_ALLY",
                value: numberOr(values.amount, 0),
                fields: { School: schools },
            });
            return ir;
        },
    },
    {
        id: "buff-stat",
        label: "Бафф характеристики",
        hint: "Повышает силу, ловкость, выносливость и т.п.",
        emoji: "💪",
        defaults: { parent: 1243 },
        fields: [
            { name: "stat", label: "Характеристика", type: "select", options: STAT_OPTIONS, default: "STRENGTH" },
            { name: "percent", label: "В процентах, а не в очках", type: "bool", default: false },
            { name: "amount", label: "Величина", type: "number", default: 20, min: -1000 },
            { name: "duration", label: "Длительность, с (0 — постоянно)", type: "seconds", default: 1800, step: 60 },
            { name: "self", label: "Только на себя", type: "bool", default: false },
            ...casting({ castTime: 0, cooldown: 0, mana: 60, rangeMax: 30 }),
        ],
        build(entity, values) {
            const ir = applyCasting(base(entity), values);
            ir.comment = "Рецепт: бафф характеристики";
            ir.schoolMask = ["HOLY"];
            const duration = numberOr(values.duration, 0);
            ir.durationMs = duration > 0 ? Math.round(duration * 1000) : -1;
            ir.effects.push({
                comment: `Повышение характеристики: ${labelOf(STAT_OPTIONS, values.stat)}`,
                type: "APPLY_AURA",
                aura: values.percent ? "MOD_PERCENT_STAT" : "MOD_STAT",
                targetA: values.self ? "UNIT_CASTER" : "UNIT_TARGET_ALLY",
                value: numberOr(values.amount, 0),
                // Ячейка одна и та же (MiscValueA), но в типах tswow она называется
                // по-разному: ModStat.Stat и ModPercentStat.School. С чужим именем
                // характеристика не записывалась вовсе.
                fields: values.percent ? { School: values.stat } : { Stat: values.stat },
            });
            return ir;
        },
    },
    {
        id: "slow",
        label: "Замедление",
        hint: "Снижает скорость передвижения цели.",
        emoji: "🐌",
        defaults: { parent: 1715 },
        fields: [
            { name: "percent", label: "Замедление, %", type: "number", default: 50, min: 1, max: 99 },
            { name: "duration", label: "Длительность, с", type: "seconds", default: 8, step: 1 },
            ...casting({ castTime: 0, cooldown: 0, mana: 40, rangeMax: 30 }),
        ],
        build(entity, values) {
            const ir = applyCasting(base(entity), values);
            ir.comment = "Рецепт: замедление";
            ir.schoolMask = ["FROST"];
            ir.durationMs = Math.round(numberOr(values.duration, 8) * 1000);
            ir.attributes.push("IS_NEGATIVE");
            ir.effects.push({
                comment: "Снижение скорости передвижения",
                type: "APPLY_AURA",
                aura: "MOD_DECREASE_SPEED",
                targetA: "UNIT_TARGET_ENEMY",
                value: -Math.abs(numberOr(values.percent, 50)),
                mechanic: "SNARED",
            });
            return ir;
        },
    },
    {
        id: "control",
        label: "Контроль (оглушение, страх и т.п.)",
        hint: "Лишает цель возможности действовать.",
        emoji: "😵",
        defaults: { parent: 853 },
        fields: [
            { name: "control", label: "Тип контроля", type: "select", options: CONTROL_OPTIONS, default: "stun" },
            { name: "duration", label: "Длительность, с", type: "seconds", default: 5, step: 0.5 },
            ...casting({ castTime: 0, cooldown: 30, mana: 50, rangeMax: 20 }),
        ],
        build(entity, values) {
            const ir = applyCasting(base(entity), values);
            const control = CONTROL_OPTIONS.find((option) => option.value === values.control) ?? CONTROL_OPTIONS[0];
            ir.comment = `Рецепт: контроль (${control.label.toLowerCase()})`;
            ir.schoolMask = ["PHYSICAL"];
            ir.durationMs = Math.round(numberOr(values.duration, 5) * 1000);
            ir.attributes.push("IS_NEGATIVE");
            ir.effects.push({
                comment: control.label,
                type: "APPLY_AURA",
                aura: control.aura,
                targetA: "UNIT_TARGET_ENEMY",
                mechanic: control.mechanic,
            });
            return ir;
        },
    },
    {
        id: "passive-buff",
        label: "Постоянная пассивка",
        hint: "Всегда активна: даёт бонус, пока изучена.",
        emoji: "📘",
        defaults: { parent: 0 },
        fields: [
            { name: "aura", label: "Эффект", type: "aura", default: "MOD_DAMAGE_PERCENT_DONE" },
            { name: "amount", label: "Величина", type: "number", default: 5 },
            { name: "schools", label: "Школы (для эффектов со школой)", type: "schoolMask", default: ["PHYSICAL", "HOLY", "FIRE", "NATURE", "FROST", "SHADOW", "ARCANE"] },
            { name: "stat", label: "Характеристика (для эффектов с характеристикой)", type: "select", options: STAT_OPTIONS, default: "STRENGTH" },
        ],
        build(entity, values) {
            const ir = base(entity);
            ir.comment = "Рецепт: постоянная пассивная способность";
            ir.schoolMask = ["PHYSICAL"];
            ir.durationMs = -1;
            ir.attributes.push("IS_PASSIVE", "IS_HIDDEN_IN_SPELLBOOK");
            ir.effects.push({
                comment: "Постоянный эффект",
                type: "APPLY_AURA",
                aura: values.aura,
                targetA: "UNIT_CASTER",
                value: numberOr(values.amount, 0),
                fields: { School: values.schools, Schools: values.schools, Stat: values.stat },
                fieldsOptional: true,
            });
            return ir;
        },
    },
    {
        id: "proc",
        label: "Пассивка с проком",
        hint: "Пока изучена, с шансом применяет другое заклинание.",
        emoji: "⚡",
        defaults: { parent: 0 },
        fields: [
            { name: "trigger", label: "Когда срабатывает", type: "select", options: PROC_TRIGGERS, default: "melee" },
            { name: "chance", label: "Шанс срабатывания, %", type: "number", default: 10, min: 1, max: 100 },
            { name: "triggered", label: "Какое заклинание применить", type: "spell", required: true },
            { name: "cooldownSeconds", label: "Внутренняя перезарядка, с", type: "seconds", default: 0, step: 1 },
            { name: "onlyCrit", label: "Только при критическом ударе", type: "bool", default: false },
        ],
        build(entity, values) {
            const ir = base(entity);
            ir.comment = "Рецепт: пассивная способность с проком";
            ir.schoolMask = ["PHYSICAL"];
            ir.durationMs = -1;
            ir.attributes.push("IS_PASSIVE", "IS_HIDDEN_IN_SPELLBOOK");
            const trigger = PROC_TRIGGERS.find((option) => option.value === values.trigger) ?? PROC_TRIGGERS[0];
            ir.effects.push({
                comment: "Прок применяет выбранное заклинание",
                type: "APPLY_AURA",
                aura: "PROC_TRIGGER_SPELL",
                targetA: "UNIT_CASTER",
                fields: { TriggeredSpell: refOr(values.triggered, 0) },
            });
            ir.proc = {
                flagNames: trigger.flags,
                chance: numberOr(values.chance, 10),
                cooldownMs: Math.round(numberOr(values.cooldownSeconds, 0) * 1000),
                hitMask: values.onlyCrit ? ["CRITICAL"] : [],
                comment: `Срабатывает: ${trigger.label.toLowerCase()}`,
            };
            return ir;
        },
    },
    {
        id: "summon",
        label: "Призыв существа",
        hint: "Создаёт существо рядом с заклинателем.",
        emoji: "🐾",
        defaults: { parent: 688 },
        fields: [
            // required: без номера существа рецепт печатает MiscValueA.set(0) —
            // код собирается, а в игре не призывается никто.
            { name: "creature", label: "ID существа", type: "number", default: 0, min: 0, required: true, hint: "Entry из creature_template." },
            {
                name: "summonKind",
                label: "Кем призвано существо",
                type: "select",
                options: SUMMON_KIND_OPTIONS,
                default: "temporary",
                hint: "Строка SummonProperties.dbc. Без неё игра не призовёт вообще ничего.",
            },
            { name: "duration", label: "Длительность, с (0 — постоянно)", type: "seconds", default: 60, step: 5 },
            ...casting({ castTime: 2, cooldown: 60, mana: 100, rangeMax: 0 }),
        ],
        build(entity, values) {
            const ir = applyCasting(base(entity), values);
            const kind = SUMMON_KIND_OPTIONS.find((option) => option.value === values.summonKind) ?? SUMMON_KIND_OPTIONS[0];
            ir.comment = `Рецепт: призыв существа (${kind.label.toLowerCase()})`;
            ir.schoolMask = ["SHADOW"];
            const duration = numberOr(values.duration, 0);
            if (duration > 0) ir.durationMs = Math.round(duration * 1000);
            ir.effects.push({
                comment: "Призыв существа",
                type: "SUMMON",
                targetA: "DEST_CASTER",
                // MiscValueA — entry существа, MiscValueB (SummonProperties) — вид призыва.
                miscValueA: refOr(values.creature, 0),
                fields: { SummonProperties: kind.properties },
            });
            return ir;
        },
    },
    {
        id: "teleport",
        label: "Телепорт",
        hint: "Переносит заклинателя в заданную точку карты.",
        emoji: "🌀",
        defaults: { parent: 3561 },
        fields: [
            { name: "map", label: "ID карты", type: "number", default: 0, min: 0 },
            { name: "x", label: "Координата X", type: "number", default: 0 },
            { name: "y", label: "Координата Y", type: "number", default: 0 },
            { name: "z", label: "Координата Z", type: "number", default: 0 },
            { name: "orientation", label: "Поворот (радианы)", type: "number", default: 0 },
            ...casting({ castTime: 10, cooldown: 1800, mana: 100, rangeMax: 0 }),
        ],
        build(entity, values) {
            const ir = applyCasting(base(entity), values);
            ir.comment = "Рецепт: телепорт";
            ir.schoolMask = ["ARCANE"];
            ir.effects.push({
                comment: "Перенос в указанную точку",
                type: "TELEPORT_UNITS",
                targetA: "UNIT_CASTER",
                targetB: "DEST_DB",
                position: {
                    map: numberOr(values.map, 0),
                    x: numberOr(values.x, 0),
                    y: numberOr(values.y, 0),
                    z: numberOr(values.z, 0),
                    orientation: numberOr(values.orientation, 0),
                },
            });
            return ir;
        },
    },
    {
        id: "leech",
        label: "Похищение здоровья",
        hint: "Наносит урон и лечит заклинателя на часть нанесённого.",
        emoji: "🩸",
        defaults: { parent: 689 },
        fields: [
            { name: "school", label: "Школа магии", type: "select", options: SCHOOL_OPTIONS, default: "SHADOW" },
            { name: "damage", label: "Урон", type: "number", default: 100, min: 0 },
            { name: "leechPercent", label: "Сколько урона возвращается здоровьем, %", type: "number", default: 100, min: 0, max: 500 },
            ...casting({ castTime: 0, cooldown: 0, mana: 70, rangeMax: 30 }),
        ],
        build(entity, values) {
            const ir = applyCasting(base(entity), values);
            ir.comment = "Рецепт: похищение здоровья";
            ir.schoolMask = [values.school];
            ir.attributes.push("IS_NEGATIVE");
            ir.effects.push({
                comment: "Урон с возвратом здоровья заклинателю",
                type: "HEALTH_LEECH",
                targetA: "UNIT_TARGET_ENEMY",
                value: numberOr(values.damage, 0),
                multipleValue: numberOr(values.leechPercent, 100) / 100,
            });
            return ir;
        },
    },
    {
        id: "weapon-strike",
        label: "Удар оружием",
        hint: "Приём ближнего боя: урон считается от оружия.",
        emoji: "🗡️",
        defaults: { parent: 1464 },
        fields: [
            { name: "percent", label: "Урон, % от обычного удара", type: "number", default: 120, min: 1, max: 1000 },
            { name: "bonus", label: "Дополнительный плоский урон", type: "number", default: 0, min: 0 },
            ...casting({ castTime: 0, cooldown: 6, mana: 0, rangeMax: 5 }),
        ],
        build(entity, values) {
            const ir = applyCasting(base(entity), values);
            ir.comment = "Рецепт: удар оружием";
            ir.schoolMask = ["PHYSICAL"];
            ir.attributes.push("IS_ABILITY");
            ir.effects.push({
                comment: "Урон от оружия",
                type: "WEAPON_PERCENT_DAMAGE",
                targetA: "UNIT_TARGET_ENEMY",
                value: numberOr(values.percent, 100),
            });
            if (numberOr(values.bonus, 0) > 0) {
                ir.effects.push({
                    comment: "Добавка к урону оружия",
                    type: "WEAPON_DAMAGE",
                    targetA: "UNIT_TARGET_ENEMY",
                    value: numberOr(values.bonus, 0),
                });
            }
            return ir;
        },
    },
    {
        id: "restore-power",
        label: "Восстановление ресурса",
        hint: "Возвращает ману, ярость или энергию.",
        emoji: "🔵",
        defaults: { parent: 2687 },
        fields: [
            {
                name: "power",
                label: "Что восстановить",
                type: "select",
                default: "MANA",
                options: [
                    { value: "MANA", label: "Мана" },
                    { value: "RAGE", label: "Ярость" },
                    { value: "ENERGY", label: "Энергия" },
                    { value: "RUNIC_POWER", label: "Рунная сила" },
                ],
            },
            { name: "amount", label: "Сколько восстановить", type: "number", default: 300, min: 1 },
            { name: "self", label: "Только на себя", type: "bool", default: true },
            ...casting({ castTime: 0, cooldown: 120, mana: 0, rangeMax: 30 }),
        ],
        build(entity, values) {
            const ir = applyCasting(base(entity), values);
            ir.comment = "Рецепт: восстановление ресурса";
            ir.schoolMask = ["PHYSICAL"];
            ir.effects.push({
                comment: "Восстановление ресурса",
                type: "ENERGIZE",
                targetA: values.self ? "UNIT_CASTER" : "UNIT_TARGET_ALLY",
                value: numberOr(values.amount, 0),
                fields: { PowerType: values.power },
            });
            return ir;
        },
    },
    {
        id: "thorns",
        label: "Шипы (ответный урон)",
        hint: "Пока действует, бьёт в ответ всем, кто атакует в ближнем бою.",
        emoji: "🌵",
        defaults: { parent: 467 },
        fields: [
            { name: "damage", label: "Урон за каждый полученный удар", type: "number", default: 25, min: 1 },
            { name: "school", label: "Школа ответного урона", type: "select", options: SCHOOL_OPTIONS, default: "NATURE" },
            { name: "duration", label: "Длительность, с", type: "seconds", default: 600, step: 30 },
            { name: "self", label: "Только на себя", type: "bool", default: false },
            ...casting({ castTime: 0, cooldown: 0, mana: 80, rangeMax: 30 }),
        ],
        build(entity, values) {
            const ir = applyCasting(base(entity), values);
            ir.comment = "Рецепт: ответный урон атакующим";
            ir.schoolMask = [values.school];
            ir.durationMs = Math.round(numberOr(values.duration, 600) * 1000);
            ir.effects.push({
                comment: "Ответный урон при получении удара",
                type: "APPLY_AURA",
                aura: "DAMAGE_SHIELD",
                targetA: values.self ? "UNIT_CASTER" : "UNIT_TARGET_ALLY",
                value: numberOr(values.damage, 1),
            });
            return ir;
        },
    },
    {
        id: "speed",
        label: "Ускорение бега",
        hint: "Повышает скорость передвижения.",
        emoji: "💨",
        defaults: { parent: 2983 },
        fields: [
            { name: "percent", label: "Прибавка к скорости, %", type: "number", default: 40, min: 1, max: 300 },
            { name: "inCombat", label: "Работает и в бою", type: "bool", default: true },
            { name: "duration", label: "Длительность, с", type: "seconds", default: 15, step: 1 },
            ...casting({ castTime: 0, cooldown: 180, mana: 0, rangeMax: 0 }),
        ],
        build(entity, values) {
            const ir = applyCasting(base(entity), values);
            ir.comment = "Рецепт: ускорение бега";
            ir.schoolMask = ["PHYSICAL"];
            ir.durationMs = Math.round(numberOr(values.duration, 15) * 1000);
            ir.effects.push({
                comment: "Повышение скорости передвижения",
                type: "APPLY_AURA",
                aura: values.inCombat ? "MOD_SPEED_ALWAYS" : "MOD_INCREASE_SPEED",
                targetA: "UNIT_CASTER",
                value: numberOr(values.percent, 40),
            });
            return ir;
        },
    },
    {
        id: "haste",
        label: "Ускорение атак и заклинаний",
        hint: "Классический бафф скорости — как Жажда крови.",
        emoji: "⚡",
        defaults: { parent: 2825 },
        fields: [
            { name: "percent", label: "Ускорение, %", type: "number", default: 30, min: 1, max: 300 },
            { name: "melee", label: "Ускорять физические атаки", type: "bool", default: true },
            { name: "casting", label: "Ускорять сотворение заклинаний", type: "bool", default: true },
            { name: "duration", label: "Длительность, с", type: "seconds", default: 40, step: 5 },
            { name: "party", label: "Действует на всю группу рядом", type: "bool", default: false },
            ...casting({ castTime: 0, cooldown: 300, mana: 100, rangeMax: 30 }),
        ],
        build(entity, values) {
            const ir = applyCasting(base(entity), values);
            ir.comment = "Рецепт: ускорение атак и заклинаний";
            ir.schoolMask = ["NATURE"];
            ir.durationMs = Math.round(numberOr(values.duration, 40) * 1000);
            const type = values.party ? "APPLY_AREA_AURA_PARTY" : "APPLY_AURA";
            const target = values.party ? "UNIT_CASTER_AREA_PARTY" : "UNIT_TARGET_ALLY";
            if (values.melee) {
                ir.effects.push({
                    comment: "Ускорение физических атак",
                    type,
                    aura: "MOD_MELEE_RANGED_HASTE",
                    targetA: target,
                    value: numberOr(values.percent, 30),
                    radius: values.party ? 40 : undefined,
                });
            }
            if (values.casting) {
                ir.effects.push({
                    comment: "Ускорение сотворения заклинаний",
                    type,
                    aura: "MOD_CASTING_SPEED_NOT_STACK",
                    targetA: target,
                    value: numberOr(values.percent, 30),
                    radius: values.party ? 40 : undefined,
                });
            }
            return ir;
        },
    },
    {
        id: "group-buff",
        label: "Бафф на всю группу",
        hint: "Любой выбранный эффект действует на группу рядом.",
        emoji: "👥",
        defaults: { parent: 1126 },
        fields: [
            { name: "aura", label: "Какой эффект дать", type: "aura", default: "MOD_TOTAL_STAT_PERCENTAGE" },
            { name: "amount", label: "Величина", type: "number", default: 5 },
            { name: "radius", label: "Радиус действия, м", type: "number", default: 40, min: 5, max: 100 },
            { name: "duration", label: "Длительность, с (0 — постоянно)", type: "seconds", default: 1800, step: 60 },
            { name: "stat", label: "Характеристика (если эффект её требует)", type: "select", options: STAT_OPTIONS, default: "ALL" },
            { name: "schools", label: "Школы (если эффект их требует)", type: "schoolMask", default: ["PHYSICAL", "HOLY", "FIRE", "NATURE", "FROST", "SHADOW", "ARCANE"] },
            ...casting({ castTime: 0, cooldown: 0, mana: 100, rangeMax: 0 }),
        ],
        build(entity, values) {
            const ir = applyCasting(base(entity), values);
            ir.comment = "Рецепт: групповой бафф";
            ir.schoolMask = ["HOLY"];
            const duration = numberOr(values.duration, 0);
            ir.durationMs = duration > 0 ? Math.round(duration * 1000) : -1;
            ir.effects.push({
                comment: "Эффект для всей группы рядом",
                type: "APPLY_AREA_AURA_PARTY",
                aura: values.aura,
                targetA: "UNIT_CASTER_AREA_PARTY",
                radius: numberOr(values.radius, 40),
                value: numberOr(values.amount, 0),
                fields: { Stat: values.stat, School: values.schools, Schools: values.schools },
                fieldsOptional: true,
            });
            return ir;
        },
    },
    {
        id: "dispel",
        label: "Рассеивание эффектов",
        hint: "Снимает магию, яд, болезнь или проклятие.",
        emoji: "✨",
        defaults: { parent: 527 },
        fields: [
            { name: "dispelType", label: "Что снимать", type: "enumOne", enumName: "DispelType", default: "DISPEL_MAGIC" },
            { name: "count", label: "Сколько эффектов снять", type: "number", default: 1, min: 1, max: 10 },
            { name: "enemy", label: "Снимать с врага (иначе с союзника)", type: "bool", default: false },
            ...casting({ castTime: 0, cooldown: 8, mana: 60, rangeMax: 30 }),
        ],
        build(entity, values) {
            const ir = applyCasting(base(entity), values);
            ir.comment = "Рецепт: рассеивание";
            ir.schoolMask = ["HOLY"];
            ir.effects.push({
                comment: "Снятие эффектов",
                type: "DISPEL",
                targetA: values.enemy ? "UNIT_TARGET_ENEMY" : "UNIT_TARGET_ALLY",
                value: numberOr(values.count, 1),
                fields: { DispelType: values.dispelType },
            });
            return ir;
        },
    },
    {
        id: "interrupt",
        label: "Прерывание заклинания",
        hint: "Сбивает каст и закрывает школу магии.",
        emoji: "🚫",
        defaults: { parent: 6552 },
        fields: [
            { name: "lockSeconds", label: "На сколько закрыть школу, с", type: "seconds", default: 4, step: 1 },
            ...casting({ castTime: 0, cooldown: 10, mana: 0, rangeMax: 5 }),
        ],
        build(entity, values) {
            const ir = applyCasting(base(entity), values);
            ir.comment = "Рецепт: прерывание";
            ir.schoolMask = ["PHYSICAL"];
            ir.durationMs = Math.round(numberOr(values.lockSeconds, 4) * 1000);
            ir.attributes.push("IS_ABILITY");
            ir.effects.push({
                comment: "Прерывание применяемого заклинания",
                type: "INTERRUPT_CAST",
                targetA: "UNIT_TARGET_ENEMY",
            });
            return ir;
        },
    },
    {
        id: "taunt",
        label: "Провокация",
        hint: "Заставляет существо атаковать заклинателя.",
        emoji: "🛡️",
        defaults: { parent: 355 },
        fields: [
            { name: "threatBonus", label: "Дополнительная угроза", type: "number", default: 0, min: 0 },
            ...casting({ castTime: 0, cooldown: 8, mana: 0, rangeMax: 30 }),
        ],
        build(entity, values) {
            const ir = applyCasting(base(entity), values);
            ir.comment = "Рецепт: провокация";
            ir.schoolMask = ["PHYSICAL"];
            ir.attributes.push("IS_ABILITY");
            ir.effects.push({ comment: "Провокация", type: "ATTACK_ME", targetA: "UNIT_TARGET_ENEMY" });
            if (numberOr(values.threatBonus, 0) > 0) {
                ir.effects.push({
                    comment: "Дополнительная угроза",
                    type: "THREAT",
                    targetA: "UNIT_TARGET_ENEMY",
                    value: numberOr(values.threatBonus, 0),
                });
            }
            return ir;
        },
    },
    {
        id: "knockback",
        label: "Отбрасывание",
        hint: "Отшвыривает противников от заклинателя.",
        emoji: "💥",
        defaults: { parent: 6360 },
        fields: [
            {
                name: "force",
                label: "Сила отбрасывания (в стороны)",
                type: "number",
                default: 200,
                min: 0,
                max: 1000,
                hint: "Скорость полёта в единицах DBC: ядро делит её на 10, поэтому 200 ≈ 20 м/с. Ноль — цель никуда не полетит.",
            },
            {
                name: "height",
                label: "Подброс вверх",
                type: "number",
                default: 15,
                min: 0,
                max: 500,
                hint: "Тоже в единицах DBC: 15 ≈ 1,5 м/с вверх. Ноль — цель поедет по земле.",
            },
            { name: "radius", label: "Радиус, м", type: "number", default: 8, min: 1, max: 60 },
            { name: "damage", label: "Заодно наносит урон", type: "number", default: 0, min: 0 },
            ...casting({ castTime: 0, cooldown: 30, mana: 40, rangeMax: 0 }),
        ],
        build(entity, values) {
            const ir = applyCasting(base(entity), values);
            ir.comment = "Рецепт: отбрасывание";
            ir.schoolMask = ["PHYSICAL"];
            // У шаблона Knockback две независимые составляющие: KnockbackAmount (MiscValueA) —
            // скорость в стороны, HeightBase (базовые очки) — вверх. Одна вертикальная
            // составляющая никого никуда не отбрасывает, поэтому пишем обе.
            ir.effects.push({
                comment: "Отбрасывание врагов вокруг",
                type: "KNOCK_BACK",
                targetA: "UNIT_SRC_AREA_ENEMY",
                radius: numberOr(values.radius, 8),
                fields: {
                    KnockbackAmount: Math.max(0, numberOr(values.force, 200)),
                    HeightBase: Math.max(0, numberOr(values.height, 15)),
                },
            });
            if (numberOr(values.damage, 0) > 0) {
                ir.effects.push({
                    comment: "Урон при отбрасывании",
                    type: "SCHOOL_DAMAGE",
                    targetA: "UNIT_SRC_AREA_ENEMY",
                    radius: numberOr(values.radius, 8),
                    value: numberOr(values.damage, 0),
                });
            }
            return ir;
        },
    },
    {
        id: "charge",
        label: "Рывок к цели",
        hint: "Мгновенно сближает с противником.",
        emoji: "🏃",
        defaults: { parent: 100 },
        fields: [
            { name: "stunSeconds", label: "Оглушить цель на, с (0 — не оглушать)", type: "seconds", default: 1, step: 0.5 },
            { name: "damage", label: "Урон при рывке", type: "number", default: 0, min: 0 },
            ...casting({ castTime: 0, cooldown: 15, mana: 0, rangeMax: 25 }),
        ],
        build(entity, values) {
            const ir = applyCasting(base(entity), values);
            ir.comment = "Рецепт: рывок к цели";
            ir.schoolMask = ["PHYSICAL"];
            ir.attributes.push("IS_ABILITY");
            ir.range = { min: 8, max: numberOr(values.rangeMax, 25) };
            ir.effects.push({ comment: "Сближение с целью", type: "CHARGE", targetA: "UNIT_TARGET_ENEMY" });
            if (numberOr(values.damage, 0) > 0) {
                ir.effects.push({
                    comment: "Урон при столкновении",
                    type: "SCHOOL_DAMAGE",
                    targetA: "UNIT_TARGET_ENEMY",
                    value: numberOr(values.damage, 0),
                });
            }
            if (numberOr(values.stunSeconds, 0) > 0) {
                ir.durationMs = Math.round(values.stunSeconds * 1000);
                ir.effects.push({
                    comment: "Короткое оглушение",
                    type: "APPLY_AURA",
                    aura: "MOD_STUN",
                    targetA: "UNIT_TARGET_ENEMY",
                    mechanic: "STUNNED",
                });
            }
            return ir;
        },
    },
    {
        id: "transform",
        label: "Превращение",
        hint: "Меняет облик цели на выбранное существо.",
        emoji: "🐸",
        defaults: { parent: 118 },
        fields: [
            { name: "creature", label: "В кого превращать", type: "creature", required: true },
            { name: "duration", label: "Длительность, с", type: "seconds", default: 30, step: 5 },
            { name: "self", label: "Превращать себя", type: "bool", default: false },
            { name: "helpless", label: "Цель не может действовать (как «Овца»)", type: "bool", default: false },
            ...casting({ castTime: 1.5, cooldown: 0, mana: 60, rangeMax: 30 }),
        ],
        build(entity, values) {
            const ir = applyCasting(base(entity), values);
            ir.comment = "Рецепт: превращение";
            ir.schoolMask = ["ARCANE"];
            ir.durationMs = Math.round(numberOr(values.duration, 30) * 1000);
            const target = values.self ? "UNIT_CASTER" : "UNIT_TARGET_ENEMY";
            ir.effects.push({
                comment: "Смена облика",
                type: "APPLY_AURA",
                aura: "TRANSFORM",
                targetA: target,
                // Шаблон Transform кладёт существо в MiscValueA; локальную ссылку
                // генератор напечатает как NPC_X.ID, поэтому берём refOr, а не numberOr.
                miscValueA: refOr(values.creature, 0),
                mechanic: values.helpless ? "POLYMORPHED" : undefined,
            });
            if (values.helpless) {
                ir.attributes.push("IS_NEGATIVE");
                ir.effects.push({
                    comment: "Цель теряет управление",
                    type: "APPLY_AURA",
                    aura: "MOD_CONFUSE",
                    targetA: target,
                });
            }
            return ir;
        },
    },
    {
        id: "mount",
        label: "Ездовое животное",
        hint: "Сажает игрока на транспорт.",
        emoji: "🐎",
        defaults: { parent: 458 },
        fields: [
            { name: "creature", label: "Модель транспорта (существо)", type: "creature", required: true },
            { name: "speed", label: "Прибавка к скорости, %", type: "number", default: 60, min: 0, max: 400 },
            { name: "flying", label: "Летающий транспорт", type: "bool", default: false },
            ...casting({ castTime: 3, cooldown: 0, mana: 0, rangeMax: 0 }),
        ],
        build(entity, values) {
            const ir = applyCasting(base(entity), values);
            ir.comment = "Рецепт: ездовое животное";
            ir.schoolMask = ["PHYSICAL"];
            ir.durationMs = -1;
            ir.effects.push({
                comment: "Посадка на транспорт",
                type: "APPLY_AURA",
                aura: "MOUNTED",
                targetA: "UNIT_CASTER",
                // Шаблон Mounted тоже хранит существо в MiscValueA — ссылка на своё существо не теряется.
                miscValueA: refOr(values.creature, 0),
            });
            ir.effects.push({
                comment: "Скорость передвижения верхом",
                type: "APPLY_AURA",
                aura: values.flying ? "MOD_INCREASE_FLIGHT_SPEED" : "MOD_INCREASE_MOUNTED_SPEED",
                targetA: "UNIT_CASTER",
                value: numberOr(values.speed, 60),
            });
            return ir;
        },
    },
    {
        id: "create-item",
        label: "Создание предмета",
        hint: "Кладёт предмет в сумку — основа для рецептов и вызова еды.",
        emoji: "📦",
        defaults: { parent: 587 },
        fields: [
            { name: "item", label: "Какой предмет создать", type: "item", required: true },
            { name: "count", label: "Сколько штук", type: "number", default: 1, min: 1, max: 100 },
            ...casting({ castTime: 3, cooldown: 0, mana: 50, rangeMax: 0 }),
        ],
        build(entity, values) {
            const ir = applyCasting(base(entity), values);
            ir.comment = "Рецепт: создание предмета";
            ir.schoolMask = ["ARCANE"];
            ir.effects.push({
                comment: "Создание предмета в сумке",
                type: "CREATE_ITEM",
                targetA: "UNIT_CASTER",
                fields: { Item: refOr(values.item, 0), ItemCount: numberOr(values.count, 1) },
            });
            return ir;
        },
    },
    {
        id: "learn",
        label: "Обучение заклинанию",
        hint: "Навсегда даёт игроку другое заклинание.",
        emoji: "📖",
        defaults: { parent: 0 },
        fields: [
            { name: "spell", label: "Чему обучить", type: "spell", required: true },
            ...casting({ castTime: 0, cooldown: 0, mana: 0, rangeMax: 0 }),
        ],
        build(entity, values) {
            const ir = applyCasting(base(entity), values);
            ir.comment = "Рецепт: обучение заклинанию";
            ir.schoolMask = ["PHYSICAL"];
            ir.effects.push({
                comment: "Изучение заклинания",
                type: "LEARN_SPELL",
                targetA: "UNIT_CASTER",
                fields: { LearntSpell: refOr(values.spell, 0) },
            });
            return ir;
        },
    },
    {
        id: "place-object",
        label: "Установка объекта в мире",
        hint: "Ставит сундук, знамя, портал или костёр на землю.",
        emoji: "🏕️",
        defaults: { parent: 0 },
        fields: [
            { name: "gameobject", label: "Какой объект поставить", type: "gameobject", required: true },
            { name: "duration", label: "Сколько простоит, с", type: "seconds", default: 120, step: 10 },
            { name: "atTarget", label: "Ставить в выбранную точку земли", type: "bool", default: false },
            ...casting({ castTime: 1, cooldown: 30, mana: 0, rangeMax: 0 }),
        ],
        build(entity, values) {
            const ir = applyCasting(base(entity), values);
            ir.comment = "Рецепт: установка игрового объекта";
            ir.schoolMask = ["PHYSICAL"];
            ir.durationMs = Math.round(numberOr(values.duration, 120) * 1000);
            ir.effects.push({
                comment: "Появление объекта в мире",
                type: "TRANS_DOOR",
                targetA: values.atTarget ? "DEST_DEST" : "DEST_CASTER",
                fields: { GOTemplate: refOr(values.gameobject, 0) },
            });
            return ir;
        },
    },
    {
        id: "resurrect",
        label: "Воскрешение",
        hint: "Поднимает погибшего союзника.",
        emoji: "🕊️",
        defaults: { parent: 2006 },
        fields: [
            { name: "healthPercent", label: "Здоровья после воскрешения, %", type: "number", default: 35, min: 1, max: 100 },
            { name: "manaPercent", label: "Маны после воскрешения, %", type: "number", default: 35, min: 0, max: 100 },
            ...casting({ castTime: 10, cooldown: 0, mana: 300, rangeMax: 30 }),
        ],
        build(entity, values) {
            const ir = applyCasting(base(entity), values);
            ir.comment = "Рецепт: воскрешение";
            ir.schoolMask = ["HOLY"];
            ir.attributes.push("CAN_TARGET_DEAD");
            ir.effects.push({
                comment: "Предложение воскрешения",
                type: "RESURRECT",
                targetA: "UNIT_TARGET_ALLY",
                value: numberOr(values.healthPercent, 35),
                miscValueA: numberOr(values.manaPercent, 35),
            });
            return ir;
        },
    },
    {
        id: "immunity",
        label: "Неуязвимость",
        hint: "Полная защита от школы магии или от урона.",
        emoji: "🔰",
        defaults: { parent: 642 },
        fields: [
            {
                name: "mode",
                label: "От чего защищает",
                type: "select",
                default: "school",
                options: [
                    { value: "school", label: "От выбранной школы магии" },
                    { value: "damage", label: "От любого урона" },
                    { value: "unattackable", label: "Нельзя выбрать целью" },
                ],
            },
            { name: "school", label: "Школа магии", type: "select", options: SCHOOL_OPTIONS, default: "HOLY" },
            { name: "duration", label: "Длительность, с", type: "seconds", default: 8, step: 1 },
            ...casting({ castTime: 0, cooldown: 300, mana: 30, rangeMax: 0 }),
        ],
        build(entity, values) {
            const ir = applyCasting(base(entity), values);
            ir.comment = "Рецепт: неуязвимость";
            ir.schoolMask = ["HOLY"];
            ir.durationMs = Math.round(numberOr(values.duration, 8) * 1000);
            const aura =
                values.mode === "damage" ? "DAMAGE_IMMUNITY" : values.mode === "unattackable" ? "MOD_UNATTACKABLE" : "SCHOOL_IMMUNITY";
            // Обе неуязвимости читают у ядра одно и то же поле MiscValueA как маску школ
            // (ApplySpellImmune с IMMUNITY_SCHOOL и IMMUNITY_DAMAGE). У шаблона
            // SchoolImmunity для него есть удобная маска Schools, у DamageImmunity полей нет
            // вовсе — там маску приходится писать числом. Без маски аура ни от чего не спасает.
            const effect = {
                comment: "Защита от урона",
                type: "APPLY_AURA",
                aura,
                targetA: "UNIT_CASTER",
            };
            if (aura === "SCHOOL_IMMUNITY") {
                // В перечислении SchoolMask у tswow PHYSICAL = 0, поэтому «физическую» маску
                // приходится писать числом: через Schools получилась бы пустая маска.
                if (values.school === "PHYSICAL") effect.miscValueA = SCHOOL_MASK_BITS.PHYSICAL;
                else effect.fields = { Schools: [values.school] };
            }
            if (aura === "DAMAGE_IMMUNITY") effect.miscValueA = ALL_SCHOOLS_MASK;
            ir.effects.push(effect);
            return ir;
        },
    },
    {
        id: "stealth",
        label: "Незаметность или невидимость",
        hint: "Скрывает персонажа от чужих глаз.",
        emoji: "🥷",
        defaults: { parent: 1784 },
        fields: [
            {
                name: "mode",
                label: "Вид скрытности",
                type: "select",
                default: "stealth",
                options: [
                    { value: "stealth", label: "Незаметность (снимается при атаке)" },
                    { value: "invisibility", label: "Невидимость" },
                ],
            },
            { name: "power", label: "Сила скрытности", type: "number", default: 250, min: 1 },
            { name: "slow", label: "Замедление при скрытности, %", type: "number", default: 0, min: 0, max: 90 },
            { name: "duration", label: "Длительность, с (0 — постоянно)", type: "seconds", default: 0, step: 5 },
            ...casting({ castTime: 0, cooldown: 10, mana: 0, rangeMax: 0 }),
        ],
        build(entity, values) {
            const ir = applyCasting(base(entity), values);
            ir.comment = "Рецепт: скрытность";
            ir.schoolMask = ["PHYSICAL"];
            const duration = numberOr(values.duration, 0);
            ir.durationMs = duration > 0 ? Math.round(duration * 1000) : -1;
            ir.effects.push({
                comment: "Скрытность",
                type: "APPLY_AURA",
                aura: values.mode === "invisibility" ? "MOD_INVISIBILITY" : "MOD_STEALTH",
                targetA: "UNIT_CASTER",
                value: numberOr(values.power, 250),
            });
            if (numberOr(values.slow, 0) > 0) {
                ir.effects.push({
                    comment: "Замедление во время скрытности",
                    type: "APPLY_AURA",
                    aura: "MOD_DECREASE_SPEED",
                    targetA: "UNIT_CASTER",
                    value: -Math.abs(numberOr(values.slow, 0)),
                });
            }
            return ir;
        },
    },
    {
        id: "custom",
        label: "Экспертный режим",
        hint: "Полный доступ: любые эффекты, ауры и параметры.",
        emoji: "🛠️",
        expert: true,
        defaults: { parent: 0 },
        fields: [
            { name: "schools", label: "Школа магии заклинания", type: "schoolMask", default: ["PHYSICAL"] },
            { name: "castTime", label: "Время сотворения", type: "seconds", default: 0, step: 0.1 },
            { name: "cooldown", label: "Перезарядка", type: "seconds", default: 0, step: 0.5 },
            { name: "gcd", label: "Глобальная перезарядка", type: "seconds", default: 1.5, step: 0.5 },
            { name: "mana", label: "Стоимость маны", type: "number", default: 0, min: 0 },
            { name: "manaPercent", label: "Стоимость, % от максимума", type: "number", default: 0, min: 0, max: 100 },
            { name: "rangeMin", label: "Минимальная дальность, м", type: "number", default: 0, min: 0 },
            { name: "rangeMax", label: "Максимальная дальность, м", type: "number", default: 30, min: 0 },
            { name: "duration", label: "Длительность, с (-1 — постоянно)", type: "seconds", default: 0, step: 1 },
            { name: "stacks", label: "Максимум стаков", type: "number", default: 0, min: 0 },
            { name: "maxTargets", label: "Максимум целей", type: "number", default: 0, min: 0 },
            { name: "level", label: "Требуемый уровень", type: "number", default: 1, min: 1, max: 80 },
            { name: "dispelType", label: "Тип рассеивания", type: "enumOne", enumName: "DispelType", default: "DISPEL_NONE" },
            { name: "attributes", label: "Флаги заклинания", type: "attributes", default: [] },
            { name: "effects", label: "Эффекты", type: "effects", default: [] },
        ],
        build(entity, values) {
            const ir = base(entity);
            ir.comment = "Экспертный режим: эффекты заданы вручную";
            ir.schoolMask = values.schools?.length ? values.schools : ["PHYSICAL"];
            ir.castTimeMs = Math.round(numberOr(values.castTime, 0) * 1000);
            if (numberOr(values.cooldown, 0) > 0) ir.cooldownMs = Math.round(values.cooldown * 1000);
            if (numberOr(values.gcd, 0) > 0) ir.gcdMs = Math.round(values.gcd * 1000);
            if (numberOr(values.mana, 0) > 0 || numberOr(values.manaPercent, 0) > 0) {
                ir.power = {
                    type: "MANA",
                    costBase: numberOr(values.mana, 0),
                    costPercent: numberOr(values.manaPercent, 0),
                };
            }
            if (numberOr(values.rangeMax, 0) > 0) {
                ir.range = { min: numberOr(values.rangeMin, 0), max: numberOr(values.rangeMax, 0) };
            }
            const duration = numberOr(values.duration, 0);
            if (duration !== 0) ir.durationMs = duration < 0 ? -1 : Math.round(duration * 1000);
            if (numberOr(values.stacks, 0) > 0) ir.stacks = numberOr(values.stacks, 0);
            if (numberOr(values.maxTargets, 0) > 0) ir.maxTargets = numberOr(values.maxTargets, 0);
            if (numberOr(values.level, 1) > 1) {
                ir.levels = { spell: values.level, base: values.level, max: values.level };
            }
            if (values.dispelType && values.dispelType !== "DISPEL_NONE") ir.dispelType = values.dispelType;
            ir.attributes = Array.isArray(values.attributes) ? [...values.attributes] : [];
            ir.effects = (values.effects ?? []).map((effect) => ({
                // Без своего комментария подпись возьмётся из названия эффекта.
                comment: effect.comment || "",
                type: effect.type,
                aura: effect.aura,
                targetA: effect.targetA,
                targetB: effect.targetB,
                radius: effect.radius,
                value: effect.value,
                mechanic: effect.mechanic,
                miscValueA: effect.miscValueA,
                miscValueB: effect.miscValueB,
                triggerSpell: effect.triggerSpell,
                // Остальные ячейки SpellEffect из раздела «Дополнительно»
                auraPeriod: effect.auraPeriod,
                dieSides: effect.dieSides,
                perLevel: effect.perLevel,
                perCombo: effect.perCombo,
                fields: effect.fields ?? {},
                fieldsOptional: true,
            }));
            if (values.proc?.enabled) {
                const trigger = PROC_TRIGGERS.find((option) => option.value === values.proc.trigger);
                ir.proc = {
                    flagNames: trigger ? trigger.flags : [],
                    chance: numberOr(values.proc.chance, 10),
                    cooldownMs: Math.round(numberOr(values.proc.cooldownSeconds, 0) * 1000),
                    hitMask: values.proc.hitMask ?? [],
                };
            }
            return ir;
        },
    },
];

export function findSpellRecipe(id) {
    return SPELL_RECIPES.find((recipe) => recipe.id === id);
}

/** Полный IR для сущности-заклинания. */
export function buildSpellIR(entity) {
    const recipe = findSpellRecipe(entity.recipe) ?? findSpellRecipe("custom");
    const values = { ...recipeDefaults(recipe), ...(entity.params ?? {}) };
    const ir = recipe.build(entity, values);
    ir.recipeId = recipe.id;
    ir.recipeLabel = recipe.label;
    ir.recipeValues = values;
    if (!ir.parent && recipe.defaults?.parent) ir.parent = recipe.defaults.parent;
    // Внешний вид: номер SpellVisual, взятый у заклинания-образца. Ноль означает
    // «не задан» — тогда вид достаётся от заклинания-основы, как и раньше.
    ir.visual = numberOr(entity.visual, 0);
    // Звуки: номера строк SoundEntries по трём слотам набора визуала.
    const sounds = entity.sounds && typeof entity.sounds === "object" ? entity.sounds : {};
    ir.sounds = {
        cast: numberOr(sounds.cast, 0),
        impact: numberOr(sounds.impact, 0),
        missile: numberOr(sounds.missile, 0),
    };

    // Обучение: автоизучение по уровню, вкладка книги, тренер.
    const learn = entity.learn ?? {};
    const classes = Array.isArray(learn.classes) ? learn.classes : [];
    const races = Array.isArray(learn.races) ? learn.races : [];
    if (numberOr(learn.level, 0) > 0 || numberOr(learn.skillLine, 0) > 0 || hasRef(learn.trainer)) {
        ir.learn = {
            level: numberOr(learn.level, 0),
            classes,
            races,
            skillLine: numberOr(learn.skillLine, 0),
            trainer: refOr(learn.trainer, 0),
            trainerCost: numberOr(learn.trainerCost, 0),
            trainerLevel: numberOr(learn.trainerLevel, 0),
        };
    }

    // Ранги: список {level, scale} — сила в процентах от первого ранга.
    const ranks = (Array.isArray(entity.ranks) ? entity.ranks : [])
        .map((rank) => ({ level: numberOr(rank.level, 0), scale: numberOr(rank.scale, 100), mana: numberOr(rank.mana, 0) }))
        .filter((rank) => rank.scale > 0);
    if (ranks.length > 0) ir.ranks = ranks;
    // Предупреждения рецепта уезжают в комментарий записи: генератор печатает его
    // под заголовком блока, так что молчаливой потери значения не остаётся.
    return withNotes(ir, ir.notes);
}
