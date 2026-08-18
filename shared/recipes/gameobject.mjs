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

/**
 * Типы gameobject_template — как их нумерует ядро. В экспертном режиме тип
 * выбирается прямо, а смысл полей data0…data23 зависит именно от него.
 */
export const GAMEOBJECT_TYPES = [
    { value: 0, label: "0 — дверь" },
    { value: 1, label: "1 — кнопка" },
    { value: 2, label: "2 — объект с заданием" },
    { value: 3, label: "3 — сундук" },
    { value: 4, label: "4 — обвязка (binder)" },
    { value: 5, label: "5 — обычный объект (декорация)" },
    { value: 6, label: "6 — ловушка" },
    { value: 7, label: "7 — стул" },
    { value: 8, label: "8 — станок для рецептов (spell focus)" },
    { value: 9, label: "9 — табличка с текстом" },
    { value: 10, label: "10 — кликабельный (goober)" },
    { value: 11, label: "11 — транспорт" },
    { value: 12, label: "12 — зона урона" },
    { value: 13, label: "13 — камера" },
    { value: 14, label: "14 — точка появления карты" },
    { value: 15, label: "15 — корабль (MO transport)" },
    { value: 16, label: "16 — ритуал призыва" },
    { value: 17, label: "17 — почтовый ящик" },
    { value: 18, label: "18 — не используется" },
    { value: 19, label: "19 — страж-пост" },
    { value: 20, label: "20 — заклинатель" },
    { value: 21, label: "21 — камень встреч" },
    { value: 22, label: "22 — флагшток" },
    { value: 23, label: "23 — рыбное место" },
    { value: 24, label: "24 — сброшенный флаг" },
    { value: 25, label: "25 — мини-игра" },
    { value: 26, label: "26 — люк / лифт" },
    { value: 27, label: "27 — точка захвата" },
    { value: 28, label: "28 — генератор ауры" },
    { value: 29, label: "29 — сложность подземелья" },
    { value: 30, label: "30 — кресло парикмахера" },
    { value: 31, label: "31 — разрушаемое строение" },
    { value: 32, label: "32 — банк гильдии" },
    { value: 33, label: "33 — точка транспорта" },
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
    {
        id: "trap",
        label: "Ловушка",
        hint: "Срабатывает сама, когда игрок подходит: урон, замедление, что угодно заклинанием.",
        emoji: "🪤",
        registry: "Traps",
        fields: [
            { name: "spell", label: "Заклинание при срабатывании", type: "spell", default: 0 },
            { name: "diameter", label: "Радиус срабатывания, м", type: "number", default: 5, min: 1, step: 0.5 },
            { name: "cooldownSeconds", label: "Перезарядка, с", type: "seconds", default: 5, step: 1 },
            { name: "startDelaySeconds", label: "Задержка перед первым срабатыванием, с", type: "seconds", default: 0, step: 1 },
            { name: "level", label: "Уровень ловушки", type: "number", default: 1, min: 0 },
            { name: "stealthed", label: "Скрыта, пока не сработает", type: "bool", default: false },
            ...commonWorldFields,
        ],
        build(entity, values) {
            const ir = base(entity);
            ir.comment = "Рецепт: ловушка";
            ir.registry = "Traps";
            ir.trap = {
                spell: refOr(values.spell, 0),
                diameter: numberOr(values.diameter, 5),
                cooldownSeconds: Math.round(numberOr(values.cooldownSeconds, 0)),
                startDelaySeconds: Math.round(numberOr(values.startDelaySeconds, 0)),
                level: numberOr(values.level, 1),
                stealthed: Boolean(values.stealthed),
            };
            return applyWorld(ir, values);
        },
    },
    {
        id: "chair",
        label: "Стул или скамья",
        hint: "На объект можно сесть: стулья таверны, скамейки, троны.",
        emoji: "🪑",
        registry: "Chairs",
        fields: [
            { name: "slots", label: "Сколько мест", type: "number", default: 1, min: 1, max: 4 },
            { name: "height", label: "Высота сидения", type: "number", default: 1, min: 0, step: 0.1 },
            { name: "onlyCreatorUse", label: "Только для того, кто поставил", type: "bool", default: false },
            ...commonWorldFields,
        ],
        build(entity, values) {
            const ir = base(entity);
            ir.comment = "Рецепт: стул";
            ir.registry = "Chairs";
            ir.chair = {
                slots: numberOr(values.slots, 1),
                height: numberOr(values.height, 1),
                onlyCreatorUse: Boolean(values.onlyCreatorUse),
            };
            return applyWorld(ir, values);
        },
    },
    {
        id: "spell-focus",
        label: "Станок или алтарь для рецептов",
        hint: "Наковальня, котёл, алтарь: рядом с ним становятся доступны рецепты профессии.",
        emoji: "⚒️",
        registry: "SpellFocus",
        fields: [
            { name: "focus", label: "Номер фокуса (SpellFocusObject)", type: "number", default: 0, min: 0, hint: "Тот же номер, что стоит у рецептов профессии в поле «требуемый станок». 1 — наковальня, 3 — алхимический стол." },
            { name: "distance", label: "Дальность действия, м", type: "number", default: 5, min: 1, step: 0.5 },
            { name: "large", label: "Крупный объект (видно издалека)", type: "bool", default: false },
            ...commonWorldFields,
        ],
        build(entity, values) {
            const ir = base(entity);
            ir.comment = "Рецепт: станок для профессии";
            ir.registry = "SpellFocus";
            ir.spellFocus = {
                focus: numberOr(values.focus, 0),
                distance: numberOr(values.distance, 5),
                large: Boolean(values.large),
            };
            return applyWorld(ir, values);
        },
    },
    {
        id: "text",
        label: "Табличка с текстом",
        hint: "Указатель, надгробие, книга на подставке: по щелчку открывается страница текста.",
        emoji: "📖",
        registry: "Text",
        fields: [
            { name: "page", label: "Номер страницы текста (PageText)", type: "number", default: 0, min: 0, hint: "Страницы задаются в базе page_text; 0 — без текста." },
            { name: "allowMounted", label: "Можно читать верхом", type: "bool", default: false },
            ...commonWorldFields,
        ],
        build(entity, values) {
            const ir = base(entity);
            ir.comment = "Рецепт: табличка с текстом";
            ir.registry = "Text";
            ir.text = { page: numberOr(values.page, 0), allowMounted: Boolean(values.allowMounted) };
            return applyWorld(ir, values);
        },
    },
    {
        id: "mailbox",
        label: "Почтовый ящик",
        hint: "Обычный почтовый ящик: открывает почту.",
        emoji: "📬",
        registry: "Mailboxes",
        fields: [...commonWorldFields],
        build(entity, values) {
            const ir = base(entity);
            ir.comment = "Рецепт: почтовый ящик";
            ir.registry = "Mailboxes";
            return applyWorld(ir, values);
        },
    },
    {
        id: "fishing-hole",
        label: "Рыбное место",
        hint: "Косяк рыбы на воде: ловится удочкой и через несколько уловов исчезает.",
        emoji: "🎣",
        registry: "FishingHoles",
        fields: [
            { name: "loot", label: "Что ловится", type: "lootList", default: [] },
            { name: "radius", label: "Радиус, в котором должен упасть поплавок, м", type: "number", default: 3, min: 1, step: 0.5 },
            { name: "minSuccess", label: "Минимум уловов", type: "number", default: 3, min: 1 },
            { name: "maxSuccess", label: "Максимум уловов", type: "number", default: 6, min: 1 },
            ...commonWorldFields,
        ],
        build(entity, values) {
            const ir = base(entity);
            ir.comment = "Рецепт: рыбное место";
            ir.registry = "FishingHoles";
            ir.fishingHole = {
                radius: numberOr(values.radius, 3),
                minSuccess: numberOr(values.minSuccess, 3),
                maxSuccess: Math.max(numberOr(values.minSuccess, 3), numberOr(values.maxSuccess, 6)),
            };
            ir.loot = cleanLoot(values.loot);
            return applyWorld(ir, values);
        },
    },
    {
        id: "meeting-stone",
        label: "Камень встреч",
        hint: "Собирает группу к подземелью: работает для персонажей в заданном диапазоне уровней.",
        emoji: "🪨",
        registry: "MeetingStones",
        fields: [
            { name: "minLevel", label: "Минимальный уровень", type: "number", default: 1, min: 1, max: 80 },
            { name: "maxLevel", label: "Максимальный уровень", type: "number", default: 80, min: 1, max: 80 },
            { name: "area", label: "Номер зоны (0 — любая)", type: "number", default: 0, min: 0 },
            ...commonWorldFields,
        ],
        build(entity, values) {
            const ir = base(entity);
            ir.comment = "Рецепт: камень встреч";
            ir.registry = "MeetingStones";
            ir.meetingStone = {
                minLevel: numberOr(values.minLevel, 1),
                maxLevel: numberOr(values.maxLevel, 80),
                area: numberOr(values.area, 0),
            };
            return applyWorld(ir, values);
        },
    },
    {
        id: "ritual",
        label: "Ритуал призыва",
        hint: "Как портал чернокнижника: несколько игроков щёлкают по объекту, и срабатывает заклинание.",
        emoji: "🔮",
        registry: "Rituals",
        fields: [
            { name: "spell", label: "Заклинание ритуала", type: "spell", default: 0 },
            { name: "participants", label: "Сколько участников нужно", type: "number", default: 3, min: 1, max: 10 },
            { name: "persistent", label: "Остаётся после срабатывания", type: "bool", default: false },
            ...commonWorldFields,
        ],
        build(entity, values) {
            const ir = base(entity);
            ir.comment = "Рецепт: ритуал призыва";
            ir.registry = "Rituals";
            ir.ritual = {
                spell: refOr(values.spell, 0),
                participants: numberOr(values.participants, 3),
                persistent: Boolean(values.persistent),
            };
            return applyWorld(ir, values);
        },
    },
    {
        id: "custom",
        label: "Экспертный режим",
        hint: "Любой тип объекта tswow и все 24 служебных поля data вручную — как в gameobject_template.",
        emoji: "🛠",
        registry: "All",
        fields: [
            { name: "goType", label: "Тип объекта", type: "select", options: GAMEOBJECT_TYPES, default: 5 },
            { name: "castBarCaption", label: "Надпись на полосе применения", type: "text", default: "" },
            { name: "icon", label: "Значок курсора (Icon)", type: "text", default: "" },
            { name: "faction", label: "Фракция (0 — ничья)", type: "number", default: 0, min: 0 },
            { name: "data", label: "Служебные поля data0…data23", type: "goData", default: [] },
            ...commonWorldFields,
        ],
        build(entity, values) {
            const ir = base(entity);
            ir.comment = "Экспертный режим: тип и поля заданы вручную";
            ir.registry = "All";
            ir.custom = {
                goType: numberOr(values.goType, 5),
                faction: numberOr(values.faction, 0),
                icon: values.icon ?? "",
                // Пишем только заполненные поля: у каждого типа свой смысл, а нули
                // и так стоят по умолчанию.
                data: (Array.isArray(values.data) ? values.data : [])
                    .filter((entry) => entry && Number(entry.index) >= 0 && Number(entry.index) <= 23)
                    .slice(0, 24)
                    .map((entry) => ({ index: numberOr(entry.index, 0), value: numberOr(entry.value, 0) })),
            };
            ir.castBarCaption = values.castBarCaption ?? "";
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
