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
