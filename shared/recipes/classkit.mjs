// Раздел «Классы и снаряжение»: стартовый набор класса, дерево талантов,
// точки сбора для профессии, камни, чары, символы, ездовые.

import { hasRef, numberOr, recipeDefaults, refOr } from "./common.mjs";
import { TALENT_COLUMNS, TALENT_MAX_ROWS } from "../talents.mjs";

export const CLASS_OPTIONS = [
    { value: 1, key: "WARRIOR", label: "Воин" },
    { value: 2, key: "PALADIN", label: "Паладин" },
    { value: 3, key: "HUNTER", label: "Охотник" },
    { value: 4, key: "ROGUE", label: "Разбойник" },
    { value: 5, key: "PRIEST", label: "Жрец" },
    { value: 6, key: "DEATH_KNIGHT", label: "Рыцарь смерти" },
    { value: 7, key: "SHAMAN", label: "Шаман" },
    { value: 8, key: "MAGE", label: "Маг" },
    { value: 9, key: "WARLOCK", label: "Чернокнижник" },
    { value: 11, key: "DRUID", label: "Друид" },
];

const GEM_COLORS = [
    { value: "RED", label: "Красный" },
    { value: "YELLOW", label: "Жёлтый" },
    { value: "BLUE", label: "Синий" },
    { value: "ORANGE", label: "Оранжевый" },
    { value: "PURPLE", label: "Фиолетовый" },
    { value: "GREEN", label: "Зелёный" },
    { value: "PRISMATIC", label: "Радужный (в любое гнездо)" },
    { value: "META", label: "Мета" },
];

const ENCHANT_STATS = [
    { value: "STRENGTH", label: "Сила" },
    { value: "AGILITY", label: "Ловкость" },
    { value: "STAMINA", label: "Выносливость" },
    { value: "INTELLECT", label: "Интеллект" },
    { value: "SPIRIT", label: "Дух" },
    { value: "HEALTH", label: "Здоровье" },
    { value: "MANA", label: "Мана" },
    { value: "MELEE_HIT", label: "Меткость (ближний бой)" },
    { value: "SPELL_HIT", label: "Меткость заклинаний" },
    { value: "DODGE_RATING", label: "Уклонение" },
    { value: "PARRY_RATING", label: "Парирование" },
    { value: "DEFENSE_RATING", label: "Защита" },
];

/**
 * Куда класть свои таланты. У класса не может быть больше трёх веток: в окне
 * талантов клиента ровно три кнопки вкладок, и четвёртая ветка встречает игрока
 * ошибкой PanelTemplates_UpdateTabs (индексируется несуществующая кнопка).
 */
const TALENT_PLACEMENTS = [
    { value: "extend", label: "Добавить в существующую ветку класса" },
    { value: "replace", label: "Занять существующую ветку: своё имя, иконка и таланты вместо штатных" },
    { value: "new", label: "Создать новую ветку (только если у класса меньше трёх)" },
];

/** Стандартные типы замков для точек сбора (LockType.dbc). */
const GATHER_LOCKS = [
    { value: 2, label: "Травничество" },
    { value: 3, label: "Горное дело" },
    { value: 1, label: "Взлом (замок)" },
];

export const CLASSKIT_COMMON_FIELDS = [{ name: "name", label: "Название (для списка в студии)", type: "loc", required: true }];

export const CLASSKIT_RECIPES = [
    {
        id: "start-kit",
        label: "Стартовый набор класса",
        hint: "Что получает новый персонаж этого класса: предметы в сумке и заклинания на первом уровне.",
        emoji: "🎒",
        fields: [
            { name: "cls", label: "Класс", type: "select", options: CLASS_OPTIONS, default: 1 },
            { name: "races", label: "Расы (пусто — все)", type: "enumMask", enumName: "RaceMask", default: [] },
            { name: "items", label: "Предметы в сумке при создании", type: "itemList", default: [] },
            { name: "gear", label: "Надетые вещи при создании", type: "gearList", default: [] },
            { name: "spells", label: "Заклинания на 1-м уровне", type: "spellList", default: [] },
        ],
        build(entity, values) {
            return {
                kind: "classkit",
                mode: "start-kit",
                id: entity.id,
                name: entity.name ?? {},
                comment: "Стартовый набор класса",
                cls: numberOr(values.cls, 1),
                clsKey: CLASS_OPTIONS.find((option) => option.value === numberOr(values.cls, 1))?.key ?? "WARRIOR",
                races: Array.isArray(values.races) ? values.races : [],
                items: (Array.isArray(values.items) ? values.items : []).filter((entry) => hasRef(entry?.item)).map((entry) => ({ item: refOr(entry.item, 0), count: Math.max(1, numberOr(entry.count, 1)) })),
                gear: (Array.isArray(values.gear) ? values.gear : []).filter((entry) => hasRef(entry?.item)).slice(0, 12).map((entry) => ({ item: refOr(entry.item, 0), slot: entry.slot && entry.slot !== "AUTO" ? entry.slot : "" })),
                spells: (Array.isArray(values.spells) ? values.spells : []).filter((entry) => hasRef(entry?.spell)).map((entry) => ({ spell: refOr(entry.spell, 0) })),
            };
        },
    },
    {
        id: "talent-tree",
        label: "Дерево талантов",
        hint: "Своя вкладка талантов для класса: сетка рядов и колонок, до 5 рангов на талант.",
        emoji: "🌳",
        fields: [
            { name: "cls", label: "Класс", type: "select", options: CLASS_OPTIONS, default: 1 },
            {
                name: "placement",
                label: "Куда положить таланты",
                type: "select",
                options: TALENT_PLACEMENTS,
                default: "extend",
                hint: "В клиенте ровно три кнопки вкладок талантов. Четвёртая вкладка у класса ломает окно талантов lua-ошибкой, поэтому по умолчанию таланты добавляются в существующую ветку.",
            },
            { name: "tabIndex", label: "Ветка класса (0 — первая, 1 — вторая, 2 — третья)", type: "number", default: 0, min: 0, max: 2 },
            { name: "icon", label: "Иконка вкладки", type: "icon", default: "" },
            { name: "talents", label: "Таланты", type: "talents", default: [] },
        ],
        build(entity, values) {
            return {
                kind: "classkit",
                mode: "talent-tree",
                id: entity.id,
                name: entity.name ?? {},
                comment: "Дерево талантов",
                cls: numberOr(values.cls, 1),
                placement: TALENT_PLACEMENTS.some((option) => option.value === values.placement) ? values.placement : "extend",
                tabIndex: Math.min(2, Math.max(0, numberOr(values.tabIndex, 0))),
                icon: values.icon ?? "",
                talents: (Array.isArray(values.talents) ? values.talents : [])
                    .filter((talent) => talent && hasRef(talent.spell))
                    .slice(0, 40)
                    // Клетки держим внутри сетки клиента: ряд или колонка за её
                    // пределами — это поток lua-ошибок во вкладке талантов.
                    .map((talent, index) => ({
                        id: `${entity.id}-talent-${index + 1}`,
                        spell: refOr(talent.spell, 0),
                        ranks: Math.min(5, Math.max(1, numberOr(talent.ranks, 1))),
                        row: Math.min(TALENT_MAX_ROWS - 1, Math.max(0, numberOr(talent.row, 0))),
                        column: Math.min(TALENT_COLUMNS - 1, Math.max(0, numberOr(talent.column, 0))),
                        requiresRow: Math.min(TALENT_MAX_ROWS - 1, Math.max(-1, numberOr(talent.requiresRow, -1))),
                        requiresColumn: Math.min(TALENT_COLUMNS - 1, Math.max(-1, numberOr(talent.requiresColumn, -1))),
                        requiresRank: Math.min(5, Math.max(1, numberOr(talent.requiresRank, 1))),
                    })),
            };
        },
    },
    {
        id: "gathering-node",
        label: "Точка сбора для профессии",
        hint: "Руда, трава или сундук с замком: объект в мире, который добывается навыком.",
        emoji: "⛏️",
        fields: [
            { name: "profession", label: "Профессия (номер SkillLine)", type: "localOrNumber", localKind: "profession", default: 186, hint: "186 — горное дело, 182 — травничество, либо своя профессия из модуля." },
            { name: "lockType", label: "Чем добывается", type: "select", options: GATHER_LOCKS, default: 3 },
            { name: "level", label: "Требуемый навык", type: "number", default: 1, min: 1, max: 450 },
            { name: "display", label: "Внешний вид (объект-донор)", type: "gameobjectModel", default: 0 },
            { name: "loot", label: "Что добывается", type: "lootList", default: [] },
            { name: "spawns", label: "Точки в мире", type: "spawns", default: [] },
        ],
        build(entity, values) {
            return {
                kind: "classkit",
                mode: "gathering-node",
                id: entity.id,
                name: entity.name ?? {},
                comment: "Точка сбора",
                profession: refOr(values.profession, 186),
                lockType: numberOr(values.lockType, 3),
                level: numberOr(values.level, 1),
                display: numberOr(values.display, 0),
                loot: (Array.isArray(values.loot) ? values.loot : []).filter((entry) => hasRef(entry?.item)).map((entry) => ({ item: refOr(entry.item, 0), chance: numberOr(entry.chance, 100), min: Math.max(1, numberOr(entry.min, 1)), max: Math.max(1, numberOr(entry.max, 1)), group: Math.max(0, numberOr(entry.group, 0)) })),
                spawns: (Array.isArray(values.spawns) ? values.spawns : []).filter((spawn) => spawn && Number.isFinite(Number(spawn.x))).map((spawn) => ({ map: numberOr(spawn.map, 0), x: numberOr(spawn.x, 0), y: numberOr(spawn.y, 0), z: numberOr(spawn.z, 0), o: numberOr(spawn.o, 0) })),
            };
        },
    },
    {
        id: "gem",
        label: "Камень (самоцвет)",
        hint: "Камень с бонусом к характеристике, который вставляется в гнездо предмета.",
        emoji: "💎",
        fields: [
            { name: "color", label: "Цвет", type: "select", options: GEM_COLORS, default: "RED" },
            { name: "stat", label: "Характеристика", type: "select", options: ENCHANT_STATS, default: "STRENGTH" },
            { name: "amount", label: "Прибавка", type: "number", default: 10, min: 1 },
            { name: "icon", label: "Иконка", type: "icon", default: "INV_Misc_Gem_Ruby_02" },
            { name: "description", label: "Описание", type: "locLong" },
        ],
        build(entity, values) {
            return {
                kind: "classkit",
                mode: "gem",
                id: entity.id,
                name: entity.name ?? {},
                description: values.description ?? {},
                comment: "Камень",
                color: values.color ?? "RED",
                stat: values.stat ?? "STRENGTH",
                amount: numberOr(values.amount, 10),
                icon: values.icon ?? "",
            };
        },
    },
    {
        id: "enchant",
        label: "Чары для предмета",
        hint: "Постоянные чары с бонусом к характеристике или с эффектом-заклинанием.",
        emoji: "✨",
        fields: [
            { name: "stat", label: "Характеристика", type: "select", options: ENCHANT_STATS, default: "AGILITY" },
            { name: "amount", label: "Прибавка", type: "number", default: 15, min: 1 },
            { name: "spell", label: "…или заклинание-эффект пока надето (необязательно)", type: "spell", default: 0 },
        ],
        build(entity, values) {
            return {
                kind: "classkit",
                mode: "enchant",
                id: entity.id,
                name: entity.name ?? {},
                comment: "Чары",
                stat: values.stat ?? "AGILITY",
                amount: numberOr(values.amount, 15),
                spell: refOr(values.spell, 0),
            };
        },
    },
    {
        id: "glyph",
        label: "Символ (глиф)",
        hint: "Символ, который усиливает заклинание класса.",
        emoji: "🔣",
        fields: [
            { name: "spell", label: "Заклинание-эффект символа", type: "spell", required: true },
            { name: "cls", label: "Класс", type: "select", options: CLASS_OPTIONS, default: 8 },
            { name: "major", label: "Большой символ (иначе малый)", type: "bool", default: true },
            { name: "icon", label: "Иконка", type: "icon", default: "INV_Glyph_MajorMage" },
        ],
        build(entity, values) {
            return {
                kind: "classkit",
                mode: "glyph",
                id: entity.id,
                name: entity.name ?? {},
                comment: "Символ",
                spell: refOr(values.spell, 0),
                cls: numberOr(values.cls, 8),
                clsKey: CLASS_OPTIONS.find((option) => option.value === numberOr(values.cls, 8))?.key ?? "MAGE",
                major: values.major !== false,
                icon: values.icon ?? "",
            };
        },
    },
    {
        id: "mount",
        label: "Ездовое животное",
        hint: "Заклинание призыва транспорта и предмет-обучалка к нему.",
        emoji: "🐎",
        fields: [
            { name: "creature", label: "Модель — взять у существа", type: "creature", required: true },
            { name: "speed", label: "Скорость верхом, %", type: "number", default: 100, min: 0, max: 400 },
            { name: "flightSpeed", label: "Скорость полёта, % (0 — не летает)", type: "number", default: 0, min: 0, max: 400 },
            { name: "icon", label: "Иконка", type: "icon", default: "Ability_Mount_RidingHorse" },
            { name: "item", label: "Создать предмет-обучалку", type: "bool", default: true },
        ],
        build(entity, values) {
            return {
                kind: "classkit",
                mode: "mount",
                id: entity.id,
                name: entity.name ?? {},
                comment: "Ездовое животное",
                creature: refOr(values.creature, 0),
                speed: numberOr(values.speed, 100),
                flightSpeed: numberOr(values.flightSpeed, 0),
                icon: values.icon ?? "",
                item: values.item !== false,
            };
        },
    },
];

export function buildClasskitIR(entity) {
    const recipe = CLASSKIT_RECIPES.find((item) => item.id === entity.recipe) ?? CLASSKIT_RECIPES[0];
    const values = { ...recipeDefaults(recipe), ...(entity.params ?? {}) };
    const ir = recipe.build(entity, values);
    ir.recipeId = recipe.id;
    ir.recipeLabel = recipe.label;
    return ir;
}
