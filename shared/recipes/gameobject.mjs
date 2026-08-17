// Рецепты игровых объектов: сундуки, декорации, двери, кликабельные предметы мира.

import { hasRef, numberOr, numberRefOr, recipeDefaults, refOr, withNotes } from "./common.mjs";

export const GAMEOBJECT_COMMON_FIELDS = [
    { name: "name", label: "Название", type: "loc", required: true },
    {
        name: "display",
        label: "Внешний вид",
        type: "gameobjectModel",
        hint: "Выберите существующий объект, чью модель нужно взять.",
    },
    { name: "parent", label: "Объект-основа", type: "gameobject", hint: "Не обязательно: скопирует незаданные свойства." },
];

function base(entity) {
    // notes — предупреждения рецепта; withNotes допишет их в комментарий записи.
    const notes = [];
    return {
        kind: "gameobject",
        id: entity.id,
        // Основа копируется генератором как число (GameObjectTemplates.create(MODULE, id, parent)).
        parent: numberRefOr(entity.parent, 0, notes, "Объект-основа"),
        name: entity.name ?? { ru: "", en: "" },
        display: numberOr(entity.display, 0),
        spawns: [],
        notes,
    };
}

function cleanSpawns(list) {
    return (Array.isArray(list) ? list : [])
        .filter((spawn) => spawn && Number.isFinite(Number(spawn.x)))
        .slice(0, 50)
        .map((spawn) => ({
            map: numberOr(spawn.map, 0),
            x: numberOr(spawn.x, 0),
            y: numberOr(spawn.y, 0),
            z: numberOr(spawn.z, 0),
            o: numberOr(spawn.o, 0),
        }));
}

const commonWorldFields = [
    { name: "size", label: "Размер", type: "number", default: 1, step: 0.05, min: 0.1 },
    { name: "spawns", label: "Точки появления в мире", type: "spawns", default: [] },
    { name: "gameEvent", label: "Стоит только во время события", type: "localOrNumber", localKind: "world", localRecipe: "game-event", default: 0, hint: "Игровое событие из раздела «Мир и события». Пусто — стоит всегда." },
];

/** Замок: чем открывается объект. */
export const LOCK_MODES = [
    { value: "none", label: "Без замка" },
    { value: "key", label: "Ключ-предмет" },
    { value: "lockpick", label: "Взлом замка (навык)" },
    { value: "keyOrLockpick", label: "Ключ или взлом замка" },
    { value: "mining", label: "Горное дело (навык)" },
    { value: "herbalism", label: "Травничество (навык)" },
];
const lockFields = [
    { name: "lockMode", label: "Замок", type: "select", options: LOCK_MODES, default: "none" },
    { name: "lockKey", label: "Ключ-предмет (для замка с ключом)", type: "item", default: 0, hint: "Подойдёт предмет из рецепта «Ключ» этого модуля или любой ключ игры." },
    { name: "lockLevel", label: "Требуемый навык (взлом/горное дело/травничество)", type: "number", default: 1, min: 1, max: 450 },
];
const LOCK_TYPE_IDS = { lockpick: 1, herbalism: 2, mining: 3 };

function cleanLock(values) {
    const mode = values.lockMode ?? "none";
    if (mode === "none") return undefined;
    const lock = { mode, level: Math.max(1, numberOr(values.lockLevel, 1)) };
    if (mode === "key" || mode === "keyOrLockpick") lock.key = hasRef(values.lockKey) ? refOr(values.lockKey, 0) : 0;
    if (mode === "lockpick" || mode === "keyOrLockpick") lock.lockType = LOCK_TYPE_IDS.lockpick;
    if (mode === "mining") lock.lockType = LOCK_TYPE_IDS.mining;
    if (mode === "herbalism") lock.lockType = LOCK_TYPE_IDS.herbalism;
    return lock;
}

function cleanLoot(list, limit = 30) {
    return (Array.isArray(list) ? list : [])
        .filter((entry) => hasRef(entry?.item))
        .slice(0, limit)
        .map((entry) => ({
            item: refOr(entry.item, 0),
            chance: numberOr(entry.chance, 100),
            min: numberOr(entry.min, 1),
            max: numberOr(entry.max, 1),
            group: Math.max(0, numberOr(entry.group, 0)),
        }));
}

function applyWorld(ir, values) {
    ir.size = numberOr(values.size, 1);
    ir.spawns = cleanSpawns(values.spawns);
    ir.gameEvent = hasRef(values.gameEvent) ? refOr(values.gameEvent, 0) : 0;
    // Последний шаг сборки: предупреждения уезжают в комментарий записи.
    return withNotes(ir, ir.notes);
}

export const GAMEOBJECT_RECIPES = [
    {
        id: "chest",
        label: "Сундук с добычей",
        hint: "Открывается игроком, внутри лежит награда.",
        emoji: "🎁",
        registry: "Chests",
        fields: [
            { name: "loot", label: "Что лежит внутри", type: "lootList", default: [] },
            { name: "restockSeconds", label: "Через сколько наполняется снова, с", type: "seconds", default: 300, step: 30 },
            { name: "consumable", label: "Исчезает после открытия", type: "bool", default: false },
            { name: "level", label: "Уровень сундука", type: "number", default: 1, min: 0 },
            ...lockFields,
            ...commonWorldFields,
        ],
        build(entity, values) {
            const ir = base(entity);
            ir.comment = "Рецепт: сундук с добычей";
            ir.registry = "Chests";
            ir.chest = {
                restockSeconds: Math.round(numberOr(values.restockSeconds, 0)),
                consumable: Boolean(values.consumable),
                level: numberOr(values.level, 1),
            };
            ir.loot = cleanLoot(values.loot);
            ir.lock = cleanLock(values);
            return applyWorld(ir, values);
        },
    },
    {
        id: "decoration",
        label: "Декорация",
        hint: "Просто стоит в мире: бочки, костры, флаги, мебель.",
        emoji: "🗿",
        registry: "Generic",
        fields: [...commonWorldFields],
        build(entity, values) {
            const ir = base(entity);
            ir.comment = "Рецепт: декоративный объект";
            ir.registry = "Generic";
            return applyWorld(ir, values);
        },
    },
    {
        id: "button",
        label: "Кнопка или рычаг",
        hint: "По объекту можно щёлкнуть — и что-то произойдёт.",
        emoji: "🔘",
        registry: "Goobers",
        fields: [
            { name: "spell", label: "Заклинание при использовании", type: "spell", default: 0 },
            { name: "cooldownSeconds", label: "Перезарядка, с", type: "seconds", default: 5, step: 1 },
            { name: "castBarCaption", label: "Надпись на полосе применения", type: "text", default: "" },
            ...lockFields,
            ...commonWorldFields,
        ],
        build(entity, values) {
            const ir = base(entity);
            ir.comment = "Рецепт: кликабельный объект";
            // GOOBER — единственный тип, который у клиента 3.3.5 действительно
            // отправляет «использование» серверу (у GENERIC клика не бывает).
            ir.registry = "Goobers";
            ir.goober = {
                // Заклинания собираются раньше объектов, поэтому здесь можно сослаться
                // и на своё заклинание модуля: генератор напечатает SPELL_X.ID.
                spell: refOr(values.spell, 0),
                cooldownSeconds: Math.round(numberOr(values.cooldownSeconds, 0)),
            };
            ir.castBarCaption = values.castBarCaption ?? "";
            ir.lock = cleanLock(values);
            return applyWorld(ir, values);
        },
    },
    {
        id: "door",
        label: "Дверь",
        hint: "Открывается ключом, рычагом или заданием.",
        emoji: "🚪",
        registry: "Doors",
        fields: [
            { name: "startOpen", label: "Изначально открыта", type: "bool", default: false },
            { name: "autoCloseSeconds", label: "Закрывается через, с (0 — не закрывается)", type: "seconds", default: 0, step: 1 },
            ...lockFields,
            ...commonWorldFields,
        ],
        build(entity, values) {
            const ir = base(entity);
            ir.comment = "Рецепт: дверь";
            ir.registry = "Doors";
            ir.door = {
                startOpen: Boolean(values.startOpen),
                autoCloseSeconds: Math.round(numberOr(values.autoCloseSeconds, 0)),
            };
            ir.lock = cleanLock(values);
            return applyWorld(ir, values);
        },
    },
    {
        id: "questgiver",
        label: "Объект с заданием",
        hint: "Доска объявлений, алтарь и прочее, что выдаёт задание.",
        emoji: "📜",
        registry: "QuestGivers",
        fields: [...commonWorldFields],
        build(entity, values) {
            const ir = base(entity);
            ir.comment = "Рецепт: объект, дающий задание";
            ir.registry = "QuestGivers";
            return applyWorld(ir, values);
        },
    },
];

export function buildGameObjectIR(entity) {
    const recipe = GAMEOBJECT_RECIPES.find((item) => item.id === entity.recipe) ?? GAMEOBJECT_RECIPES[0];
    const values = { ...recipeDefaults(recipe), ...(entity.params ?? {}) };
    const ir = recipe.build(entity, values);
    ir.recipeId = recipe.id;
    ir.recipeLabel = recipe.label;
    return ir;
}
