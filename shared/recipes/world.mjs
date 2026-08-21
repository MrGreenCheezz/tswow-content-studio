// Рецепты раздела «Мир и события»: игровые события по расписанию, рыбалка
// в зоне, маршруты полётов.

import { hasRef, numberOr, numberRefOr, recipeDefaults, refOr, withNotes } from "./common.mjs";

export const WORLD_COMMON_FIELDS = [
    { name: "name", label: "Название", type: "loc", required: true, hint: "Для события — описание в базе; для маршрута — подпись в коде." },
];

const MONTHS = ["январь", "февраль", "март", "апрель", "май", "июнь", "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь"].map((label, index) => ({ value: index + 1, label }));
const WEEKDAYS = [
    { value: "MONDAY", label: "понедельник" },
    { value: "TUESDAY", label: "вторник" },
    { value: "WEDNESDAY", label: "среда" },
    { value: "THURSDAY", label: "четверг" },
    { value: "FRIDAY", label: "пятница" },
    { value: "SATURDAY", label: "суббота" },
    { value: "SUNDAY", label: "воскресенье" },
];

const cleanPoints = (list, limit = 60) =>
    (Array.isArray(list) ? list : [])
        .filter((point) => point && Number.isFinite(Number(point.x)) && Number.isFinite(Number(point.y)))
        .slice(0, limit)
        .map((point) => ({ map: numberOr(point.map, 0), x: numberOr(point.x, 0), y: numberOr(point.y, 0), z: numberOr(point.z, 0), o: numberOr(point.o, 0) }));

export const WORLD_RECIPES = [
    {
        id: "game-event",
        label: "Игровое событие",
        hint: "Праздник или событие по расписанию: пока оно идёт, в мире появляются связанные существа, объекты и задания.",
        emoji: "🎉",
        fields: [
            { name: "schedule", label: "Как часто", type: "select", default: "yearly", options: [
                { value: "yearly", label: "Раз в год (с даты)" },
                { value: "weekly", label: "Раз в неделю (в день недели)" },
                { value: "daily", label: "Каждый день (в час)" },
                { value: "hourly", label: "Каждый час" },
                { value: "once", label: "Один раз (с даты по дату)" },
            ] },
            { name: "month", label: "Месяц начала", type: "select", options: MONTHS, default: 12 },
            { name: "day", label: "День месяца", type: "number", default: 20, min: 1, max: 31 },
            { name: "weekday", label: "День недели (для еженедельного)", type: "select", options: WEEKDAYS, default: "SATURDAY" },
            { name: "hour", label: "Час начала (0–23)", type: "number", default: 0, min: 0, max: 23 },
            { name: "minute", label: "Минута начала", type: "number", default: 0, min: 0, max: 59 },
            { name: "year", label: "Год (для разового)", type: "number", default: 2026, min: 2000, max: 2100 },
            { name: "durationHours", label: "Длительность, часов", type: "number", default: 336, min: 1, hint: "336 часов = 14 дней. Для еженедельного/ежедневного события длительность должна быть короче периода." },
            { name: "worldEvent", label: "Мировое событие (виден прогресс в календаре)", type: "bool", default: false },
        ],
        build(entity, values) {
            return {
                kind: "world",
                mode: "game-event",
                id: entity.id,
                name: entity.name ?? {},
                comment: "Игровое событие по расписанию",
                schedule: values.schedule ?? "yearly",
                month: numberOr(values.month, 12),
                day: Math.min(31, Math.max(1, numberOr(values.day, 1))),
                weekday: values.weekday ?? "SATURDAY",
                hour: Math.min(23, Math.max(0, numberOr(values.hour, 0))),
                minute: Math.min(59, Math.max(0, numberOr(values.minute, 0))),
                year: numberOr(values.year, 2026),
                durationHours: Math.max(1, numberOr(values.durationHours, 24)),
                worldEvent: Boolean(values.worldEvent),
            };
        },
    },
    {
        id: "fishing",
        label: "Рыбалка в зоне",
        hint: "Что ловится в зоне или подзоне (открытая вода): рыба, сундучки, редкие находки.",
        emoji: "🎣",
        fields: [
            { name: "area", label: "Зона или подзона", type: "area", default: 0, hint: "Выберите зону из справочника (AreaTable). Подзона перекрывает добычу зоны." },
            { name: "loot", label: "Что ловится", type: "lootList", default: [] },
            { name: "replace", label: "Заменить существующую добычу зоны (иначе — дополнить)", type: "bool", default: false },
            { name: "skill", label: "Мин. навык рыбалки в зоне (0 — не менять)", type: "number", default: 0, min: 0, max: 500 },
        ],
        build(entity, values) {
            return {
                kind: "world",
                mode: "fishing",
                id: entity.id,
                name: entity.name ?? {},
                comment: "Рыбалка: добыча зоны",
                area: numberOr(values.area, 0),
                replace: Boolean(values.replace),
                skill: numberOr(values.skill, 0),
                loot: (Array.isArray(values.loot) ? values.loot : [])
                    .filter((row) => hasRef(row?.item))
                    .slice(0, 40)
                    .map((row) => ({ item: refOr(row.item, 0), chance: Math.min(100, Math.max(0.01, numberOr(row.chance, 100))), min: Math.max(1, numberOr(row.min, 1)), max: Math.max(1, numberOr(row.max, 1)), group: Math.max(0, numberOr(row.group, 0)) })),
            };
        },
    },
    {
        id: "flight-path",
        label: "Маршрут полёта",
        hint: "Две площадки распорядителей полётов и путь между ними (в обе стороны).",
        emoji: "🦅",
        fields: [
            { name: "startName", label: "Площадка А: название", type: "loc", default: { ru: "", en: "" } },
            // required: без обеих точек маршрут не создаётся вовсе — генератор печатает
            // только комментарий. Звёздочка в форме и предупреждение сборки говорят об
            // этом заранее, а не после того, как человек нажал «Собрать код».
            { name: "startPos", label: "Площадка А: точка", type: "spawns", default: [], required: true, requiredNote: "", hint: "Одна точка: где стоит распорядитель полётов и куда садится маунт." },
            { name: "endName", label: "Площадка Б: название", type: "loc", default: { ru: "", en: "" } },
            { name: "endPos", label: "Площадка Б: точка", type: "spawns", default: [], required: true, requiredNote: "" },
            { name: "points", label: "Промежуточные точки полёта (от А к Б)", type: "flightPoints", default: [] },
            { name: "costCopper", label: "Стоимость, медь", type: "number", default: 500, min: 0, hint: "100 меди = 1 серебро, 10000 = 1 золото." },
            { name: "mount", label: "Существо-маунт (0 — грифон/виверна по умолчанию)", type: "creature", default: 0 },
            { name: "flightMasters", label: "Поставить распорядителей полётов на площадках", type: "bool", default: true },
            { name: "flightMasterTemplate", label: "Существо-образец распорядителя", type: "creature", default: 352, hint: "Копируется внешний вид и фракция. 352 — Дунгар Долгопив, распорядитель грифонов (Штормград)." },
        ],
        build(entity, values) {
            const start = cleanPoints(values.startPos, 1)[0];
            const end = cleanPoints(values.endPos, 1)[0];
            // Оба существа генератор печатает числами (std.Taxi.createBi(..., mount, ...) и
            // std.CreatureTemplates.create(..., образец)) — ссылку на своё существо там
            // напечатать нечем, поэтому предупреждаем вместо тихой замены на 0.
            const notes = [];
            return withNotes(
                {
                    kind: "world",
                    mode: "flight-path",
                    id: entity.id,
                    name: entity.name ?? {},
                    comment: "Маршрут полёта между двумя площадками",
                    startName: values.startName ?? {},
                    endName: values.endName ?? {},
                    start,
                    end,
                    points: cleanPoints(values.points, 60),
                    costCopper: Math.max(0, numberOr(values.costCopper, 0)),
                    mount: numberRefOr(values.mount, 0, notes, "Существо-маунт"),
                    flightMasters: Boolean(values.flightMasters),
                    flightMasterTemplate: numberRefOr(values.flightMasterTemplate, 352, notes, "Существо-образец распорядителя"),
                    notes,
                },
                notes,
            );
        },
    },
];

export function buildWorldIR(entity) {
    const recipe = WORLD_RECIPES.find((item) => item.id === entity.recipe) ?? WORLD_RECIPES[0];
    const values = { ...recipeDefaults(recipe), ...(entity.params ?? {}) };
    const ir = recipe.build(entity, values);
    ir.recipeId = recipe.id;
    ir.recipeLabel = recipe.label;
    return ir;
}
