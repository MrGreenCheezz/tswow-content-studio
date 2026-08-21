// Рецепты существ (NPC): противники, торговцы, дающие задания.

import { hasRef, numberOr, numberRefOr, recipeDefaults, refOr, withNotes } from "./common.mjs";

export const CREATURE_RANKS = [
    { value: "NORMAL", label: "Обычное" },
    { value: "ELITE", label: "Элитное" },
    { value: "RARE_ELITE", label: "Редкое элитное" },
    { value: "BOSS", label: "Босс" },
    { value: "RARE", label: "Редкое" },
];

export const CREATURE_TYPES = [
    { value: "HUMANOID", label: "Гуманоид" },
    { value: "BEAST", label: "Животное" },
    { value: "UNDEAD", label: "Нежить" },
    { value: "DEMON", label: "Демон" },
    { value: "ELEMENTAL", label: "Элементаль" },
    { value: "DRAGONKIN", label: "Дракон" },
    { value: "GIANT", label: "Великан" },
    { value: "MECHANICAL", label: "Механизм" },
    { value: "CRITTER", label: "Мелкое существо" },
    { value: "TOTEM", label: "Тотем" },
    { value: "NOT_SPECIFIED", label: "Не указан" },
];

/** Частые фракции 3.3.5: чтобы не заставлять новичка искать номер. */
export const FACTIONS = [
    { value: 14, label: "Враждебные всем (монстры)" },
    { value: 7, label: "Нейтральные (мирные жители)" },
    { value: 35, label: "Дружелюбные всем" },
    { value: 12, label: "Альянс" },
    { value: 29, label: "Орда" },
    { value: 84, label: "Торговцы Штормграда" },
    { value: 85, label: "Торговцы Оргриммара" },
    { value: 1801, label: "Друзья игроков, враги монстров" },
];

// Имена совпадают с перечислением tswow CreatureMovementType.
export const MOVEMENT_TYPES = [
    { value: "IDLE", label: "Стоит на месте" },
    { value: "RANDOM_MOVEMENT", label: "Бродит рядом" },
    { value: "WAYPOINT", label: "Ходит по маршруту" },
];

export const CREATURE_COMMON_FIELDS = [
    { name: "name", label: "Имя", type: "loc", required: true },
    { name: "subname", label: "Подпись под именем", type: "loc", hint: "Например: «Кузнец» или «Хранитель развалин»." },
    {
        name: "model",
        label: "Внешний вид",
        type: "creatureModel",
        hint: "Выберите существо, чью модель нужно взять. Номер модели подставится сам.",
    },
    { name: "parent", label: "Существо-основа", type: "creature", hint: "Не обязательно. Скопирует незаданные свойства выбранного существа." },
];

function base(entity) {
    // notes — предупреждения рецепта; buildCreatureIR допишет их в комментарий записи.
    const notes = [];
    return {
        kind: "creature",
        id: entity.id,
        // Основа печатается числом (std.CreatureTemplates.create(MODULE, id, parent)) —
        // ссылку на существо модуля сюда подставить нечем, поэтому предупреждаем.
        parent: numberRefOr(entity.parent, 0, notes, "Существо-основа"),
        name: entity.name ?? { ru: "", en: "" },
        subname: entity.subname ?? { ru: "", en: "" },
        model: numberOr(entity.model, 0),
        npcFlags: [],
        vendorItems: [],
        spawns: [],
        notes,
    };
}

const combatFields = (defaults = {}) => [
    { name: "levelMin", label: "Уровень (минимум)", type: "number", default: defaults.levelMin ?? 10, min: 1, max: 83 },
    { name: "levelMax", label: "Уровень (максимум)", type: "number", default: defaults.levelMax ?? 10, min: 1, max: 83 },
    { name: "faction", label: "Отношение к игрокам", type: "select", options: FACTIONS, default: defaults.faction ?? 14 },
    { name: "type", label: "Тип существа", type: "select", options: CREATURE_TYPES, default: defaults.type ?? "HUMANOID" },
    { name: "rank", label: "Ранг", type: "select", options: CREATURE_RANKS, default: defaults.rank ?? "NORMAL" },
    { name: "healthMod", label: "Множитель здоровья", type: "number", default: defaults.healthMod ?? 1, step: 0.1, min: 0.1 },
    { name: "damageMod", label: "Множитель урона", type: "number", default: defaults.damageMod ?? 1, step: 0.1, min: 0.1 },
    { name: "armorMod", label: "Множитель брони", type: "number", default: 1, step: 0.1, min: 0 },
    { name: "scale", label: "Размер модели", type: "number", default: defaults.scale ?? 1, step: 0.05, min: 0.1 },
    { name: "attackSpeed", label: "Скорость атаки, с", type: "seconds", default: 2, step: 0.1 },
    { name: "goldMin", label: "Денег с трупа (медь), от", type: "number", default: 0, min: 0 },
    { name: "goldMax", label: "Денег с трупа (медь), до", type: "number", default: 0, min: 0 },
    { name: "movement", label: "Поведение", type: "select", options: MOVEMENT_TYPES, default: defaults.movement ?? "IDLE" },
    // Поле ничего не хранит: это сверка с игрой, чтобы уровень и множители
    // задавались не вслепую. Своих данных у него нет, в код оно не попадает.
    { name: "balance", label: "Сверка с игрой", type: "creatureNorm", default: "", hint: "Справочно: какими бывают существа этого уровня в самой игре." },
    { name: "spawns", label: "Точки появления в мире", type: "spawns", default: [] },
    { name: "gameEvent", label: "Появляется только во время события", type: "localOrNumber", localKind: "world", localRecipe: "game-event", default: 0, hint: "Игровое событие из раздела «Мир и события» (или номер существующего game_event). Пусто — стоит всегда." },
    { name: "patrolPace", label: "Патруль: как двигается", type: "select", default: "WALK", options: [
        { value: "WALK", label: "Шагом" },
        { value: "RUN", label: "Бегом" },
        { value: "FLY", label: "Полётом" },
    ] },
    { name: "patrol", label: "Патруль: точки маршрута", type: "patrolPoints", default: [] },
];

function applyCombat(ir, values) {
    ir.level = { min: numberOr(values.levelMin, 1), max: Math.max(numberOr(values.levelMax, 1), numberOr(values.levelMin, 1)) };
    ir.faction = numberOr(values.faction, 14);
    ir.type = values.type ?? "HUMANOID";
    ir.rank = values.rank ?? "NORMAL";
    ir.stats = {
        health: numberOr(values.healthMod, 1),
        mana: 1,
        armor: numberOr(values.armorMod, 1),
        damage: numberOr(values.damageMod, 1),
        experience: 1,
    };
    ir.scale = numberOr(values.scale, 1);
    ir.attackTimeMs = Math.round(numberOr(values.attackSpeed, 2) * 1000);
    if (numberOr(values.goldMax, 0) > 0) {
        ir.gold = { min: numberOr(values.goldMin, 0), max: numberOr(values.goldMax, 0) };
    }
    ir.movement = values.movement ?? "IDLE";
    ir.spawns = cleanSpawns(values.spawns);
    ir.gameEvent = hasRef(values.gameEvent) ? refOr(values.gameEvent, 0) : 0;
    ir.patrol = cleanSpawns(values.patrol);
    ir.patrolPace = values.patrolPace ?? "WALK";
    // Маршрут задан — существо ходит по нему, иначе выбранное поведение.
    if (ir.patrol.length > 0) ir.movement = "WAYPOINT";
    return ir;
}

function cleanSpawns(list) {
    return (Array.isArray(list) ? list : [])
        .filter((spawn) => spawn && Number.isFinite(Number(spawn.x)) && Number.isFinite(Number(spawn.y)))
        .slice(0, 50)
        .map((spawn) => ({
            map: numberOr(spawn.map, 0),
            x: numberOr(spawn.x, 0),
            y: numberOr(spawn.y, 0),
            z: numberOr(spawn.z, 0),
            o: numberOr(spawn.o, 0),
            delay: numberOr(spawn.delay, 0),
        }));
}

export const CREATURE_RECIPES = [
    {
        id: "enemy",
        label: "Противник",
        hint: "Обычный враждебный моб: добыча и поведение в бою.",
        emoji: "👹",
        fields: [
            ...combatFields({ faction: 14, movement: "RANDOM_MOVEMENT" }),
            { name: "loot", label: "Добыча с трупа", type: "lootList", default: [] },
            { name: "behaviors", label: "Поведение в бою", type: "behaviors", default: [] },
        ],
        build(entity, values) {
            const ir = applyCombat(base(entity), values);
            ir.comment = "Рецепт: враждебное существо";
            ir.loot = cleanLoot(values.loot);
            ir.behaviors = cleanBehaviors(values.behaviors);
            return ir;
        },
    },
    {
        id: "vendor",
        label: "Торговец",
        hint: "Продаёт предметы, стоит на месте.",
        emoji: "💰",
        fields: [
            { name: "goods", label: "Товары", type: "vendorGoods", default: [] },
            { name: "repairs", label: "Ещё и чинит вещи", type: "bool", default: false },
            { name: "innkeeper", label: "Трактирщик (привязка камня)", type: "bool", default: false },
            ...combatFields({ faction: 35, levelMin: 30, levelMax: 30, movement: "IDLE" }),
        ],
        build(entity, values) {
            const ir = applyCombat(base(entity), values);
            ir.comment = "Рецепт: торговец";
            ir.npcFlags = ["GOSSIP", "VENDOR"];
            if (values.repairs) ir.npcFlags.push("REPAIRER");
            if (values.innkeeper) ir.npcFlags.push("INNKEEPER");
            ir.vendorItems = cleanGoods(values.goods);
            ir.unitFlags = ["IMMUNE_TO_PC", "IMMUNE_TO_NPC"];
            return ir;
        },
    },
    {
        id: "questgiver",
        label: "Даёт задания",
        hint: "Мирный NPC с восклицательным знаком.",
        emoji: "❗",
        fields: [...combatFields({ faction: 35, levelMin: 30, levelMax: 30, movement: "IDLE" })],
        build(entity, values) {
            const ir = applyCombat(base(entity), values);
            ir.comment = "Рецепт: дающий задания";
            ir.npcFlags = ["GOSSIP", "QUEST_GIVER"];
            ir.unitFlags = ["IMMUNE_TO_PC", "IMMUNE_TO_NPC"];
            return ir;
        },
    },
    {
        id: "trainer",
        label: "Тренер",
        hint: "Обучает заклинаниям за деньги.",
        emoji: "📚",
        fields: [
            // Заготовка на двух языках, а не на одном: русский текст, подставленный
            // англоязычному автору, уезжал в игру незамеченным.
            { name: "greeting", label: "Приветствие в окне обучения", type: "loc", default: { ru: "Чему тебя научить?", en: "What can I teach you?" } },
            { name: "teaches", label: "Чему учит", type: "trainerSpells", default: [] },
            ...combatFields({ faction: 35, levelMin: 40, levelMax: 40, movement: "IDLE" }),
        ],
        build(entity, values) {
            const ir = applyCombat(base(entity), values);
            ir.comment = "Рецепт: тренер";
            ir.npcFlags = ["GOSSIP", "TRAINER"];
            ir.unitFlags = ["IMMUNE_TO_PC", "IMMUNE_TO_NPC"];
            ir.trainer = {
                greeting: values.greeting ?? { ru: "", en: "" },
                spells: (Array.isArray(values.teaches) ? values.teaches : [])
                    .filter((entry) => hasRef(entry?.spell))
                    .slice(0, 100)
                    .map((entry) => ({
                        spell: refOr(entry.spell, 0),
                        cost: numberOr(entry.cost, 0),
                        level: numberOr(entry.level, 0),
                    })),
            };
            return ir;
        },
    },
    {
        id: "talker",
        label: "NPC с диалогом",
        hint: "Окно разговора с вариантами ответов и действиями.",
        emoji: "💬",
        fields: [
            // Заготовка на двух языках: русская реплика, подставленная англоязычному
            // автору, уезжала в игру незамеченной.
            { name: "gossipText", label: "Что говорит при обращении", type: "locLong", default: { ru: "Приветствую, путник.", en: "Greetings, traveller." } },
            { name: "options", label: "Варианты ответа", type: "gossipOptions", default: [] },
            { name: "vendorGoods", label: "Товары (если есть вариант «Торговля»)", type: "vendorGoods", default: [] },
            ...combatFields({ faction: 35, levelMin: 30, levelMax: 30, movement: "IDLE" }),
        ],
        build(entity, values) {
            const ir = applyCombat(base(entity), values);
            ir.comment = "Рецепт: NPC с диалогом";
            const options = (Array.isArray(values.options) ? values.options : [])
                .filter((entry) => entry && (entry.text?.ru || entry.text?.en))
                .slice(0, 12)
                .map((entry) => ({ ...entry, quest: refOr(entry.quest, 0), spell: refOr(entry.spell, 0), item: refOr(entry.item, 0), count: numberOr(entry.count, 1) }));
            ir.npcFlags = ["GOSSIP"];
            if (options.some((entry) => entry.action === "vendor")) ir.npcFlags.push("VENDOR");
            if (options.some((entry) => entry.action === "innkeeper")) ir.npcFlags.push("INNKEEPER");
            if (options.some((entry) => entry.action === "banker")) ir.npcFlags.push("BANKER");
            ir.unitFlags = ["IMMUNE_TO_PC", "IMMUNE_TO_NPC"];
            ir.gossip = { text: values.gossipText ?? { ru: "", en: "" }, options };
            ir.vendorItems = cleanGoods(values.vendorGoods);
            return ir;
        },
    },
    {
        id: "custom",
        label: "Экспертный режим",
        hint: "Все свойства существа вручную.",
        emoji: "🛠️",
        expert: true,
        fields: [
            { name: "npcFlags", label: "Возможности NPC", type: "npcFlags", default: [] },
            { name: "factionRaw", label: "Номер фракции (0 — взять из списка ниже)", type: "number", default: 0, min: 0 },
            { name: "goods", label: "Товары", type: "vendorGoods", default: [] },
            { name: "unitClass", label: "Класс существа", type: "select", default: "WARRIOR", options: [
                { value: "WARRIOR", label: "Воин" },
                { value: "PALADIN", label: "Паладин" },
                { value: "ROGUE", label: "Разбойник" },
                { value: "MAGE", label: "Маг" },
            ] },
            { name: "immuneToPlayers", label: "Нельзя атаковать", type: "bool", default: false },
            ...combatFields({}),
            { name: "loot", label: "Добыча с трупа", type: "lootList", default: [] },
            { name: "skinning", label: "Добыча при снятии шкуры", type: "lootList", default: [] },
            { name: "pickpocket", label: "Добыча из карманов", type: "lootList", default: [] },
            { name: "behaviors", label: "Поведение в бою", type: "behaviors", default: [] },
        ],
        build(entity, values) {
            const ir = applyCombat(base(entity), values);
            ir.comment = "Экспертный режим: свойства заданы вручную";
            ir.npcFlags = Array.isArray(values.npcFlags) ? values.npcFlags : [];
            if (numberOr(values.factionRaw, 0) > 0) ir.faction = numberOr(values.factionRaw, 0);
            ir.unitClass = values.unitClass;
            if (values.immuneToPlayers) ir.unitFlags = ["IMMUNE_TO_PC", "IMMUNE_TO_NPC"];
            ir.vendorItems = cleanGoods(values.goods);
            ir.loot = cleanLoot(values.loot);
            ir.skinningLoot = cleanLoot(values.skinning);
            ir.pickpocketLoot = cleanLoot(values.pickpocket);
            ir.behaviors = cleanBehaviors(values.behaviors);
            return ir;
        },
    },
];

export function cleanLoot(list) {
    return (Array.isArray(list) ? list : [])
        .filter((entry) => hasRef(entry?.item))
        .slice(0, 40)
        .map((entry) => ({
            item: refOr(entry.item, 0),
            chance: Math.min(100, Math.max(0.01, numberOr(entry.chance, 100))),
            min: Math.max(1, numberOr(entry.min, 1)),
            max: Math.max(1, numberOr(entry.max, 1)),
            group: Math.max(0, numberOr(entry.group, 0)),
        }));
}

/** Товары торговца: предмет, запас, восстановление и особая цена (честь/арена/жетоны). */
export function cleanGoods(list) {
    return (Array.isArray(list) ? list : [])
        .filter((entry) => hasRef(entry?.item))
        .slice(0, 100)
        .map((entry) => {
            const honor = Math.max(0, numberOr(entry.honor, 0));
            const arena = Math.max(0, numberOr(entry.arena, 0));
            const tokenCount = Math.max(0, numberOr(entry.tokenCount, 0));
            const token = hasRef(entry.token) && tokenCount > 0 ? refOr(entry.token, 0) : 0;
            const cost = honor || arena || token ? { honor, arena, items: token ? [{ item: token, count: tokenCount }] : [] } : null;
            return { item: refOr(entry.item, 0), maxCount: Math.max(0, numberOr(entry.maxCount, 0)), incrTime: Math.max(0, numberOr(entry.incrTime, 0)), cost };
        });
}

function cleanBehaviors(list) {
    return (Array.isArray(list) ? list : [])
        .filter((rule) => rule && rule.event && rule.action)
        .slice(0, 30)
        .map((rule) => ({ ...rule }));
}

export function buildCreatureIR(entity) {
    const recipe = CREATURE_RECIPES.find((item) => item.id === entity.recipe) ?? CREATURE_RECIPES[0];
    const values = { ...recipeDefaults(recipe), ...(entity.params ?? {}) };
    const ir = recipe.build(entity, values);
    ir.recipeId = recipe.id;
    ir.recipeLabel = recipe.label;
    return withNotes(ir, ir.notes);
}
