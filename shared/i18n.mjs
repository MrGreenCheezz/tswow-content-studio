// Локализация интерфейса студии. Исходный язык кода — русский, поэтому ключом
// перевода служит сама русская строка: t("Сохранить") → "Save". Строки с
// подстановками хранятся как шаблоны с {1}, {2}… ("Файлов: {1}") — при промахе
// точного поиска t() подбирает шаблон по регулярному выражению и переводит
// захваченные куски рекурсивно (там могут быть свои русские сообщения).
//
// Одна и та же реализация работает в браузере (web/ui.mjs прогоняет через t()
// все текстовые дети и подписи h()) и на сервере (сообщения API, комментарии
// в сгенерированном коде). Словарь — shared/i18n/en.json ({ru: en}).

const CYRILLIC = /[А-Яа-яЁё]/;
const PLACEHOLDER = /\{(\d+)\}/g;
/** Буква или цифра — по ним проверяется граница слова при подборе ключа. */
const WORDY = /[\p{L}\p{N}]/u;

/**
 * Длиннее этого — приблизительные стратегии (шаблон, обвязка, префикс, разбиение
 * по знакам) не запускаются. Такие строки в интерфейсе не встречаются, а вот
 * сгенерированный текст в несколько килобайт легко: на нём перебор шаблонов с
 * ленивыми квантификаторами и рекурсивное деление по разделителям стоят
 * непозволительно дорого, а результат всё равно был бы «как есть».
 * Точный поиск и построчный перевод работают для строк любой длины.
 */
const FALLBACK_LIMIT = 400;

/** Ограничение глубины рекурсии: приблизительные стратегии переводят куски через t(). */
const MAX_DEPTH = 8;
let depth = 0;

const state = {
    language: "ru",
    dictionary: {},
    /** Шаблоны словаря: [{regex, translation, weight}] — по убыванию длины статичной части. */
    patterns: null,
    prefixIndex: null,
    cache: new Map(),
};

export const LANGUAGES = [
    { code: "ru", label: "Русский" },
    { code: "en", label: "English" },
];

/** Текущий язык ("ru" — как в исходниках, перевода нет). */
export function getLanguage() {
    return state.language;
}

/**
 * Установить язык и словарь. Для "ru" словарь не нужен.
 * @param {string} language
 * @param {Record<string,string>} [dictionary] пары «русский текст → перевод»
 */
export function setLanguage(language, dictionary) {
    state.language = language === "en" ? "en" : "ru";
    if (dictionary && typeof dictionary === "object") state.dictionary = dictionary;
    state.patterns = null;
    state.prefixIndex = null;
    state.cache.clear();
}

/** Словарь целиком (для отладки и проверки покрытия). */
export function dictionary() {
    return state.dictionary;
}

function escapeRegex(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Собрать регулярные выражения из шаблонных ключей словаря (лениво, один раз на словарь). */
function compilePatterns() {
    const list = [];
    for (const [key, translation] of Object.entries(state.dictionary)) {
        if (!key.includes("{") || !PLACEHOLDER.test(key)) {
            PLACEHOLDER.lastIndex = 0;
            continue;
        }
        PLACEHOLDER.lastIndex = 0;
        const parts = key.split(/\{\d+\}/);
        const order = [...key.matchAll(/\{(\d+)\}/g)].map((match) => Number(match[1]));
        const staticLength = parts.join("").trim().length;
        // Ключ из одних подстановок («{1}», «{1} {2}») подходит к любому тексту, а его
        // «перевод» — тот же самый текст, отданный обратно в t(): это бесконечная
        // рекурсия и переполнение стека. Такие ключи в словарь не берём вовсе.
        if (staticLength === 0) continue;
        // Статичные куски должны совпадать по границам слов: «{1} м{2}» не должен ловить « модуля»
        const guarded = parts.map((part) => {
            if (!part) return "";
            const head = /^[\p{L}\p{N}]/u.test(part) ? "(?<![\\p{L}\\p{N}])" : "";
            const tail = /[\p{L}\p{N}]$/u.test(part) ? "(?![\\p{L}\\p{N}])" : "";
            return head + escapeRegex(part) + tail;
        });
        // Шаблон только из подстановок («{1} ({2})») ловит что угодно — оставляем в самом конце
        const source = `^${guarded.join("([\\s\\S]*?)")}$`;
        let regex;
        try {
            regex = new RegExp(source, "u");
        } catch {
            continue;
        }
        list.push({ regex, translation, order, weight: staticLength });
    }
    list.sort((a, b) => b.weight - a.weight);
    state.patterns = list;
    return list;
}

/** Подстановка именованных/числовых параметров: "Файлов: {n}" + {n: 3}. */
function format(text, params) {
    if (!params || typeof text !== "string") return text;
    return text.replace(/\{([A-Za-z0-9_]+)\}/g, (whole, name) => (params[name] === undefined ? whole : String(params[name])));
}

/**
 * Перевести строку. Русский язык — возвращает как есть (только подставив params).
 * Незнакомые строки возвращаются без изменений: интерфейс никогда не ломается из-за
 * отсутствия перевода, просто остаётся русским.
 * @param {string} text русский текст (ключ) или шаблон с {name}
 * @param {Record<string, unknown>} [params] подстановки {name}
 */
export function t(text, params) {
    if (typeof text !== "string" || !text) return text;
    if (state.language === "ru") return format(text, params);
    if (!CYRILLIC.test(text)) return format(text, params);
    const exact = state.dictionary[text];
    if (exact !== undefined) return format(exact, params);
    // Пробелы по краям и знак препинания на конце не должны мешать точному поиску
    const trimmed = /^(\s*)([\s\S]*?)(\s*)$/.exec(text);
    if (trimmed && trimmed[2] !== text) {
        const core = state.dictionary[trimmed[2]];
        if (core !== undefined) return trimmed[1] + format(core, params) + trimmed[3];
    }
    // Та же строка с другой первой буквой («кольцо» ↔ «Кольцо»): переводим и возвращаем регистр
    const first = text[0];
    const swapped = first === first.toLowerCase() ? first.toUpperCase() : first.toLowerCase();
    if (swapped !== first) {
        const variant = state.dictionary[swapped + text.slice(1)];
        if (variant !== undefined && /^\p{L}/u.test(variant)) {
            const restored = (first === first.toLowerCase() ? variant[0].toLowerCase() : variant[0].toUpperCase()) + variant.slice(1);
            return format(restored, params);
        }
    }
    const cached = state.cache.get(text);
    if (cached !== undefined) return format(cached, params);
    // Дальше начинаются приблизительные стратегии: они переводят куски строки через t(),
    // то есть рекурсивно. Счётчик глубины общий на модуль — рекурсия идёт не через
    // параметр, а через новый вызов t(), и локальным его не удержать.
    if (depth >= MAX_DEPTH) return format(text, params);
    depth++;
    try {
        // Многострочный текст (например, шапка сгенерированного файла) переводится построчно
        if (text.includes("\n")) {
            const joined = text.split("\n").map((line) => t(line)).join("\n");
            state.cache.set(text, joined);
            return format(joined, params);
        }
        if (text.length > FALLBACK_LIMIT) return format(text, params);
        const translated = translateByPattern(text) ?? translateByAffix(text) ?? translateByPrefix(text) ?? translateByTail(text) ?? text;
        if (state.cache.size > 5000) state.cache.clear();
        state.cache.set(text, translated);
        return format(translated, params);
    } finally {
        depth--;
    }
}

/** Подбор шаблона «Файлов: {1}» → перевод с рекурсивным переводом захваченных частей. */
function translateByPattern(text) {
    const patterns = state.patterns ?? compilePatterns();
    for (const pattern of patterns) {
        const match = pattern.regex.exec(text);
        if (!match) continue;
        const captured = match.slice(1).map((part) => (CYRILLIC.test(part) ? t(part) : part));
        return pattern.translation.replace(/\{(\d+)\}/g, (whole, index) => {
            const position = pattern.order.indexOf(Number(index));
            return position >= 0 && captured[position] !== undefined ? captured[position] : whole;
        });
    }
    return null;
}

/**
 * Текст с «обвязкой» без букв: «✨ Заклинания», «+ Новое заклинание», «(необязательно)»,
 * «Сохранить…» — переводим сердцевину, обвязку оставляем.
 */
function translateByAffix(text) {
    const match = /^([^\p{L}\p{N}]*)([\s\S]*?)([^\p{L}\p{N}]*)$/u.exec(text);
    if (!match || (!match[1] && !match[3]) || !match[2]) return null;
    const [, prefix, core, suffix] = match;
    // Сначала точные ключи без обвязки (в любой комбинации), чтобы не резать «(аддон)» и «….»
    if (prefix) {
        const value = state.dictionary[text.slice(prefix.length)];
        if (value !== undefined) return prefix + value;
    }
    if (suffix) {
        const value = state.dictionary[text.slice(0, text.length - suffix.length)];
        if (value !== undefined) return value + suffix;
    }
    if (prefix && suffix) {
        const value = state.dictionary[core];
        if (value !== undefined) return prefix + value + suffix;
    }
    // Обвязка в начале (эмодзи, «+ », «— ») — переводим остаток целиком, хвост не трогаем
    if (prefix) {
        const rest = text.slice(prefix.length);
        const translated = t(rest);
        if (translated !== rest) return prefix + translated;
    }
    return null;
}

/**
 * Склейка литералов ("Когда закончите — … " + "а «Проверить»…"): ищем самый длинный ключ,
 * с которого начинается текст, переводим его и рекурсивно — остаток. Индекс по первым
 * символам, чтобы не перебирать весь словарь.
 *
 * Совпадение обязано заканчиваться на границе слова: иначе ключ «Телепорт» ловит начало
 * слова «Телепортация», и получается «Teleportация в столицу».
 */
function translateByPrefix(text) {
    if (text.length < 12) return null;
    if (!state.prefixIndex) {
        state.prefixIndex = new Map();
        for (const key of Object.keys(state.dictionary)) {
            if (key.length < 8 || key.includes("{")) continue;
            const bucket = key.slice(0, 6);
            const list = state.prefixIndex.get(bucket) ?? [];
            list.push(key);
            state.prefixIndex.set(bucket, list);
        }
        for (const list of state.prefixIndex.values()) list.sort((a, b) => b.length - a.length);
    }
    const candidates = state.prefixIndex.get(text.slice(0, 6));
    if (!candidates) return null;
    for (const key of candidates) {
        if (key.length >= text.length || !text.startsWith(key)) continue;
        const rest = text.slice(key.length);
        // Ключ кончился буквой, а текст продолжается буквой — значит, мы разрезали слово.
        if (WORDY.test(key[key.length - 1]) && WORDY.test(rest[0])) continue;
        return state.dictionary[key] + (CYRILLIC.test(rest) ? t(rest) : rest);
    }
    return null;
}

/**
 * Составные строки «A: B» / «A — B» / «A. B» — переводим по кускам, если куски знакомы
 * (типично для сообщений вида «Ошибка: <текст>» и «Готово. Файлов: 3»).
 */
function translateByTail(text) {
    // Сначала границы предложений, потом «ключ: значение», потом перечисления
    for (const separator of [". ", " — ", " · ", "; ", ": ", ", ", " ("]) {
        const at = text.indexOf(separator);
        if (at <= 0) continue;
        const head = text.slice(0, at);
        const tail = text.slice(at + separator.length);
        const headTranslated = t(head);
        const tailTranslated = t(tail);
        if (headTranslated !== head || tailTranslated !== tail) return headTranslated + separator + tailTranslated;
    }
    return null;
}

/** Есть ли в строке кириллица (быстрая проверка «надо ли переводить»). */
export function hasCyrillic(text) {
    return typeof text === "string" && CYRILLIC.test(text);
}
