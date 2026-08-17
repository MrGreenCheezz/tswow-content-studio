// Рецепты заданий: убить, принести, поговорить.

import { hasRef, numberOr, recipeDefaults, refOr } from "./common.mjs";

export const QUEST_COMMON_FIELDS = [
    { name: "name", label: "Название задания", type: "loc", required: true },
    { name: "description", label: "Текст задания", type: "locLong", hint: "То, что NPC рассказывает при выдаче." },
    { name: "objectiveText", label: "Краткая цель", type: "loc", hint: "Строка в журнале: «Убейте 10 волков»." },
    { name: "completeText", label: "Текст при сдаче", type: "locLong" },
];

function base(entity) {
    return {
        kind: "quest",
        id: entity.id,
        parent: numberOr(entity.parent, 0),
        name: entity.name ?? { ru: "", en: "" },
        description: entity.description ?? { ru: "", en: "" },
        objectiveText: entity.objectiveText ?? { ru: "", en: "" },
        completeText: entity.completeText ?? { ru: "", en: "" },
        objectives: { creatures: [], items: [] },
        rewards: { money: 0, items: [], choiceItems: [] },
    };
}

const questCommon = (defaults = {}) => [
    { name: "questLevel", label: "Уровень задания", type: "number", default: defaults.questLevel ?? 10, min: 1, max: 80 },
    { name: "minLevel", label: "Минимальный уровень игрока", type: "number", default: defaults.minLevel ?? 5, min: 1, max: 80 },
    { name: "starter", label: "Кто выдаёт задание", type: "creature", default: 0 },
    { name: "ender", label: "Кому сдавать (пусто — тому же)", type: "creature", default: 0 },
    { name: "money", label: "Награда деньгами, медь", type: "number", default: 1000, min: 0 },
    { name: "rewardItems", label: "Награда предметами", type: "itemList", default: [] },
    { name: "choiceItems", label: "Награда на выбор", type: "itemList", default: [] },
    { name: "repeatable", label: "Можно повторять", type: "bool", default: false },
    { name: "gameEvent", label: "Доступно только во время события", type: "localOrNumber", localKind: "world", localRecipe: "game-event", default: 0, hint: "Игровое событие из раздела «Мир и события». Пусто — всегда." },
];

function applyCommon(ir, values) {
    ir.questLevel = numberOr(values.questLevel, 1);
    ir.minLevel = numberOr(values.minLevel, 1);
    ir.starter = refOr(values.starter, 0);
    ir.ender = hasRef(values.ender) ? refOr(values.ender, 0) : refOr(values.starter, 0);
    ir.rewards.money = numberOr(values.money, 0);
    ir.rewards.items = itemList(values.rewardItems);
    ir.rewards.choiceItems = itemList(values.choiceItems);
    ir.repeatable = Boolean(values.repeatable);
    ir.gameEvent = hasRef(values.gameEvent) ? refOr(values.gameEvent, 0) : 0;
    return ir;
}

function itemList(list) {
    return (Array.isArray(list) ? list : [])
        .filter((entry) => hasRef(entry?.item))
        .slice(0, 4)
        .map((entry) => ({ item: refOr(entry.item, 0), count: Math.max(1, numberOr(entry.count, 1)) }));
}

export const QUEST_RECIPES = [
    {
        id: "kill",
        label: "Убить существ",
        hint: "Классика: «убей N волков».",
        emoji: "⚔️",
        fields: [
            { name: "target", label: "Кого убивать", type: "creature", required: true },
            { name: "count", label: "Сколько", type: "number", default: 10, min: 1, max: 999 },
            ...questCommon(),
        ],
        build(entity, values) {
            const ir = applyCommon(base(entity), values);
            ir.comment = "Рецепт: задание на убийство";
            if (hasRef(values.target)) {
                ir.objectives.creatures.push({ id: refOr(values.target, 0), count: numberOr(values.count, 1) });
            }
            return ir;
        },
    },
    {
        id: "collect",
        label: "Принести предметы",
        hint: "Собрать N предметов и отдать их NPC.",
        emoji: "📦",
        fields: [
            { name: "item", label: "Какой предмет", type: "item", required: true },
            { name: "count", label: "Сколько", type: "number", default: 5, min: 1, max: 999 },
            ...questCommon(),
        ],
        build(entity, values) {
            const ir = applyCommon(base(entity), values);
            ir.comment = "Рецепт: задание на сбор предметов";
            if (hasRef(values.item)) {
                ir.objectives.items.push({ item: refOr(values.item, 0), count: numberOr(values.count, 1) });
            }
            return ir;
        },
    },
    {
        id: "talk",
        label: "Поговорить с NPC",
        hint: "Курьерское задание: дойти и передать весть.",
        emoji: "💬",
        fields: [...questCommon({ money: 500 })],
        build(entity, values) {
            const ir = applyCommon(base(entity), values);
            ir.comment = "Рецепт: доставить весть";
            return ir;
        },
    },
    {
        id: "custom",
        label: "Экспертный режим",
        hint: "Несколько целей и точная настройка.",
        emoji: "🛠️",
        expert: true,
        fields: [
            { name: "killTargets", label: "Убить существ", type: "questTargets", default: [] },
            { name: "collectItems", label: "Принести предметы", type: "itemList", default: [] },
            { name: "timeLimit", label: "Ограничение по времени, с (0 — без него)", type: "seconds", default: 0, step: 60 },
            { name: "startItem", label: "Предмет, выдаваемый при взятии", type: "item", default: 0 },
            { name: "nextQuest", label: "Следующее задание цепочки (ID)", type: "number", default: 0, min: 0 },
            { name: "prevQuest", label: "Предыдущее задание цепочки (ID)", type: "number", default: 0, min: 0 },
            ...questCommon(),
        ],
        build(entity, values) {
            const ir = applyCommon(base(entity), values);
            ir.comment = "Экспертный режим: цели заданы вручную";
            ir.objectives.creatures = (Array.isArray(values.killTargets) ? values.killTargets : [])
                .filter((entry) => hasRef(entry?.id))
                .slice(0, 4)
                .map((entry) => ({ id: refOr(entry.id, 0), count: Math.max(1, numberOr(entry.count, 1)) }));
            ir.objectives.items = itemList(values.collectItems).map((entry) => ({ item: entry.item, count: entry.count }));
            if (numberOr(values.timeLimit, 0) > 0) ir.timeLimitSeconds = Math.round(values.timeLimit);
            if (hasRef(values.startItem)) ir.startItem = refOr(values.startItem, 0);
            if (numberOr(values.nextQuest, 0) > 0) ir.nextQuest = numberOr(values.nextQuest, 0);
            if (numberOr(values.prevQuest, 0) > 0) ir.prevQuest = numberOr(values.prevQuest, 0);
            return ir;
        },
    },
];

export function buildQuestIR(entity) {
    const recipe = QUEST_RECIPES.find((item) => item.id === entity.recipe) ?? QUEST_RECIPES[0];
    const values = { ...recipeDefaults(recipe), ...(entity.params ?? {}) };
    const ir = recipe.build(entity, values);
    ir.recipeId = recipe.id;
    ir.recipeLabel = recipe.label;
    return ir;
}
