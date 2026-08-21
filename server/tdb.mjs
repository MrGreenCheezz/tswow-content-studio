// Офлайн-справочник мировой базы: индекс по дампу TDB, который tswow хранит в
// инсталяции (bin/TDB_full_world_335.*.sql, ~280 МБ).
//
// Зачем: MySQL поднимается только вместе с консолью tswow, а искать предметы,
// существ, объекты и задания хочется всегда — как Spell Editor читает DBC без
// сервера. Дамп сканируется один раз потоково (строка за строкой не подходит:
// у mysqldump одна INSERT-строка занимает десятки мегабайт), из нужных таблиц
// берутся только поисковые колонки плюс байтовое смещение строки — по нему
// потом можно прочитать и разобрать ПОЛНУЮ запись (для «взять как черновик»).
// Результат кэшируется в cache/ и переиспользуется, пока дамп не изменился.
//
// Ограничение честно сообщается пользователю: в дампе нет контента его
// модулей и правок ядра — это база «как из коробки».

import { closeSync, createReadStream, existsSync, mkdirSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { installPaths, STUDIO_ROOT } from "./config.mjs";
import { run as runJob } from "./jobs.mjs";

/** Локаль, чьи имена показываем в первую очередь (как в DBC-читалке). */
const PREFERRED_LOCALE = "ruRU";

/** Что индексируем: таблица → ключ, вид сущности, поисковые колонки. */
const TABLES = {
    item_template: { kind: "item", key: "entry" },
    creature_template: { kind: "creature", key: "entry" },
    gameobject_template: { kind: "gameobject", key: "entry" },
    quest_template: { kind: "quest", key: "ID" },
    item_template_locale: { locale: "item", key: "ID", name: "Name" },
    creature_template_locale: { locale: "creature", key: "entry", name: "Name", extra: "Title" },
    gameobject_template_locale: { locale: "gameobject", key: "entry", name: "name" },
    quest_template_locale: { locale: "quest", key: "ID", name: "Title" },
};

const KIND_TABLE = { item: "item_template", creature: "creature_template", gameobject: "gameobject_template", quest: "quest_template" };

/** Дамп TDB в инсталяции (самый новый, если их несколько). */
export function findDump() {
    const bin = join(installPaths().root, "bin");
    if (!existsSync(bin)) return "";
    const names = readdirSync(bin).filter((name) => /^TDB_full_world_.*\.sql$/i.test(name)).sort();
    return names.length ? join(bin, names[names.length - 1]) : "";
}

// ── Разбор значений строки INSERT ───────────────────────────────────────────

const ESCAPES = { n: "\n", r: "\r", t: "\t", 0: "\0", b: "\b", Z: "\x1a", "\\": "\\", "'": "'", '"': '"' };

function unescapeSql(text) {
    return text.includes("\\") ? text.replace(/\\(.)/gs, (_, char) => ESCAPES[char] ?? char) : text;
}

/** Конец строки-кортежа `( ... )`, начинающейся в start; -1 — данных пока не хватает. */
function rowEnd(buffer, start) {
    let position = start + 1;
    const length = buffer.length;
    while (position < length) {
        const byte = buffer[position];
        if (byte === 0x27) {
            // строка в одинарных кавычках: пропускаем до закрывающей, учитывая \-экранирование
            position++;
            while (position < length) {
                const inner = buffer[position];
                if (inner === 0x5c) position += 2;
                else if (inner === 0x27) break;
                else position++;
            }
            if (position >= length) return -1;
            position++;
            continue;
        }
        if (byte === 0x29) return position;
        position++;
    }
    return -1;
}

/** Значения кортежа: строки раскодированы, NULL → null, числа — строками. */
export function parseTuple(buffer, start, end) {
    const values = [];
    let position = start + 1;
    while (position < end) {
        const byte = buffer[position];
        if (byte === 0x20 || byte === 0x2c) {
            position++;
            continue;
        }
        if (byte === 0x27) {
            let cursor = position + 1;
            let escaped = false;
            while (cursor < end) {
                const inner = buffer[cursor];
                if (inner === 0x5c) {
                    escaped = true;
                    cursor += 2;
                } else if (inner === 0x27) break;
                else cursor++;
            }
            const raw = buffer.toString("utf8", position + 1, cursor);
            values.push(escaped ? unescapeSql(raw) : raw);
            position = cursor + 1;
            continue;
        }
        let cursor = position;
        while (cursor < end && buffer[cursor] !== 0x2c) cursor++;
        const token = buffer.toString("latin1", position, cursor).trim();
        values.push(token === "NULL" ? null : token);
        position = cursor + 1;
    }
    return values;
}

/** Имена колонок из блока CREATE TABLE. */
function parseColumns(text) {
    const columns = [];
    for (const line of text.split("\n")) {
        const match = line.match(/^\s*`([^`]+)`\s+\S/);
        if (match) columns.push(match[1]);
    }
    return columns;
}

function startsWith(buffer, position, text) {
    if (position + text.length > buffer.length) return false;
    for (let index = 0; index < text.length; index++) if (buffer[position + index] !== text.charCodeAt(index)) return false;
    return true;
}

/**
 * Потоковый обход дампа. Для каждой строки интересующей таблицы вызывается
 * onRow(table, absoluteOffset, length, buffer, start, end).
 */
async function scanDump(file, onCreate, onRow, onProgress) {
    const stream = createReadStream(file, { highWaterMark: 8 * 1024 * 1024 });
    let carry = Buffer.alloc(0);
    let base = 0;
    let state = "LINE_START";
    let table = null;

    for await (const chunk of stream) {
        const buffer = carry.length ? Buffer.concat([carry, chunk]) : chunk;
        let position = 0;
        let needMore = false;
        while (!needMore) {
            if (state === "LINE_START") {
                if (buffer.length - position < 16) {
                    needMore = true;
                    break;
                }
                if (startsWith(buffer, position, "INSERT INTO `")) {
                    const nameEnd = buffer.indexOf(0x60, position + 13);
                    if (nameEnd < 0) {
                        needMore = true;
                        break;
                    }
                    const name = buffer.toString("latin1", position + 13, nameEnd);
                    if (TABLES[name]) {
                        const valuesAt = buffer.indexOf("VALUES", nameEnd, "latin1");
                        if (valuesAt < 0) {
                            needMore = true;
                            break;
                        }
                        table = name;
                        state = "ROWS";
                        position = valuesAt + 6;
                        continue;
                    }
                    state = "SKIP_LINE";
                    position = nameEnd;
                    continue;
                }
                if (startsWith(buffer, position, "CREATE TABLE `")) {
                    const blockEnd = buffer.indexOf("\n)", position, "latin1");
                    if (blockEnd < 0) {
                        needMore = true;
                        break;
                    }
                    const text = buffer.toString("utf8", position, blockEnd);
                    const name = text.match(/^CREATE TABLE `([^`]+)`/)?.[1];
                    if (name && TABLES[name]) onCreate(name, parseColumns(text));
                    position = blockEnd + 1;
                    state = "SKIP_LINE";
                    continue;
                }
                state = "SKIP_LINE";
                continue;
            }
            if (state === "SKIP_LINE") {
                const newline = buffer.indexOf(0x0a, position);
                if (newline < 0) {
                    position = buffer.length;
                    needMore = true;
                    break;
                }
                position = newline + 1;
                state = "LINE_START";
                continue;
            }
            // ROWS: `(...),(...);`
            while (position < buffer.length) {
                const byte = buffer[position];
                if (byte === 0x20 || byte === 0x2c || byte === 0x0a || byte === 0x0d) position++;
                else break;
            }
            if (position >= buffer.length) {
                needMore = true;
                break;
            }
            if (buffer[position] === 0x3b) {
                position++;
                table = null;
                state = "SKIP_LINE";
                continue;
            }
            if (buffer[position] !== 0x28) {
                table = null;
                state = "SKIP_LINE";
                continue;
            }
            const end = rowEnd(buffer, position);
            if (end < 0) {
                needMore = true;
                break;
            }
            onRow(table, base + position, end - position + 1, buffer, position, end);
            position = end + 1;
        }
        carry = buffer.subarray(position);
        base += position;
        onProgress?.(base);
    }
}

// ── Индекс ──────────────────────────────────────────────────────────────────

const CACHE_DIR = join(STUDIO_ROOT, "cache");
const FORMAT = 3;

function cacheFile(dump) {
    const info = statSync(dump);
    const name = dump.slice(dump.lastIndexOf("\\") + 1).slice(dump.lastIndexOf("/") + 1);
    return join(CACHE_DIR, `tdb-${name}-${info.size}-${Math.round(info.mtimeMs)}-v${FORMAT}.json`);
}

async function buildIndex(dump, report) {
    const columns = {};
    const positions = {}; // table → {colName → index}
    const lists = { item: [], creature: [], gameobject: [], quest: [] };
    const locales = { item: new Map(), creature: new Map(), gameobject: new Map(), quest: new Map() };
    const numeric = (value) => (value === null || value === undefined ? 0 : Number(value) || 0);

    const total = statSync(dump).size;
    await scanDump(
        dump,
        (table, cols) => {
            columns[table] = cols;
            positions[table] = Object.fromEntries(cols.map((col, index) => [col, index]));
        },
        (table, offset, length, buffer, start, end) => {
            const meta = TABLES[table];
            const at = positions[table];
            if (!at) return;
            const values = parseTuple(buffer, start, end);
            const get = (name) => (at[name] === undefined ? undefined : values[at[name]]);
            if (meta.locale) {
                if (get("locale") !== PREFERRED_LOCALE) return;
                const name = get(meta.name);
                if (!name) return;
                locales[meta.locale].set(numeric(get(meta.key)), meta.extra ? [name, get(meta.extra) ?? ""] : [name, ""]);
                return;
            }
            const id = numeric(get(meta.key));
            if (!id) return;
            switch (meta.kind) {
                case "item":
                    lists.item.push({ id, name: get("name") ?? "", quality: numeric(get("Quality")), itemLevel: numeric(get("ItemLevel")), inventoryType: numeric(get("InventoryType")), cls: numeric(get("class")), subclass: numeric(get("subclass")), displayId: numeric(get("displayid")), offset, length });
                    break;
                case "creature":
                    lists.creature.push({ id, name: get("name") ?? "", subname: get("subname") ?? "", minLevel: numeric(get("minlevel")), maxLevel: numeric(get("maxlevel")), model: numeric(get("modelid1")), offset, length });
                    break;
                case "gameobject":
                    lists.gameobject.push({ id, name: get("name") ?? "", type: numeric(get("type")), displayId: numeric(get("displayId")), offset, length });
                    break;
                case "quest":
                    lists.quest.push({ id, name: get("LogTitle") ?? "", level: numeric(get("QuestLevel")), offset, length });
                    break;
                default:
                    break;
            }
        },
        (bytes) => {
            report?.("разбор дампа", bytes, total);
            report?.check();
        },
    );

    // Локализованные имена подмешиваем в основные списки: name = ruRU, nameEn = оригинал.
    for (const kind of Object.keys(lists)) {
        const map = locales[kind];
        for (const row of lists[kind]) {
            const localized = map.get(row.id);
            if (localized) {
                // nameEn храним только когда оно отличается — кэш вдвое меньше
                row.nameEn = row.name;
                row.name = localized[0];
                if (kind === "creature" && localized[1]) row.subname = localized[1];
            }
        }
        lists[kind].sort((left, right) => left.id - right.id);
    }
    return { format: FORMAT, dump, columns, lists };
}

let loaded = null; // { dump, columns, lists, byId }
let status = { state: "idle", message: "" };

export function tdbStatus() {
    return { ...status, dump: findDump(), ready: Boolean(loaded) };
}

/**
 * Индекс дампа: из кэша или строится.
 *
 * Работа идёт через очередь задач: ключ один на всю студию, поэтому второй
 * вызов не запускает разбор заново, а ждёт первый — и заодно виден в полосе
 * состояния. Кэш (около 18 МБ) читается и пишется без блокировки потока;
 * блокирующим остаётся только сам JSON.parse — разложить его на куски нечем,
 * зато он один раз за запуск и вдесятеро быстрее полного разбора дампа.
 * @returns {Promise<object>}
 */
export function tdbIndex() {
    if (loaded) return Promise.resolve(loaded);
    const dump = findDump();
    if (!dump) return Promise.reject(new Error("В инсталяции нет дампа TDB (bin/TDB_full_world_*.sql) — офлайн-справочник недоступен."));
    return runJob("tdb", "Офлайн-индекс дампа TDB", async (report) => {
        // Пока стояли в очереди, индекс мог собрать кто-то другой.
        if (loaded) return loaded;
        try {
            const file = cacheFile(dump);
            let index;
            if (existsSync(file)) {
                try {
                    index = JSON.parse(await readFile(file, "utf8"));
                    if (index.format !== FORMAT) index = undefined;
                } catch {
                    index = undefined;
                }
            }
            if (!index) {
                status = { state: "building", message: "Строю офлайн-индекс дампа TDB (один раз, около минуты)…" };
                const started = Date.now();
                index = await buildIndex(dump, report);
                try {
                    mkdirSync(CACHE_DIR, { recursive: true });
                    await writeFile(file, JSON.stringify(index));
                } catch (error) {
                    console.warn(`[студия] не удалось сохранить кэш TDB: ${error.message}`);
                }
                console.log(`[студия] индекс TDB готов за ${((Date.now() - started) / 1000).toFixed(1)} с: ${Object.entries(index.lists).map(([kind, list]) => `${kind} ${list.length}`).join(", ")}`);
            }
            index.byId = Object.fromEntries(Object.entries(index.lists).map(([kind, list]) => [kind, new Map(list.map((row) => [row.id, row]))]));
            loaded = index;
            status = { state: "ready", message: "" };
            return index;
        } catch (error) {
            status = { state: "error", message: error.message };
            throw error;
        }
    });
}

/** Запись без служебных полей (смещение в дампе наружу не отдаём). */
function publicRow(row) {
    if (!row) return row;
    const { offset, length, ...rest } = row;
    if (rest.nameEn === undefined) rest.nameEn = rest.name;
    return rest;
}

/** Поиск по имени (ruRU и оригинал) или номеру. */
export async function tdbSearch(kind, text, limit = 40) {
    return (await tdbSearchRaw(kind, text, limit)).map(publicRow);
}

async function tdbSearchRaw(kind, text, limit) {
    const index = await tdbIndex();
    const list = index.lists[kind] ?? [];
    const term = String(text ?? "").trim().toLowerCase();
    const cap = Math.min(limit, 500);
    if (!term) return list.slice(0, cap);
    const asNumber = Number(term);
    if (Number.isInteger(asNumber) && asNumber > 0) {
        const exact = index.byId[kind].get(asNumber);
        const partial = [];
        for (const row of list) {
            if (row.id !== asNumber && String(row.id).startsWith(term)) {
                partial.push(row);
                if (partial.length >= cap) break;
            }
        }
        return [...(exact ? [exact] : []), ...partial].slice(0, cap);
    }
    const found = [];
    for (const row of list) {
        if (row.name.toLowerCase().includes(term) || (row.nameEn && row.nameEn.toLowerCase().includes(term))) {
            found.push(row);
            if (found.length >= cap) break;
        }
    }
    return found;
}

/** Запись по номеру (только поисковые поля) или undefined. */
export async function tdbFind(kind, id) {
    const index = await tdbIndex();
    return publicRow(index.byId[kind]?.get(Number(id) || 0));
}

/** Полная строка таблицы как объект {колонка: значение} — читается из дампа по смещению. */
export async function tdbRow(kind, id) {
    const index = await tdbIndex();
    const row = index.byId[kind]?.get(Number(id) || 0);
    if (!row) return undefined;
    const table = KIND_TABLE[kind];
    const columns = index.columns[table] ?? [];
    const handle = openSync(index.dump, "r");
    try {
        const buffer = Buffer.alloc(row.length);
        readSync(handle, buffer, 0, row.length, row.offset);
        const values = parseTuple(buffer, 0, row.length - 1);
        return Object.fromEntries(columns.map((column, position) => [column, values[position] ?? null]));
    } finally {
        closeSync(handle);
    }
}

/** Сброс (например, после смены инсталяции). */
export function resetTdb() {
    loaded = null;
    status = { state: "idle", message: "" };
}
