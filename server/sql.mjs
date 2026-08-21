// Мировая база данных: предметы, существа, объекты, задания.
//
// Два источника, в порядке предпочтения:
//   1. живой MySQL — реквизиты берутся из конфига САМОЙ инсталяции tswow
//      (node.conf: Database.WorldDest / WorldSource / Prefix; имя базы —
//      «<prefix><модуль>.<датасет>.world.dest», как строит его tswow), запросы
//      выполняет клиент bin/mysql/mysql.exe (или тот, что указан в
//      Database.MySQLExecutable). Здесь виден и ваш собственный контент;
//   2. офлайн-индекс дампа TDB (server/tdb.mjs) — когда консоль tswow закрыта.
//      Как Spell Editor читает DBC без сервера: искать и брать за основу
//      можно всегда, только без контента ваших модулей.
// Какой источник ответил, сообщается вызывающему (и показывается в интерфейсе).

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { currentDataset, installPaths, loadConfig } from "./config.mjs";
import { runProcess } from "./proc.mjs";
import { findDump, tdbFind, tdbRow, tdbSearch, tdbStatus } from "./tdb.mjs";

/** Локаль, чьи имена показываем первыми (совпадает с DBC-читалкой). */
const PREFERRED_LOCALE = "ruRU";

// ── Реквизиты из node.conf ──────────────────────────────────────────────────

function readNodeConf() {
    const file = join(installPaths().root, "node.conf");
    if (!existsSync(file)) return {};
    const values = {};
    for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
        const match = line.match(/^\s*([A-Za-z0-9_.]+)\s*=\s*(.+?)\s*$/);
        if (!match || line.trim().startsWith("#")) continue;
        let value = match[2];
        if (/^".*"$/.test(value)) value = value.slice(1, -1).replace(/\\\\/g, "\\");
        values[match[1]] = value;
    }
    return values;
}

/**
 * Кандидаты подключения к мировой базе: сначала world.dest (туда пишут
 * датаскрипты, её читает сервер), затем world.source (чистая TDB).
 * Если node.conf ничего не говорит — как запасной вариант читаем
 * WorldDatabaseInfo из worldserver.conf любого реалма.
 */
export function worldDatabases(config = loadConfig()) {
    const conf = readNodeConf();
    const dataset = currentDataset(config);
    const prefix = conf["Database.Prefix"] ?? "";
    const parse = (text) => {
        const [host, port, user, password] = String(text ?? "").split(";");
        return host && port && user ? { host, port, user, password: password ?? "" } : undefined;
    };
    const candidates = [];
    if (dataset) {
        const dest = parse(conf["Database.WorldDest"]);
        const source = parse(conf["Database.WorldSource"]);
        if (dest) candidates.push({ ...dest, database: `${prefix}${dataset.id}.world.dest`, label: "world.dest" });
        if (source) candidates.push({ ...source, database: `${prefix}${dataset.id}.world.source`, label: "world.source" });
    }
    if (candidates.length === 0) {
        // Запасной путь: worldserver.conf реалмов
        const modules = installPaths(config).modules;
        try {
            for (const mod of existsSync(modules) ? readdirSyncSafe(modules) : []) {
                const realms = join(modules, mod, "realms");
                for (const realm of readdirSyncSafe(realms)) {
                    const file = join(realms, realm, "worldserver.conf");
                    if (!existsSync(file)) continue;
                    const match = readFileSync(file, "utf8").match(/^WorldDatabaseInfo\s*=\s*"([^"]+)"/m);
                    if (!match) continue;
                    const [host, port, user, password, database] = match[1].split(";");
                    if (host && port && user && database) candidates.push({ host, port, user, password: password ?? "", database, label: `worldserver.conf (${mod}.${realm})` });
                }
            }
        } catch {
            /* нет реалмов — нет и запасного пути */
        }
    }
    return candidates;
}

function readdirSyncSafe(path) {
    try {
        return existsSync(path) ? readdirSync(path) : [];
    } catch {
        return [];
    }
}

/** Клиент mysql.exe: из комплекта tswow или рядом с внешним сервером из node.conf. */
function mysqlClient() {
    const paths = installPaths();
    if (existsSync(paths.mysql)) return paths.mysql;
    const external = readNodeConf()["Database.MySQLExecutable"];
    if (external) {
        const sibling = join(dirname(external), "mysql.exe");
        if (existsSync(sibling)) return sibling;
    }
    return "";
}

// ── Живые запросы ───────────────────────────────────────────────────────────

let unavailableReason = "";
let activeDatabase = null; // последнее подключение, которое ответило
let localeTablesKnown = null; // есть ли *_locale таблицы в базе
let failedAt = 0; // когда база в последний раз не ответила
/** Пока база лежит, не дёргаем mysql.exe на каждый запрос (он блокирует сервер): пауза между попытками. */
const RETRY_AFTER_MS = 20000;

export function sqlStatus() {
    return {
        available: !unavailableReason,
        reason: unavailableReason,
        database: activeDatabase ? `${activeDatabase.database} @ ${activeDatabase.host}:${activeDatabase.port}` : "",
        offline: Boolean(findDump()),
        tdb: tdbStatus(),
    };
}

/** Экранирование строки для LIKE: кавычки и служебные символы не пропускаем. */
function safeLike(text) {
    return String(text ?? "")
        .replace(/[\\'"`%_\r\n\t;]/g, " ")
        .trim()
        .slice(0, 60);
}

/** Сколько ждём mysql.exe: ровно столько же, сколько ждал прежний execFileSync. */
const QUERY_TIMEOUT_MS = 15000;

async function runMysql(client, database, sql, { columnNames = false } = {}) {
    const args = [
        `--host=${database.host}`,
        `--port=${database.port}`,
        `--user=${database.user}`,
        `--database=${database.database}`,
        "--default-character-set=utf8mb4",
        "--batch",
        "--raw",
        "--connect-timeout=4",
        `--execute=${sql}`,
    ];
    if (!columnNames) args.push("--skip-column-names");
    const result = await runProcess(client, args, {
        env: { ...process.env, MYSQL_PWD: database.password },
        timeout: QUERY_TIMEOUT_MS,
        stdio: ["ignore", "pipe", "pipe"],
    });
    if (result.code !== 0) {
        // Прежний execFileSync бросал исключение с полем stderr — разбор причин
        // ниже по-прежнему смотрит именно туда, поэтому кладём его на место.
        const failure = new Error(result.stderr.trim() || `mysql.exe: ${result.timedOut ? "timeout" : result.code}`);
        failure.stderr = result.stderr;
        throw failure;
    }
    const output = result.stdout;
    return output.trim() ? output.replace(/\r?\n$/, "").split(/\r?\n/).map((line) => line.split("\t")) : [];
}

/**
 * Выполнить запрос в первой отвечающей базе; бросает понятную ошибку, если базы нет.
 * @returns {Promise<string[][]>} строки таблицы, значения — как их напечатал mysql.exe
 */
export async function query(sql, options = {}) {
    if (unavailableReason && Date.now() - failedAt < RETRY_AFTER_MS) throw new Error(unavailableReason);
    const client = mysqlClient();
    if (!client) {
        unavailableReason = "В инсталяции tswow не найден клиент MySQL (bin/mysql/mysql.exe).";
        throw new Error(unavailableReason);
    }
    const candidates = activeDatabase ? [activeDatabase] : worldDatabases();
    if (candidates.length === 0) {
        unavailableReason = "В node.conf инсталяции нет настроек Database.WorldDest / WorldSource — не знаю, куда подключаться.";
        throw new Error(unavailableReason);
    }
    let lastError = "";
    for (const database of candidates) {
        try {
            const rows = await runMysql(client, database, sql, options);
            unavailableReason = "";
            activeDatabase = database;
            return rows;
        } catch (error) {
            const stderr = String(error?.stderr ?? error?.message ?? "");
            lastError = stderr;
            if (/Unknown database/i.test(stderr)) continue; // world.dest ещё не собран — пробуем source
            break;
        }
    }
    activeDatabase = null;
    failedAt = Date.now();
    if (/Access denied/i.test(lastError)) {
        unavailableReason =
            "На порту MySQL кто-то отвечает, но не принимает логин из node.conf tswow (Database.WorldDest). " +
            "Скорее всего, это другой сервер MySQL, а консоль tswow не запущена.";
    } else if (/Unknown database/i.test(lastError)) {
        unavailableReason = "Базы данных мира ещё нет — соберите датасет в консоли tswow (build data) хотя бы раз.";
    } else if (/syntax|doesn't exist|Unknown column/i.test(lastError)) {
        unavailableReason = `Запрос к базе не удался: ${lastError.trim().slice(0, 200)}`;
    } else {
        unavailableReason = "База данных не отвечает: она поднимается вместе с консолью tswow (npm start в папке инсталяции).";
    }
    throw new Error(unavailableReason);
}

/** Есть ли в базе таблицы локализации (в свежих TDB — есть). */
async function hasLocaleTables() {
    if (localeTablesKnown !== null) return localeTablesKnown;
    // Ответ запоминаем только при успехе: пока базы нет, спрашиваем снова.
    const rows = await query("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name IN ('item_template_locale','creature_template_locale','gameobject_template_locale','quest_template_locale')");
    localeTablesKnown = Number(rows[0]?.[0]) >= 4;
    return localeTablesKnown;
}

/** HEX(...) в запросе спасает русские названия от потери кодировки. */
function decode(hex) {
    return Buffer.from(hex ?? "", "hex").toString("utf8");
}

const LIVE = {
    item: {
        table: "item_template",
        key: "entry",
        locale: { table: "item_template_locale", key: "ID", name: "Name" },
        select: "t.entry, HEX(t.name), t.Quality, t.ItemLevel, t.InventoryType, t.class, t.subclass, t.displayid",
        nameColumn: "t.name",
        map: ([entry, name, quality, itemLevel, inventoryType, cls, subclass, displayId], localized) => ({
            id: Number(entry),
            name: localized || decode(name),
            nameEn: decode(name),
            quality: Number(quality),
            itemLevel: Number(itemLevel),
            inventoryType: Number(inventoryType),
            cls: Number(cls),
            subclass: Number(subclass),
            displayId: Number(displayId),
        }),
    },
    creature: {
        table: "creature_template",
        key: "entry",
        locale: { table: "creature_template_locale", key: "entry", name: "Name", extra: "Title" },
        select: "t.entry, HEX(t.name), HEX(t.subname), t.minlevel, t.maxlevel, t.modelid1",
        nameColumn: "t.name",
        map: ([entry, name, subname, minLevel, maxLevel, model], localized, extra) => ({
            id: Number(entry),
            name: localized || decode(name),
            nameEn: decode(name),
            subname: extra || decode(subname),
            minLevel: Number(minLevel),
            maxLevel: Number(maxLevel),
            model: Number(model),
        }),
    },
    gameobject: {
        table: "gameobject_template",
        key: "entry",
        locale: { table: "gameobject_template_locale", key: "entry", name: "name" },
        select: "t.entry, HEX(t.name), t.type, t.displayId",
        nameColumn: "t.name",
        map: ([entry, name, type, displayId], localized) => ({
            id: Number(entry),
            name: localized || decode(name),
            nameEn: decode(name),
            type: Number(type),
            displayId: Number(displayId),
        }),
    },
    quest: {
        table: "quest_template",
        key: "ID",
        locale: { table: "quest_template_locale", key: "ID", name: "Title" },
        select: "t.ID, HEX(t.LogTitle), t.QuestLevel",
        nameColumn: "t.LogTitle",
        map: ([id, title, level], localized) => ({ id: Number(id), name: localized || decode(title), nameEn: decode(title), level: Number(level), subname: `уровень ${level}` }),
    },
};

async function liveSearch(kind, text, limit) {
    const spec = LIVE[kind];
    const term = safeLike(text);
    const numeric = Number(term);
    const withLocale = await hasLocaleTables();
    const localeSelect = withLocale ? `, HEX(l.${spec.locale.name})${spec.locale.extra ? `, HEX(l.${spec.locale.extra})` : ""}` : "";
    const join = withLocale ? ` LEFT JOIN ${spec.locale.table} l ON l.${spec.locale.key} = t.${spec.key} AND l.locale = '${PREFERRED_LOCALE}'` : "";
    let where;
    if (!term) where = "1";
    else if (Number.isInteger(numeric) && numeric > 0) where = `t.${spec.key} = ${numeric} OR t.${spec.key} LIKE '${numeric}%'`;
    else where = `${spec.nameColumn} LIKE '%${term}%'${withLocale ? ` OR l.${spec.locale.name} LIKE '%${term}%'` : ""}`;
    const rows = await query(`SELECT ${spec.select}${localeSelect} FROM ${spec.table} t${join} WHERE ${where} ORDER BY t.${spec.key} LIMIT ${Math.min(limit, 500)}`);
    return rows.map((row) => {
        const baseCount = spec.select.split(",").length;
        const localized = withLocale ? decode(row[baseCount] === "NULL" ? "" : row[baseCount]) : "";
        const extra = withLocale && spec.locale.extra ? decode(row[baseCount + 1] === "NULL" ? "" : row[baseCount + 1]) : "";
        return spec.map(row, localized, extra);
    });
}

const OFFLINE_NOTE = "Консоль tswow не запущена — показаны данные из дампа TDB (без контента ваших модулей).";

/**
 * Поиск: живая база → офлайн-дамп.
 * @returns {Promise<{items: object[], source: "sql"|"tdb", note: string}>}
 */
export async function searchWorld(kind, text, limit = 40) {
    if (!LIVE[kind]) throw new Error(`Неизвестный вид поиска: ${kind}`);
    let liveError = "";
    try {
        return { items: await liveSearch(kind, text, limit), source: "sql", note: "" };
    } catch (error) {
        liveError = error.message;
    }
    if (findDump()) {
        try {
            const items = await tdbSearch(kind, text, limit);
            return { items, source: "tdb", note: OFFLINE_NOTE };
        } catch (error) {
            throw new Error(`${liveError} Офлайн-дамп тоже не помог: ${error.message}`);
        }
    }
    throw new Error(liveError);
}

/** Одна запись (поисковые поля) по номеру: {item, source} или {item: undefined}. */
export async function findWorld(kind, id) {
    const number = Number(id) || 0;
    if (!number) return { item: undefined, source: "" };
    try {
        const items = await liveSearch(kind, String(number), 5);
        return { item: items.find((entry) => entry.id === number), source: "sql" };
    } catch (error) {
        if (!findDump()) throw error;
        return { item: await tdbFind(kind, number), source: "tdb", note: OFFLINE_NOTE };
    }
}

/**
 * Полная строка таблицы шаблона как объект {колонка: значение (строка|null)}.
 * Из живой базы — SELECT *, иначе из дампа по смещению. Плюс локализованное имя.
 */
export async function worldRow(kind, id) {
    const spec = LIVE[kind];
    const number = Number(id) || 0;
    if (!spec || !number) return undefined;
    try {
        const rows = await query(`SELECT * FROM ${spec.table} WHERE ${spec.key} = ${number}`, { columnNames: true });
        if (rows.length < 2) return { row: undefined, source: "sql" };
        const header = rows[0];
        const row = Object.fromEntries(header.map((column, index) => [column, rows[1][index] === "NULL" ? null : rows[1][index]]));
        let localizedName = "";
        if (await hasLocaleTables()) {
            const loc = await query(`SELECT HEX(${spec.locale.name}) FROM ${spec.locale.table} WHERE ${spec.locale.key} = ${number} AND locale = '${PREFERRED_LOCALE}'`);
            localizedName = decode(loc[0]?.[0] ?? "");
        }
        return { row, localizedName, source: "sql" };
    } catch (error) {
        if (!findDump()) throw error;
        const row = await tdbRow(kind, number);
        const found = await tdbFind(kind, number);
        return { row, localizedName: found && found.name !== found.nameEn ? found.name : "", source: "tdb", note: OFFLINE_NOTE };
    }
}

// Совместимость: старые вызовы возвращают просто список.
export const searchItems = async (text, limit) => (await searchWorld("item", text, limit)).items;
export const searchCreatures = async (text, limit) => (await searchWorld("creature", text, limit)).items;
export const searchQuests = async (text, limit) => (await searchWorld("quest", text, limit)).items;
export const searchGameObjects = async (text, limit) => (await searchWorld("gameobject", text, limit)).items;

/** Сброс подключения (смена инсталяции/датасета). */
export function resetSql() {
    unavailableReason = "";
    activeDatabase = null;
    localeTablesKnown = null;
    failedAt = 0;
}
