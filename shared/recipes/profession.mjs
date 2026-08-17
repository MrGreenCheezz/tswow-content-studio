// Рецепты ремесла: рецепт крафта для существующей профессии и новая профессия.

import { hasRef, numberOr, recipeDefaults, refOr } from "./common.mjs";

/** Стандартные профессии 3.3.5 (номера SkillLine). */
export const PROFESSIONS = [
    { value: 164, label: "Кузнечное дело" },
    { value: 165, label: "Кожевничество" },
    { value: 171, label: "Алхимия" },
    { value: 185, label: "Кулинария" },
    { value: 186, label: "Горное дело (плавка)" },
    { value: 197, label: "Портняжное дело" },
    { value: 202, label: "Инженерное дело" },
    { value: 333, label: "Наложение чар" },
    { value: 755, label: "Ювелирное дело" },
    { value: 773, label: "Начертание" },
    { value: 129, label: "Первая помощь" },
    { value: 356, label: "Рыбная ловля" },
];

export const PROFESSION_TIERS = [
    { value: "Apprentice", label: "Ученик (1–75)" },
    { value: "Journeyman", label: "Подмастерье (75–150)" },
    { value: "Expert", label: "Умелец (150–225)" },
    { value: "Artisan", label: "Искусник (225–300)" },
    { value: "Master", label: "Мастер (300–375)" },
    { value: "Grand Master", label: "Великий мастер (375–450)" },
];

export const PROFESSION_COMMON_FIELDS = [
    { name: "name", label: "Название", type: "loc", required: true, hint: "Для рецепта — название заклинания создания; для профессии — её имя." },
    { name: "description", label: "Описание", type: "locLong" },
];

export const PROFESSION_RECIPES = [
    {
        id: "craft",
        label: "Рецепт для существующей профессии",
        hint: "Например, новый меч в кузнечном деле или зелье в алхимии.",
        emoji: "⚒️",
        fields: [
            { name: "profession", label: "Профессия", type: "select", options: PROFESSIONS, default: 164 },
            { name: "customProfession", label: "…или своя профессия (из модуля или по номеру)", type: "localOrNumber", localKind: "profession", default: 0 },
            { name: "output", label: "Что создаётся", type: "item", required: true },
            { name: "outputCount", label: "Сколько штук за раз", type: "number", default: 1, min: 1 },
            { name: "reagents", label: "Реагенты", type: "itemList", default: [] },
            { name: "learnTier", label: "Ступень, на которой рецепт выучивается сам", type: "select", options: PROFESSION_TIERS, default: "Apprentice" },
            { name: "yellow", label: "Навык, с которого рецепт жёлтый", type: "number", default: 50, min: 1, max: 450, hint: "До этого значения рецепт оранжевый и всегда даёт очко навыка." },
            { name: "gray", label: "Навык, с которого рецепт серый", type: "number", default: 90, min: 1, max: 450, hint: "После этого значения очков навыка уже не даёт." },
            { name: "castTime", label: "Время изготовления, с", type: "seconds", default: 3, step: 0.5 },
            { name: "focus", label: "Нужно стоять у рабочего места (SpellFocus)", type: "select", default: 0, options: [
                { value: 0, label: "Не нужно" },
                { value: 1, label: "Наковальня" },
                { value: 3, label: "Кузница" },
                { value: 4, label: "Костёр" },
                { value: 16, label: "Ткацкий станок" },
                { value: 24, label: "Алхимическая лаборатория" },
            ] },
        ],
        build(entity, values) {
            const professionId = hasRef(values.customProfession) ? refOr(values.customProfession, 0) : numberOr(values.profession, 164);
            return {
                kind: "profession",
                mode: "craft",
                id: entity.id,
                name: entity.name ?? { ru: "", en: "" },
                description: entity.description ?? { ru: "", en: "" },
                comment: `Рецепт: ${PROFESSIONS.find((option) => option.value === professionId)?.label ?? (typeof professionId === "object" ? "своя профессия из модуля" : `профессия ${professionId}`)}`,
                professionId,
                output: refOr(values.output, 0),
                outputCount: Math.max(1, numberOr(values.outputCount, 1)),
                reagents: (Array.isArray(values.reagents) ? values.reagents : [])
                    .filter((entry) => hasRef(entry?.item))
                    .slice(0, 8)
                    .map((entry) => ({ item: refOr(entry.item, 0), count: Math.max(1, numberOr(entry.count, 1)) })),
                learnTier: values.learnTier || "Apprentice",
                yellow: numberOr(values.yellow, 50),
                gray: numberOr(values.gray, 90),
                castTimeMs: Math.round(numberOr(values.castTime, 3) * 1000),
                focus: numberOr(values.focus, 0),
            };
        },
    },
    {
        id: "new-profession",
        label: "Новая профессия",
        hint: "Своя линия навыка со ступенями от ученика до великого мастера.",
        emoji: "🧵",
        fields: [
            { name: "crafting", label: "Есть окно крафта (как у кузнеца)", type: "bool", default: true },
            { name: "tiers", label: "Сколько ступеней", type: "number", default: 6, min: 1, max: 6 },
        ],
        build(entity, values) {
            const tierNames = ["Ученик", "Подмастерье", "Умелец", "Искусник", "Мастер", "Великий мастер"];
            const tierNamesEn = ["Apprentice", "Journeyman", "Expert", "Artisan", "Master", "Grand Master"];
            const count = Math.min(6, Math.max(1, numberOr(values.tiers, 6)));
            return {
                kind: "profession",
                mode: "new",
                id: entity.id,
                name: entity.name ?? { ru: "", en: "" },
                description: entity.description ?? { ru: "", en: "" },
                comment: "Новая профессия",
                crafting: Boolean(values.crafting),
                ranks: Array.from({ length: count }, (_, index) => ({
                    id: `${entity.id}-rank-${index + 1}`,
                    maxSkill: 75 * (index + 1),
                    ru: tierNames[index],
                    en: tierNamesEn[index],
                })),
            };
        },
    },
];

export function buildProfessionIR(entity) {
    const recipe = PROFESSION_RECIPES.find((item) => item.id === entity.recipe) ?? PROFESSION_RECIPES[0];
    const values = { ...recipeDefaults(recipe), ...(entity.params ?? {}) };
    const ir = recipe.build(entity, values);
    ir.recipeId = recipe.id;
    ir.recipeLabel = recipe.label;
    return ir;
}
