// Языки игрового контента.
//
// Раньше запись знала ровно два языка — русский и английский, — и русский был
// обязательным: он подписывал запись в списках, из него получался идентификатор,
// и генератор всегда печатал ruRU. Для англоязычного это означало обязательное
// поле «По-русски» на первом же экране.
//
// Здесь язык становится настройкой. Клиент 3.3.5a понимает восемь локалей, tswow
// умеет писать в каждую — студия больше не мешает.
//
// Читать умеем и старый формат { ru, en }: файлы записей, созданные прежними
// версиями, обязаны открываться (см. normalizeLoc).

/**
 * Локали клиента. Поле dbc — имя колонки, которое ждёт tswow (Name.ruRU.set(…)).
 * Подписи намеренно на самих языках и через t() не проходят: название языка
 * переводить некуда.
 */
export const LOCALES = [
    { code: "ru", dbc: "ruRU", label: "Русский" },
    { code: "en", dbc: "enGB", label: "English" },
    { code: "de", dbc: "deDE", label: "Deutsch" },
    { code: "fr", dbc: "frFR", label: "Français" },
    { code: "es", dbc: "esES", label: "Español" },
    { code: "zh", dbc: "zhCN", label: "中文" },
    { code: "ko", dbc: "koKR", label: "한국어" },
];

/** Что показывается в форме, пока человек не выбрал иначе. */
export const DEFAULT_VISIBLE = ["ru", "en"];

const BY_CODE = new Map(LOCALES.map((locale) => [locale.code, locale]));
const BY_DBC = new Map(LOCALES.map((locale) => [locale.dbc.toLowerCase(), locale.code]));

export function isLocaleCode(code) {
    return BY_CODE.has(String(code));
}

/** Имя колонки tswow для кода локали: "de" → "deDE". */
export function dbcOf(code) {
    return BY_CODE.get(String(code))?.dbc ?? "";
}

/** Подпись языка на нём самом. */
export function labelOf(code) {
    return BY_CODE.get(String(code))?.label ?? String(code);
}

/**
 * Привести значение к словарю { код: текст } с одними непустыми языками.
 *
 * Принимает: новый словарь, старую пару { ru, en }, словарь с именами колонок
 * ({ ruRU: … } — так значения приходят из импорта игровых записей) и голую
 * строку. Голая строка считается русской: именно так выглядели самые старые
 * записи, других языков в них быть не могло.
 */
export function normalizeLoc(value, { bare = "ru" } = {}) {
    if (value === null || value === undefined) return {};
    if (typeof value === "string") {
        const text = value.trim();
        return text ? { [bare]: value } : {};
    }
    if (typeof value !== "object") return {};

    const out = {};
    for (const [key, text] of Object.entries(value)) {
        if (typeof text !== "string" || !text.trim()) continue;
        const code = isLocaleCode(key) ? key : BY_DBC.get(String(key).toLowerCase());
        if (code) out[code] = text;
    }
    return out;
}

/**
 * Текст для показа человеку.
 *
 * Порядок отступления важен: сперва язык, который человек назвал главным, затем
 * английский (его понимают чаще прочих), затем русский (на нём написана большая
 * часть уже существующих модулей), и только потом что попадётся. Пустая строка
 * в конце честнее, чем подстановка идентификатора: подставлять его — дело
 * вызывающего, он знает, что показывать вместо имени.
 */
export function locText(value, primary = "ru") {
    const filled = normalizeLoc(value);
    for (const code of [primary, "en", "ru"]) {
        if (filled[code]) return filled[code];
    }
    const first = Object.keys(filled)[0];
    return first ? filled[first] : "";
}

/** Коды языков, у которых есть текст — в порядке LOCALES. */
export function filledLocales(value) {
    const filled = normalizeLoc(value);
    return LOCALES.map((locale) => locale.code).filter((code) => filled[code]);
}

/**
 * Список видимых в форме языков. Главный всегда первым и всегда присутствует:
 * это поле, которое форма помечает обязательным.
 */
export function visibleLocales(primary = "ru", visible = DEFAULT_VISIBLE) {
    const wanted = (Array.isArray(visible) ? visible : DEFAULT_VISIBLE).filter(isLocaleCode);
    const main = isLocaleCode(primary) ? primary : "ru";
    return [main, ...wanted.filter((code) => code !== main)];
}
