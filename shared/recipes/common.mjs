// Общие помощники рецептов: значения по умолчанию и мелкие утилиты.

import { isLocalRef } from "../model.mjs";

export function numberOr(value, fallback) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
}

/** Ссылка на запись: число или { local, id } — локальная ссылка сохраняется как есть. */
export function refOr(value, fallback = 0) {
    if (isLocalRef(value)) return value;
    return numberOr(value, fallback);
}

/** Есть ли ссылка (число > 0 или локальная). */
export function hasRef(value) {
    return isLocalRef(value) || Number(value) > 0;
}

/**
 * Поле, которое генератор печатает числом и напечатать `КОНСТАНТА.ID` в нём не умеет
 * (например, основа записи или маунт маршрута). Локальную ссылку сюда подставить нельзя,
 * поэтому вместо тихой потери значения возвращаем запасное число и копим предупреждение:
 * рецепт допишет его в комментарий записи, и оно попадёт и в предпросмотр, и в файл.
 * @param {*} value значение из формы
 * @param {number} fallback чем заменить локальную ссылку
 * @param {string[]} notes куда сложить предупреждение
 * @param {string} label как поле называется в форме
 */
export function numberRefOr(value, fallback, notes, label) {
    if (isLocalRef(value)) {
        notes.push(`Внимание: в поле «${label}» выбрана запись этого же модуля, а тут нужен номер из базы игры — оставлено ${fallback}.`);
        return fallback;
    }
    return numberOr(value, fallback);
}

/**
 * Дописать предупреждения рецепта в комментарий записи (генератор печатает его
 * под заголовком блока) и оставить их в `ir.notes` — оттуда generateModule
 * поднимает их в общий список предупреждений сборки, видимый в интерфейсе.
 */
export function withNotes(ir, notes) {
    if (!notes?.length) return ir;
    ir.comment = [ir.comment, ...notes].filter(Boolean).join("\n");
    // Часто вызывается как withNotes(ir, ir.notes) — повторов быть не должно
    ir.notes = [...new Set([...(ir.notes ?? []), ...notes])];
    return ir;
}

export function labelOf(options, value) {
    return options.find((option) => option.value === value)?.label ?? value;
}

/** Типы полей, которые ссылаются на другую запись игры или модуля. */
const REFERENCE_TYPES = new Set(["spell", "item", "creature", "gameobject", "quest", "area", "localOrNumber"]);

/** Пусто ли значение поля — по типу поля, а не «на глазок». */
function isEmptyValue(field, value) {
    if (REFERENCE_TYPES.has(field.type)) return !hasRef(value);
    if (field.type === "number" || field.type === "percent" || field.type === "seconds") return !(Number(value) > 0);
    if (Array.isArray(value)) return value.length === 0;
    if (field.type === "loc" || field.type === "locLong") {
        if (typeof value === "string") return !value.trim();
        return !value || !Object.values(value).some((text) => typeof text === "string" && text.trim());
    }
    return !String(value ?? "").trim();
}

/**
 * Предупреждения о пустых обязательных полях рецепта.
 *
 * Раньше каждый эмиттер решал это сам, и получалась асимметрия: у существ,
 * объектов и заданий пустая ссылка честно порождала предупреждение, а у
 * заклинаний и глифа — нет. Заклинание «обучение» с пустым полем печатало
 * `.LearntSpell.set(0)` и молчало: код собирался, в игре не работал, и узнать
 * об этом было неоткуда.
 *
 * Проверка одна на все рецепты и опирается на тот же признак `required`,
 * которым форма помечает поле звёздочкой, — значит, новый рецепт получает её
 * бесплатно и рассинхронизироваться им неоткуда.
 */
export function requiredNotes(recipe, values) {
    const notes = [];
    for (const field of recipe?.fields ?? []) {
        if (!field.required) continue;
        if (!isEmptyValue(field, values?.[field.name])) continue;
        // Пустая строка в requiredNote — «поле обязательное, но говорит о нём
        // генератор сам». Так у маршрута полёта форма ставит звёздочку, а
        // человек не получает два сообщения об одной и той же беде.
        if (field.requiredNote === "") continue;
        // Рецепт может знать последствие точнее общей фразы.
        notes.push(field.requiredNote ?? `Не заполнено обязательное поле «${field.label}» — без него запись создастся, но работать не будет.`);
    }
    return notes;
}

function defaultForType(field) {
    switch (field.type) {
        case "bool":
            return false;
        case "number":
        case "seconds":
        case "percent":
            return 0;
        case "schoolMask":
        case "attributes":
        case "effects":
        case "statList":
        case "itemSpells":
        case "sockets":
        case "goData":
            return [];
        case "select":
            return field.options?.[0]?.value ?? "";
        case "loc":
        case "locLong":
            return { ru: "", en: "" };
        default:
            return "";
    }
}

function cloneValue(value) {
    if (Array.isArray(value)) return value.map(cloneValue);
    if (value && typeof value === "object") return { ...value };
    return value;
}

/** Значения по умолчанию для всех полей рецепта. */
export function recipeDefaults(recipe) {
    const values = {};
    for (const field of recipe.fields) {
        values[field.name] = cloneValue(field.default ?? defaultForType(field));
    }
    return values;
}
