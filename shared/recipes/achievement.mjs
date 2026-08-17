// Достижения: условия выполнения, очки, награда (звание/предмет/письмо).

import { hasRef, numberOr, recipeDefaults, refOr } from "./common.mjs";

/** Понятные виды условий и то, во что они превращаются в tswow. */
export const CRITERIA_TYPES = [
    { value: "kill", label: "Убить существо", type: "KILL_CREATURE", params: [{ name: "creature", label: "Кого", kind: "creature" }, { name: "count", label: "Сколько раз", default: 10 }] },
    { value: "quest", label: "Выполнить задание", type: "COMPLETE_QUEST", params: [{ name: "quest", label: "Номер задания", default: 0 }] },
    { value: "questCount", label: "Выполнить N заданий", type: "COMPLETE_QUEST_COUNT", params: [{ name: "count", label: "Сколько заданий", default: 50 }] },
    { value: "level", label: "Достичь уровня", type: "REACH_LEVEL", params: [{ name: "level", label: "Уровень", default: 80 }] },
    { value: "skill", label: "Достичь уровня навыка", type: "REACH_SKILL_LEVEL", params: [{ name: "skill", label: "Номер навыка (SkillLine)", default: 164 }, { name: "level", label: "Значение навыка", default: 450 }] },
    { value: "achievement", label: "Получить другое достижение", type: "COMPLETE_ACHIEVEMENT", params: [{ name: "achievement", label: "Номер достижения", default: 0 }] },
    { value: "cast", label: "Применить заклинание", type: "CAST_SPELL", params: [{ name: "spell", label: "Заклинание", kind: "spell" }, { name: "count", label: "Сколько раз", default: 1 }] },
    { value: "learn", label: "Изучить заклинание", type: "LEARN_SPELL", params: [{ name: "spell", label: "Заклинание", kind: "spell" }] },
    { value: "loot", label: "Добыть предмет", type: "LOOT_ITEM", params: [{ name: "item", label: "Предмет", kind: "item" }, { name: "count", label: "Сколько", default: 1 }] },
    { value: "own", label: "Иметь предмет в сумках", type: "OWN_ITEM", params: [{ name: "item", label: "Предмет", kind: "item" }, { name: "count", label: "Сколько", default: 1 }] },
    { value: "equip", label: "Надеть предмет", type: "EQUIP_ITEM", params: [{ name: "item", label: "Предмет", kind: "item" }, { name: "count", label: "Сколько раз", default: 1 }] },
    { value: "use", label: "Использовать предмет", type: "USE_ITEM", params: [{ name: "item", label: "Предмет", kind: "item" }, { name: "count", label: "Сколько раз", default: 1 }] },
    { value: "reputation", label: "Набрать репутацию", type: "GAIN_REPUTATION", params: [{ name: "faction", label: "Номер фракции", default: 0 }, { name: "amount", label: "Сколько репутации", default: 42000 }] },
    { value: "exalted", label: "Стать превознесённым у N фракций", type: "GAIN_EXALTED_REPUTATION", params: [{ name: "count", label: "Сколько фракций", default: 1 }] },
    { value: "emote", label: "Показать эмоцию", type: "DO_EMOTE", params: [{ name: "emote", label: "Номер эмоции", default: 0 }, { name: "count", label: "Сколько раз", default: 1 }] },
    { value: "killedBy", label: "Быть убитым существом", type: "KILLED_BY_CREATURE", params: [{ name: "creature", label: "Кем", kind: "creature" }] },
    { value: "explore", label: "Исследовать область карты", type: "EXPLORE_AREA", params: [{ name: "overlay", label: "Номер области (WorldMapOverlay)", default: 0 }] },
];

export const ACHIEVEMENT_COMMON_FIELDS = [
    { name: "name", label: "Название", type: "loc", required: true },
    { name: "description", label: "Описание", type: "locLong" },
    { name: "icon", label: "Иконка", type: "icon" },
];

export const ACHIEVEMENT_RECIPES = [
    {
        id: "achievement",
        label: "Достижение",
        hint: "Условия, очки и награда.",
        emoji: "🏆",
        fields: [
            { name: "points", label: "Очки достижений", type: "number", default: 10, min: 0, max: 100 },
            { name: "faction", label: "Для кого", type: "select", default: "Both", options: [
                { value: "Both", label: "Обе фракции" },
                { value: "Alliance", label: "Только Альянс" },
                { value: "Horde", label: "Только Орда" },
            ] },
            { name: "category", label: "Категория (номер AchievementCategory)", type: "number", default: 92, min: 0, hint: "92 — «Общие». Свои категории можно создать в разделе «Всё остальное»." },
            { name: "hidden", label: "Скрытое, пока не выполнено", type: "bool", default: false },
            { name: "criteria", label: "Условия выполнения", type: "criteria", default: [] },
            { name: "requireAll", label: "Нужны все условия (иначе — любое одно)", type: "bool", default: true },
            { name: "rewardTitle", label: "Награда: звание (номер CharTitles)", type: "number", default: 0, min: 0 },
            { name: "rewardItem", label: "Награда: предмет", type: "item", default: 0 },
            { name: "rewardMailSender", label: "Письмо от существа (номер, 0 — без письма)", type: "creature", default: 0 },
            { name: "rewardMailSubject", label: "Тема письма", type: "loc", default: { ru: "", en: "" } },
            { name: "rewardMailBody", label: "Текст письма", type: "locLong", default: { ru: "", en: "" } },
        ],
        build(entity, values) {
            return {
                kind: "achievement",
                id: entity.id,
                name: entity.name ?? { ru: "", en: "" },
                description: entity.description ?? { ru: "", en: "" },
                icon: entity.icon ?? "",
                comment: "Достижение",
                points: numberOr(values.points, 10),
                faction: values.faction ?? "Both",
                category: numberOr(values.category, 92),
                hidden: Boolean(values.hidden),
                requireAll: values.requireAll !== false,
                criteria: (Array.isArray(values.criteria) ? values.criteria : []).filter((entry) => entry && entry.type).slice(0, 20),
                rewardTitle: numberOr(values.rewardTitle, 0),
                rewardItem: refOr(values.rewardItem, 0),
                mail:
                    hasRef(values.rewardMailSender)
                        ? { sender: refOr(values.rewardMailSender, 0), subject: values.rewardMailSubject ?? {}, body: values.rewardMailBody ?? {} }
                        : null,
            };
        },
    },
];

export function buildAchievementIR(entity) {
    const recipe = ACHIEVEMENT_RECIPES[0];
    const values = { ...recipeDefaults(recipe), ...(entity.params ?? {}) };
    const ir = recipe.build(entity, values);
    ir.recipeId = recipe.id;
    ir.recipeLabel = recipe.label;
    return ir;
}
