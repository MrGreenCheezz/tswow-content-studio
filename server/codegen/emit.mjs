// Помощники печати кода: аккуратные отступы, заголовки, разделители.
//
// Комментарии в сгенерированном коде пишутся по-русски, а при английском языке
// интерфейса переводятся на лету (localizeCodeLine): сам код и строки-данные
// пользователя не трогаются.

import { getLanguage, hasCyrillic, t } from "../../shared/i18n.mjs";

/**
 * Перевести комментарий в строке кода, если интерфейс на английском.
 * Баннеры блоков «// ── Имя ───» не трогаем: по ним студия находит объект в ошибках tsc.
 */
export function localizeCodeLine(line) {
    if (getLanguage() !== "en" || !hasCyrillic(line)) return line;
    const trimmed = line.trimStart();
    if (trimmed.startsWith("// ── ")) return line;
    // Строчный комментарий целиком: «// текст»
    if (trimmed.startsWith("//")) {
        const at = line.indexOf("//");
        return line.slice(0, at + 2) + translateKeepingSpaces(line.slice(at + 2));
    }
    // Строка блочного комментария: «/** текст», « * текст», «/* текст */»
    const block = /^(\s*(?:\/\*\*?|\*\/?)\s?)([\s\S]*?)(\s*\*\/)?$/.exec(line);
    if (block && (trimmed.startsWith("/*") || trimmed.startsWith("*"))) {
        return block[1] + translateKeepingSpaces(block[2]) + (block[3] ?? "");
    }
    // Комментарий в хвосте строки кода: «код; // текст»
    const tail = commentStart(line);
    if (tail > 0 && hasCyrillic(line.slice(tail))) return line.slice(0, tail + 2) + translateKeepingSpaces(line.slice(tail + 2));
    return line;
}

/**
 * Позиция «//», с которого начинается комментарий, или -1. Внутри строковых
 * литералов «//» не считается: текст пользователя вроде «Кольцо // Здоровье»
 * иначе перевёлся бы наполовину.
 */
function commentStart(line) {
    let quote = "";
    for (let at = 0; at < line.length; at++) {
        const char = line[at];
        if (quote) {
            if (char === "\\") at++;
            else if (char === quote) quote = "";
            continue;
        }
        if (char === '"' || char === "'" || char === "`") quote = char;
        else if (char === "/" && line[at + 1] === "/") return at;
    }
    return -1;
}

/**
 * Текст пользователя внутри комментария: перевод строки (в том числе U+2028 и
 * U+2029 — для TypeScript это тоже конец строки) разорвал бы код, а закрывающая
 * пара «звёздочка-слэш» оборвала бы блочный комментарий. Такая мелочь в имени
 * записи ломает компиляцию всего файла.
 */
export function commentText(text) {
    return String(text ?? "")
        .replace(/[\r\n\u2028\u2029]+/g, " ")
        .replace(/\*\//g, "* /")
        .trim();
}

/** Перевести комментарии во всём тексте файла (для кода, собранного без Writer). */
export function localizeCode(text) {
    if (getLanguage() !== "en" || !hasCyrillic(text)) return text;
    return String(text).split("\n").map(localizeCodeLine).join("\n");
}

function translateKeepingSpaces(text) {
    const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(text);
    if (!match) return t(text);
    return match[1] + t(match[2]) + match[3];
}

export class Writer {
    constructor() {
        this.lines = [];
    }

    line(text = "") {
        for (const part of String(text).split("\n")) this.lines.push(localizeCodeLine(part));
        return this;
    }

    /** Пустая строка, но без двух пустых подряд. */
    blank() {
        if (this.lines.length > 0 && this.lines[this.lines.length - 1] !== "") this.lines.push("");
        return this;
    }

    comment(text) {
        for (const part of String(text).split("\n")) this.lines.push(localizeCodeLine(`// ${commentText(part)}`));
        return this;
    }

    /** Заголовок блока контента. */
    banner(title, subtitle) {
        this.blank();
        const name = commentText(title);
        const rule = "─".repeat(Math.max(4, 74 - name.length));
        this.lines.push(`// ── ${name} ${rule}`);
        if (subtitle) for (const part of String(subtitle).split("\n")) this.lines.push(localizeCodeLine(`// ${commentText(part)}`));
        return this;
    }

    text() {
        return `${this.lines.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd()}\n`;
    }
}

import { isLocalRef, KINDS, localConstant, quote } from "../../shared/model.mjs";
import { filledLocales, LOCALES, locText, normalizeLoc } from "../../shared/locales.mjs";

/**
 * Заполненные языки значения парами «колонка tswow → текст», в порядке LOCALES.
 *
 * Пустой язык не печатается вовсе: пустая строка в DBC — это не «перевода нет»,
 * а «перевод есть, и он пустой», и клиент показал бы безымянную запись. У правки
 * игрового оригинала разница ещё заметнее: ненаписанная колонка сохраняет
 * оригинальное название, написанная пустая — стирает его.
 */
export function locEntries(value) {
    const filled = normalizeLoc(value);
    return LOCALES.filter(({ code }) => filled[code]).map(({ code, dbc }) => [dbc, filled[code]]);
}

/** Есть ли у значения хоть один непустой язык. */
export function hasLoc(value) {
    return locEntries(value).length > 0;
}

/** Текст, которым подстраховывается enGB: первый заполненный язык в порядке LOCALES. */
function mainText(filled) {
    const [first] = filledLocales(filled);
    return first ? filled[first] : "";
}

/**
 * Литерал loc_constructor для tswow: `{ ruRU: "…", deDE: "…" }`.
 *
 * enGB — единственная колонка, которую заполняем чужим текстом, если своего нет.
 * Так вело себя прежнее печатание (`enGB: value?.en || value?.ru`), и отказ от
 * этого стёр бы названия у всех уже написанных модулей на английском клиенте:
 * английский у них чаще всего не заполнен, а именно enGB читают клиенты тех
 * локалей, для которых перевода нет. Остальные языки такой подстраховки не
 * получают — пустое поле честнее чужого языка.
 *
 * Значение без единого заполненного языка даёт `{}`: в loc_constructor все
 * колонки необязательны, и такой литерал просто ничего не меняет.
 */
export function locLiteral(value) {
    const filled = normalizeLoc(value);
    const parts = [];
    for (const { code, dbc } of LOCALES) {
        const text = filled[code] || (code === "en" ? mainText(filled) : "");
        if (text) parts.push(`${dbc}: ${quote(text)}`);
    }
    return parts.length > 0 ? `{ ${parts.join(", ")} }` : "{}";
}

/**
 * Печать `цель.колонка.set("…")` — по строке на заполненный язык.
 *
 * В отличие от литерала здесь подстраховки enGB нет: колонки пишутся поодиночке,
 * и запись трогает ровно те языки, которые человек заполнил.
 */
export function locAssign(writer, target, value) {
    for (const [dbc, text] of locEntries(value)) writer.line(`${target}.${dbc}.set(${quote(text)});`);
    return writer;
}

/** Звенья цепочки `.Поле.колонка.set("…")` — там, где вызовы печатаются одной цепочкой. */
export function locCalls(field, value) {
    return locEntries(value).map(([dbc, text]) => `.${field}.${dbc}.set(${quote(text)})`);
}

/**
 * Подпись записи для комментария или предупреждения. Прежде здесь стояло
 * `name.ru || id`: у записи без русского названия в коде оказывался
 * идентификатор. Порядок отступления — как в списках студии (locText).
 */
export function locLabel(value, fallback = "") {
    return locText(value) || fallback;
}

/**
 * Печать номера записи. Для ссылки на запись этого же модуля печатается
 * `КОНСТАНТА.ID`, а нужный import запоминается в ctx.imports (Set строк
 * вида "файл|КОНСТАНТА") — их соберёт generateModule.
 * @param {*} value число или {local, id}
 * @param {{imports?: Set<string>}} ctx
 */
export function idOf(value, ctx = {}) {
    if (isLocalRef(value)) {
        const constant = localConstant(value.local, value.id);
        const file = KINDS[value.local]?.file ?? "registries";
        if (ctx.imports) ctx.imports.add(`${file}|${constant}`);
        return `${constant}.ID`;
    }
    return String(Number(value) || 0);
}

/**
 * Имя варианта перечисления для печати `Поле.ВАРИАНТ.set()`. В сохранённом JSON
 * может оказаться число или мусор (старый формат, ручная правка файла) — тогда
 * получилось бы `Quality.2.set()`, то есть не компилирующийся код. Возвращаем
 * пустую строку и предупреждение, чтобы строка просто не печаталась.
 */
export function enumKey(value, warnings, label) {
    const name = String(value ?? "").trim();
    if (!name) return "";
    if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name)) return name;
    warnings?.push(`Значение «${name}» не подходит для поля «${label}» — нужно выбрать вариант из списка. Поле пропущено.`);
    return "";
}

/** Есть ли значение (число > 0 или локальная ссылка). */
export function hasId(value) {
    return isLocalRef(value) || Number(value) > 0;
}

/** Задано ли число: ноль — тоже значение, а пустое поле формы — нет. */
export function isNumber(value) {
    return value !== undefined && value !== null && value !== "" && Number.isFinite(Number(value));
}

/** Цепочка вызовов: печатает многострочно с отступом, если звеньев больше одного. */
export function chain(root, calls, indent = "    ") {
    if (calls.length === 0) return `${root};`;
    if (calls.length === 1) return `${root}${calls[0]};`;
    return `${root}\n${calls.map((call) => `${indent}${call}`).join("\n")};`;
}

/** Заголовок сгенерированного файла. */
export function fileHeader(title, moduleName) {
    return [
        "/**",
        ` * ${commentText(title)}`,
        " *",
        " * Файл создан визуальным конструктором контента (tswow Content Studio).",
        " * Изменения, внесённые вручную, будут перезаписаны при следующем сохранении",
        " * из конструктора: правьте контент в интерфейсе студии либо нажмите",
        ' * «Отвязать от конструктора», чтобы дальше вести файл руками.',
        " *",
        ` * Модуль: ${commentText(moduleName)}`,
        " */",
        "",
    ].join("\n");
}

/**
 * Как запись попадает в код: создаётся заново или загружается существующая.
 *
 * tswow разрешает править то, что уже есть в игре: у каждого реестра есть
 * `load(номер)`, и дальше запись настраивается теми же вызовами, что и новая.
 * Разница только в первой строке — её и выбираем здесь.
 *
 * @param {object} ir описание записи (mode: "modify" и target — что править)
 * @param {string} registry путь реестра, например "std.Spells"
 * @param {string[]} createArgs аргументы create() для обычного режима
 */
export function entryExpression(ir, registry, createArgs) {
    const target = Number(ir?.editTarget) || 0;
    if (ir?.edit && target > 0) return `${registry}.load(${target})`;
    return `${registry}.create(${createArgs.join(", ")})`;
}

/** Пояснение над записью, которая правит игровой оригинал. */
export function modifyBanner(ir, writer) {
    if (!ir?.edit) return false;
    writer.line(`// Правится запись игры №${Number(ir.editTarget) || 0}: меняются только поля ниже,`);
    writer.line("// остальное остаётся как в оригинале. Правка видна всем, кто её использует.");
    return true;
}
