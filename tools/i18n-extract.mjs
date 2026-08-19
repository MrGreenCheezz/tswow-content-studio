// Сбор строк интерфейса для перевода.
//
// Проходит по web/, shared/, server/ (*.mjs) и web/index.html, находит все строковые
// литералы с кириллицей (обычные, одинарные и шаблонные — подстановки ${…} заменяются
// на {1}, {2}…) и пишет shared/i18n/keys.json: [{key, count, files}]. Ключ перевода —
// сама русская строка (см. shared/i18n.mjs). Комментарии исходников пропускаются:
// они не показываются человеку.
//
// Запуск: node tools/i18n-extract.mjs [--check]  (--check: сверить с en.json и показать
// непереведённые ключи и ключи со сломанными подстановками).

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCES = ["web", "shared", "server"];
const OUTPUT = join(ROOT, "shared", "i18n", "keys.json");
const DICTIONARY = join(ROOT, "shared", "i18n", "en.json");
const CYRILLIC = /[А-Яа-яЁё]/;

/** Все .mjs под папкой (кроме shared/i18n самого). */
function listFiles(dir, out = []) {
    for (const entry of readdirSync(dir)) {
        const path = join(dir, entry);
        if (statSync(path).isDirectory()) {
            if (relative(ROOT, path).replace(/\\/g, "/") === "shared/i18n") continue;
            listFiles(path, out);
        } else if (/\.mjs$/.test(entry)) out.push(path);
    }
    return out;
}

const ESCAPES = { n: "\n", t: "\t", r: "\r", "0": "\0", b: "\b", f: "\f", v: "\v" };

/** Значение строкового литерала: снимаем экранирование как это сделал бы JS. */
function unescape(raw) {
    return raw.replace(/\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|\r?\n|.)/g, (whole, code) => {
        if (code[0] === "u") return String.fromCodePoint(parseInt(code.replace(/[u{}]/g, ""), 16));
        if (code[0] === "x") return String.fromCharCode(parseInt(code.slice(1), 16));
        if (code === "\n" || code === "\r\n") return ""; // перенос строки внутри литерала
        return ESCAPES[code] ?? code;
    });
}

/** Символы, после которых «/» начинает регулярное выражение, а не деление. */
const BEFORE_REGEX = new Set(["(", ",", "=", ":", "[", "!", "&", "|", "?", "{", "}", ";", "+", "-", "*", "%", "<", ">", "~", "^"]);
const KEYWORDS_BEFORE_REGEX = new Set(["return", "typeof", "case", "do", "else", "in", "of", "new", "delete", "void", "throw", "instanceof"]);

/** Пропустить регулярное выражение, начинающееся в text[at] === "/"; вернуть индекс после флагов. */
function skipRegex(text, at) {
    let j = at + 1;
    let inClass = false;
    while (j < text.length) {
        const c = text[j];
        if (c === "\\") {
            j += 2;
            continue;
        }
        if (c === "[") inClass = true;
        else if (c === "]") inClass = false;
        else if (c === "/" && !inClass) break;
        else if (c === "\n") break;
        j++;
    }
    j++;
    while (j < text.length && /[a-z]/.test(text[j])) j++; // флаги
    return j;
}

/**
 * Разбор исходника: возвращает список строковых значений (без комментариев и регулярок).
 * Шаблонные литералы отдают текст с {1}, {2}… вместо подстановок.
 */
export function extractStrings(text) {
    const found = [];
    const length = text.length;
    let i = 0;
    let lastSignificant = ""; // последний значимый символ кода (для регулярок)
    let lastWord = "";

    const readString = (quote) => {
        // i указывает на открывающую кавычку
        let j = i + 1;
        let raw = "";
        while (j < length) {
            const ch = text[j];
            if (ch === "\\") {
                raw += ch + (text[j + 1] ?? "");
                j += 2;
                continue;
            }
            if (ch === quote) break;
            if (ch === "\n") break; // незакрытая строка — не литерал
            raw += ch;
            j++;
        }
        i = j + 1;
        return unescape(raw);
    };

    const readTemplate = () => {
        // i указывает на открывающий бэктик; возвращает [строка с {n}, число подстановок]
        let j = i + 1;
        let out = "";
        let raw = "";
        let count = 0;
        const flush = () => {
            out += unescape(raw);
            raw = "";
        };
        while (j < length) {
            const ch = text[j];
            if (ch === "\\") {
                raw += ch + (text[j + 1] ?? "");
                j += 2;
                continue;
            }
            if (ch === "`") break;
            if (ch === "$" && text[j + 1] === "{") {
                flush();
                count++;
                out += `{${count}}`;
                // пропускаем выражение с учётом вложенных скобок, строк и шаблонов
                let depth = 1;
                j += 2;
                let previous = "("; // последний значимый символ внутри выражения (для регулярок)
                while (j < length && depth > 0) {
                    const c = text[j];
                    if (c === "/" && (BEFORE_REGEX.has(previous) || previous === "(")) {
                        // регулярное выражение внутри ${…}: /"/g и т.п. — пропускаем целиком
                        j = skipRegex(text, j);
                        previous = ")";
                        continue;
                    }
                    if (!/\s/.test(c)) previous = c;
                    if (c === "{") depth++;
                    else if (c === "}") depth--;
                    else if (c === '"' || c === "'") {
                        const save = i;
                        i = j;
                        const inner = readString(c);
                        if (CYRILLIC.test(inner)) found.push(inner);
                        j = i;
                        i = save;
                        continue;
                    } else if (c === "`") {
                        const save = i;
                        i = j;
                        const [inner] = readTemplate();
                        if (CYRILLIC.test(inner)) found.push(inner);
                        j = i;
                        i = save;
                        continue;
                    }
                    if (depth > 0) j++;
                }
                j++; // закрывающая }
                continue;
            }
            raw += ch;
            j++;
        }
        flush();
        i = j + 1;
        return [out, count];
    };

    while (i < length) {
        const ch = text[i];
        const next = text[i + 1];
        if (ch === "/" && next === "/") {
            const end = text.indexOf("\n", i);
            i = end < 0 ? length : end + 1;
            continue;
        }
        if (ch === "/" && next === "*") {
            const end = text.indexOf("*/", i + 2);
            i = end < 0 ? length : end + 2;
            continue;
        }
        if (ch === '"' || ch === "'") {
            const value = readString(ch);
            if (CYRILLIC.test(value)) found.push(value);
            lastSignificant = ch;
            lastWord = "";
            continue;
        }
        if (ch === "`") {
            const [value] = readTemplate();
            if (CYRILLIC.test(value)) found.push(value);
            lastSignificant = "`";
            lastWord = "";
            continue;
        }
        if (ch === "/") {
            const isRegex = lastSignificant === "" || BEFORE_REGEX.has(lastSignificant) || KEYWORDS_BEFORE_REGEX.has(lastWord);
            if (isRegex) {
                i = skipRegex(text, i);
                lastSignificant = ")";
                lastWord = "";
                continue;
            }
        }
        if (/\s/.test(ch)) {
            i++;
            continue;
        }
        if (/[A-Za-z_$0-9]/.test(ch)) {
            let j = i;
            while (j < length && /[A-Za-z_$0-9]/.test(text[j])) j++;
            lastWord = text.slice(i, j);
            lastSignificant = /[0-9]/.test(lastWord[0]) ? "0" : "a"; // после идентификатора/числа «/» — деление
            i = j;
            continue;
        }
        lastSignificant = ch;
        lastWord = "";
        i++;
    }
    return found;
}

/** Строки из HTML: текстовые узлы и атрибуты title/placeholder (index.html маленький). */
function extractHtml(text) {
    const found = [];
    for (const match of text.matchAll(/>([^<>]*[А-Яа-яЁё][^<>]*)</g)) found.push(match[1].trim());
    for (const match of text.matchAll(/(?:title|placeholder|alt)="([^"]*[А-Яа-яЁё][^"]*)"/g)) found.push(match[1]);
    return found;
}

/**
 * Строки, которые кодоген печатает как комментарии, переводятся построчно и без
 * маркеров комментария (см. localizeCodeLine в server/codegen/emit.mjs) — ключом
 * должен быть только текст. Баннеры блоков «// ── … ──» не переводятся вовсе.
 */
function normalizeKey(key) {
    if (key.includes("\n")) return key.split("\n").map(normalizeKey).filter(Boolean);
    const trimmed = key.trimStart();
    if (trimmed.startsWith("// ── ")) return null;
    if (trimmed.startsWith("//")) return trimmed.slice(2).trim();
    if (trimmed.startsWith("/*") || trimmed.startsWith("*")) {
        const block = /^\s*(?:\/\*\*?|\*\/?)\s?([\s\S]*?)(\s*\*\/)?$/.exec(key);
        if (block) return block[1].trim();
    }
    const tail = key.lastIndexOf(" // ");
    if (tail > 0 && CYRILLIC.test(key.slice(tail))) return key.slice(tail + 4).trim();
    return key;
}

export function collect() {
    const keys = new Map();
    const add = (rawKey, file) => {
        const normalized = normalizeKey(rawKey);
        if (Array.isArray(normalized)) {
            for (const part of normalized) add(part, file);
            return;
        }
        const clean = normalized;
        if (!clean || !CYRILLIC.test(clean)) return;
        let entry = keys.get(clean);
        if (!entry) {
            entry = { key: clean, count: 0, files: [] };
            keys.set(clean, entry);
        }
        entry.count++;
        if (!entry.files.includes(file)) entry.files.push(file);
    };
    for (const folder of SOURCES) {
        for (const file of listFiles(join(ROOT, folder))) {
            const rel = relative(ROOT, file).replace(/\\/g, "/");
            for (const value of extractStrings(readFileSync(file, "utf8"))) add(value, rel);
        }
    }
    const html = join(ROOT, "web", "index.html");
    if (existsSync(html)) for (const value of extractHtml(readFileSync(html, "utf8"))) add(value, "web/index.html");
    return [...keys.values()].sort((a, b) => a.key.localeCompare(b.key, "ru"));
}

const placeholders = (text) => [...String(text).matchAll(/\{(\d+)\}/g)].map((m) => m[1]).sort().join(",");

// keys.json — производный файл: в репозитории его нет, он собирается этой командой.
// Тесты зовут collect() напрямую, поэтому при импорте модуль ничего не пишет.
const runningAsTool = Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
const list = runningAsTool ? collect() : [];

if (runningAsTool) {
    writeFileSync(OUTPUT, `${JSON.stringify(list, null, 1)}\n`, "utf8");
    console.log(`Ключей: ${list.length} → ${relative(ROOT, OUTPUT)}`);
}

if (runningAsTool && process.argv.includes("--check")) {
    const dictionary = existsSync(DICTIONARY) ? JSON.parse(readFileSync(DICTIONARY, "utf8")) : {};
    const missing = list.filter((entry) => dictionary[entry.key] === undefined);
    const broken = list.filter((entry) => dictionary[entry.key] !== undefined && placeholders(entry.key) !== placeholders(dictionary[entry.key]));
    const cyrillic = Object.entries(dictionary).filter(([, value]) => CYRILLIC.test(value));
    console.log(`Переведено: ${list.length - missing.length}/${list.length}; без перевода: ${missing.length}; сломанные подстановки: ${broken.length}; кириллица в переводе: ${cyrillic.length}`);
    for (const entry of missing.slice(0, 40)) console.log("  MISSING", JSON.stringify(entry.key));
    for (const entry of broken.slice(0, 20)) console.log("  BROKEN ", JSON.stringify(entry.key), "→", JSON.stringify(dictionary[entry.key]));
    for (const [key, value] of cyrillic.slice(0, 20)) console.log("  CYR    ", JSON.stringify(key), "→", JSON.stringify(value));
    writeFileSync(join(ROOT, "shared", "i18n", "missing.json"), `${JSON.stringify(missing.map((entry) => entry.key), null, 1)}\n`, "utf8");
}
