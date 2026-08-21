// Язык игрового контента на стороне браузера.
//
// Настройка приходит один раз с состоянием студии, а нужна почти везде: в форме
// (какие поля рисовать и какое из них обязательное), в списке модуля, в бейджах
// ссылок, в редакторе талантов. Держать её в state.* и протаскивать параметром
// через десяток модулей — лишний шум, поэтому она живёт здесь.
//
// Это НЕ язык интерфейса (shared/i18n.mjs): человек может работать в английском
// интерфейсе и писать контент по-русски, и наоборот.

import { DEFAULT_VISIBLE, isLocaleCode, locText, visibleLocales } from "/shared/locales.mjs";

let primary = "ru";
let visible = [...DEFAULT_VISIBLE];

/** Принять настройку из /api/state. */
export function setLocaleConfig(config = {}) {
    primary = isLocaleCode(config.primaryLocale) ? config.primaryLocale : "ru";
    const wanted = Array.isArray(config.locales) ? config.locales.filter(isLocaleCode) : [];
    visible = wanted.length > 0 ? wanted : [...DEFAULT_VISIBLE];
}

/** Главный язык контента: на нём заполняется обязательное поле записи. */
export function primaryLocale() {
    return primary;
}

/** Языки, которые показывает форма. Главный всегда первый. */
export function formLocales() {
    return visibleLocales(primary, visible);
}

/**
 * Имя записи для показа. Одна точка на всю студию: раньше по всему коду стояло
 * `entity.name?.ru`, и у англоязычного список модуля состоял из идентификаторов.
 */
export function entityName(entity) {
    return locText(entity?.name, primary);
}

/** Имя записи или её идентификатор, если имени нет ни на одном языке. */
export function entityLabel(entity) {
    return entityName(entity) || entity?.id || "";
}

/** Любой локализованный текст записи (описание, подпись) на языке показа. */
export function textOf(value) {
    return locText(value, primary);
}

/**
 * Подходит ли запись под строку поиска в списке модуля.
 *
 * Ищем по имени на ВСЕХ заполненных языках, а не только на языке показа: человек
 * помнит запись под тем именем, которое сам ей дал, и не обязан помнить, в какое
 * поле его вписал.
 */
export function matchesName(entity, needle) {
    const text = String(needle ?? "").trim().toLowerCase();
    if (!text) return true;
    if (String(entity?.id ?? "").toLowerCase().includes(text)) return true;
    const name = entity?.name;
    if (typeof name === "string") return name.toLowerCase().includes(text);
    if (!name || typeof name !== "object") return false;
    return Object.values(name).some((value) => typeof value === "string" && value.toLowerCase().includes(text));
}

/**
 * Записать текст в главный язык записи, не потеряв остальные.
 * @param {object|string|undefined} value прежнее значение
 */
export function withPrimary(value, text) {
    const base = value && typeof value === "object" ? { ...value } : {};
    base[primary] = text;
    return base;
}
