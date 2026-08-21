// Кривые баланса: с чем игра сама сравнивает предмет или существо такого уровня.
//
// Вопрос «сколько силы положить на кольцо 60 уровня» без эталона не имеет ответа,
// поэтому эталон берётся из самой игры, а не выдумывается:
//
//   предмет  — RandPropPoints.dbc: сколько очков характеристик игра отводит на
//              уровень предмета и его качество. Файл лежит в датасете, поэтому
//              бюджет считается всегда — ни базы, ни сервера для него не нужно;
//   существо — медиана здоровья и урона по creature_template. В 3.3.5 у существа
//              нет своих hp и damage: в шаблоне лежат только МНОЖИТЕЛИ
//              (HealthModifier / DamageModifier), а сами числа — в
//              creature_classlevelstats на пару «уровень + класс». Поэтому
//              эталон = база уровня × множитель шаблона, и без соединения двух
//              таблиц он не считается.
//
// Чего здесь принципиально нет — придуманных чисел. Нет базы и нет дампа TDB —
// возвращается {available:false, reason}, и интерфейс просто ничего не рисует.
// Ноль вместо неизвестного здесь врал бы убедительнее, чем пустое место.

import { closeSync, createReadStream, existsSync, mkdirSync, openSync, readFileSync, readSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { STUDIO_ROOT, currentDataset } from "./config.mjs";
import { openDbc } from "./dbc.mjs";
import { run as runJob } from "./jobs.mjs";
import { query } from "./sql.mjs";
import { parseTuple, tdbIndex } from "./tdb.mjs";

// ── Бюджет характеристик предмета ───────────────────────────────────────────

/**
 * Пять групп слотов из RandPropPoints: у каждой строки (уровень предмета) по
 * пять значений на качество. Порядок групп — тот же, что в ядре
 * (Item::GenerateEnchSuffixFactor): шлем и грудь получают полный бюджет, кольцо
 * чуть больше половины, лук — треть. Проверяется по самому файлу: на 80 уровне
 * у эпика выходит 57 / 43 / 32 / 25 / 18, то есть 1 / 0.75 / 0.56 / 0.44 / 0.32
 * — классические доли слотов.
 *
 * `key` уезжает наружу как slotNote: подпись к нему рисует интерфейс, поэтому
 * здесь только опознавательный ключ, без готового текста.
 */
export const SLOT_GROUPS = [
    { key: "ARMOR_MAIN", index: 0, inventoryTypes: ["HEAD", "SHIRT", "CHEST", "LEGS", "TWOHAND", "ROBE"] },
    { key: "ARMOR_MINOR", index: 1, inventoryTypes: ["SHOULDER", "WAIST", "FEET", "HANDS", "TRINKET"] },
    { key: "JEWELRY", index: 2, inventoryTypes: ["NECK", "WRISTS", "FINGER", "SHIELD", "BACK", "TOME"] },
    { key: "WEAPON_1H", index: 3, inventoryTypes: ["WEAPON", "MAINHAND", "OFFHAND"] },
    { key: "RANGED", index: 4, inventoryTypes: ["RANGED", "THROWN", "WAND_GUN"] },
];

/** Слоты, которым игра очков не отводит вовсе: сумка, плащ гильдии, колчан, реликвия. */
const SLOTS_WITHOUT_POINTS = new Set(["NON_EQUIPPABLE", "BAG", "TABARD", "AMMO", "QUIVER", "RELIC"]);

/** Номера ItemInventoryType — чтобы принимать и число из item_template, и имя из рецепта. */
const INVENTORY_NAMES = [
    "NON_EQUIPPABLE", "HEAD", "NECK", "SHOULDER", "SHIRT", "CHEST", "WAIST", "LEGS", "FEET", "WRISTS",
    "HANDS", "FINGER", "TRINKET", "WEAPON", "SHIELD", "RANGED", "BACK", "TWOHAND", "BAG", "TABARD",
    "ROBE", "MAINHAND", "OFFHAND", "TOME", "AMMO", "THROWN", "WAND_GUN", "QUIVER", "RELIC",
];

/**
 * Качество → колонка RandPropPoints. Колонок всего три: у серого и белого
 * очков нет в принципе, а легендарное и наследуемое игра считает по эпической
 * строке — своей у них нет, и это честно помечено флагом approximate.
 */
const QUALITY_COLUMNS = { GREEN: "Good", BLUE: "Superior", PURPLE: "Epic", ORANGE: "Epic", HEIRLOOM: "Epic" };

/**
 * Имена качества: свои (ItemQuality в tswow), английские игровые и номера из
 * item_template. Номер 7 — наследуемое в TrinityCore, у tswow под этим именем
 * идёт 6: обе трактовки ведут в одну колонку, спорить не о чем.
 */
const QUALITY_ALIASES = {
    GRAY: "GRAY", GREY: "GRAY", POOR: "GRAY", 0: "GRAY",
    WHITE: "WHITE", COMMON: "WHITE", 1: "WHITE",
    GREEN: "GREEN", UNCOMMON: "GREEN", GOOD: "GREEN", 2: "GREEN",
    BLUE: "BLUE", RARE: "BLUE", SUPERIOR: "BLUE", 3: "BLUE",
    PURPLE: "PURPLE", EPIC: "PURPLE", 4: "PURPLE",
    ORANGE: "ORANGE", LEGENDARY: "ORANGE", 5: "ORANGE",
    HEIRLOOM: "HEIRLOOM", ARTIFACT: "HEIRLOOM", 6: "HEIRLOOM", 7: "HEIRLOOM",
};

/** Имя качества студии или "" — числа и английские названия тоже принимаются. */
function normalizeQuality(quality) {
    if (quality === null || quality === undefined) return "";
    const key = typeof quality === "number" ? String(Math.trunc(quality)) : String(quality).trim().toUpperCase();
    return QUALITY_ALIASES[key] ?? "";
}

/** Группа слотов по имени/номеру ItemInventoryType, по ключу группы или undefined. */
function normalizeSlot(slot) {
    if (slot === null || slot === undefined || slot === "") return undefined;
    const raw = typeof slot === "number" ? String(Math.trunc(slot)) : String(slot).trim().toUpperCase();
    const name = /^\d+$/.test(raw) ? (INVENTORY_NAMES[Number(raw)] ?? "") : raw;
    if (!name) return undefined;
    const byKey = SLOT_GROUPS.find((group) => group.key === name);
    if (byKey) return byKey;
    if (SLOTS_WITHOUT_POINTS.has(name)) return null; // слот известен, но очков у него нет
    return SLOT_GROUPS.find((group) => group.inventoryTypes.includes(name));
}

let levelRows = null; // уровень предмета → номер строки RandPropPoints

/** Строки DBC по уровню предмета. Файл идёт подряд с 1, но полагаться на это нельзя. */
function itemLevelRows(dbc) {
    if (levelRows) return levelRows;
    levelRows = new Map();
    for (let row = 0; row < dbc.rowCount; row++) levelRows.set(dbc.number(row, "ID"), row);
    return levelRows;
}

/**
 * Бюджет характеристик для уровня предмета и качества.
 *
 * @param {number} itemLevel уровень предмета (ItemLevel, не требуемый уровень игрока)
 * @param {string|number} quality качество: GREEN/BLUE/PURPLE…, EPIC/RARE…, либо номер
 * @param {string|number} [slot] слот (ItemInventoryType или ключ группы); по умолчанию
 *        ARMOR_MAIN — слот с полным бюджетом, от которого считаются доли остальных
 * @returns {Promise<{available: true, budget: number, source: string, slotNote: string,
 *                    itemLevel: number, quality: string, qualityColumn: string,
 *                    approximate: boolean, bySlot: Record<string, number>}
 *                 | {available: false, reason: string}>}
 */
export async function itemBudget(itemLevel, quality, slot) {
    const level = Math.trunc(Number(itemLevel));
    const name = normalizeQuality(quality);
    if (!name) return { available: false, reason: `Неизвестное качество предмета: ${quality}` };
    const column = QUALITY_COLUMNS[name];
    if (!column) {
        return { available: false, reason: "Игровой эталон есть только у зелёных, синих и эпических предметов — у серых и белых игра очков характеристик не считает." };
    }

    const group = normalizeSlot(slot);
    if (group === null) return { available: false, reason: `Слот «${slot}» очков характеристик не получает — игра не даёт эталона для сумок, плащей гильдии, колчанов и реликвий.` };

    let dbc;
    try {
        dbc = openDbc("RandPropPoints");
    } catch (error) {
        // Нет датасета или файла — причина у openDbc уже человеческая, своей не надо.
        return { available: false, reason: error.message };
    }

    const rows = itemLevelRows(dbc);
    const row = rows.get(level);
    if (row === undefined) {
        const known = [...rows.keys()];
        return { available: false, reason: `RandPropPoints.dbc знает уровни предметов с ${Math.min(...known)} по ${Math.max(...known)} — уровня ${level} в таблице нет.` };
    }

    const bySlot = {};
    for (const entry of SLOT_GROUPS) bySlot[entry.key] = dbc.number(row, column, entry.index);
    const chosen = group ?? SLOT_GROUPS[0];
    const budget = bySlot[chosen.key];
    // Ноль в таблице — не «нет данных», а «игра тут ничего не отводит» (первые
    // уровни предметов пустые целиком). Показывать «0 из 0» бессмысленно, поэтому
    // это тоже недоступность, только с другой причиной.
    if (!(budget > 0)) {
        return { available: false, reason: `Предметам ${level} уровня такого качества игра очков характеристик не отводит — сравнивать не с чем.` };
    }

    return {
        available: true,
        budget,
        source: "RandPropPoints.dbc",
        slotNote: chosen.key,
        itemLevel: level,
        quality: name,
        qualityColumn: column,
        // У легендарного и наследуемого своей строки в файле нет — взята эпическая.
        approximate: name === "ORANGE" || name === "HEIRLOOM",
        bySlot,
    };
}

// ── Норма существа по уровню ────────────────────────────────────────────────

/**
 * Типы существ, которых в эталоне быть не должно: криттеры, тотемы, боевые
 * питомцы-безделушки, газовые облака и «не указано» (служебные пустышки и
 * триггеры). Иначе медиана уровня 10 уезжает вниз на кроликах.
 */
const NON_COMBAT_TYPES = new Set([8, 10, 11, 12, 13]);

/** Верхний уровень, о котором вообще имеет смысл спрашивать (83 — предел 3.3.5 плюс запас). */
const MAX_LEVEL = 100;

const CACHE_DIR = join(STUDIO_ROOT, "cache");
/** Версия формата кэша: меняется, когда меняется состав возвращаемых чисел. */
const FORMAT = 1;

let memory = new Map(); // уровень → готовый ответ
let fileCache = null; // содержимое cache/curves-<датасет>.json
let classStats = null; // «уровень:класс» → базовые числа creature_classlevelstats
const counters = { computed: 0, cached: 0 };

/** Кэш существ отдельный на датасет: в каждом свой набор существ. */
function cacheFile() {
    const dataset = currentDataset();
    return dataset ? join(CACHE_DIR, `curves-${dataset.id}.json`) : "";
}

function loadFileCache() {
    if (fileCache) return fileCache;
    const file = cacheFile();
    fileCache = { format: FORMAT, levels: {}, classStats: null };
    if (!file || !existsSync(file)) return fileCache;
    try {
        const stored = JSON.parse(readFileSync(file, "utf8"));
        if (stored?.format === FORMAT) fileCache = { levels: {}, classStats: null, ...stored };
    } catch {
        // Битый кэш — просто посчитаем заново.
    }
    return fileCache;
}

function saveFileCache() {
    const file = cacheFile();
    if (!file) return;
    try {
        mkdirSync(CACHE_DIR, { recursive: true });
        writeFileSync(file, JSON.stringify(fileCache), "utf8");
    } catch (error) {
        console.warn(`[студия] не удалось сохранить кэш кривых: ${error.message}`);
    }
}

/** Медиана и квантили по уже отсортированному массиву. */
function quantile(sorted, part) {
    if (sorted.length === 0) return 0;
    const position = (sorted.length - 1) * part;
    const low = Math.floor(position);
    const high = Math.ceil(position);
    return sorted[low] + (sorted[high] - sorted[low]) * (position - low);
}

/**
 * Округление под показ. Ступенчатое не ради красоты: в выборку попадают и
 * невидимые пустышки с сотыми долями здоровья, а «0 хп» в ответе читался бы как
 * поломка, а не как край выборки.
 */
function round(value) {
    if (!Number.isFinite(value)) return 0;
    const size = Math.abs(value);
    if (size >= 100) return Math.round(value);
    if (size >= 1) return Math.round(value * 10) / 10;
    return Math.round(value * 1000) / 1000;
}

/** Ранги существ (CreatureRank в tswow) — ключи разбивки byRank. */
const RANK_NAMES = ["NORMAL", "ELITE", "RARE_ELITE", "BOSS", "RARE"];

/**
 * Разброс по выборке: края, медиана и «обычный» коридор.
 *
 * min и max — настоящие края (в них попадает и мировой босс, и невидимый
 * триггер с единицей здоровья), поэтому для фразы «обычно 1200–1600» отдельно
 * считается usual — четверти без хвостов.
 */
function distribution(entries) {
    const health = entries.map((entry) => entry.health).sort((left, right) => left - right);
    const damage = entries.map((entry) => entry.damage).sort((left, right) => left - right);
    return {
        health: { min: round(health[0]), median: round(quantile(health, 0.5)), max: round(health[health.length - 1]) },
        damage: { min: round(damage[0]), median: round(quantile(damage, 0.5)), max: round(damage[damage.length - 1]) },
        usual: {
            health: { low: round(quantile(health, 0.25)), high: round(quantile(health, 0.75)) },
            damage: { low: round(quantile(damage, 0.25)), high: round(quantile(damage, 0.75)) },
        },
        sample: entries.length,
    };
}

/**
 * Считает эталон по списку строк {rank, type, unitClass, expansion, baseHealth,
 * baseDamage, health, damage}. Форма одна на оба источника — живую базу и дамп:
 * расходиться числам из-за источника нельзя.
 */
function summarize(level, entries, origin) {
    const useful = entries.filter((entry) => !NON_COMBAT_TYPES.has(entry.type) && entry.health > 0 && entry.damage > 0);
    if (useful.length === 0) return { available: false, reason: `В базе нет существ ${level} уровня — эталон не из чего составить.` };

    // Обычный моб и элита одного уровня — разные миры (у элиты множитель здоровья
    // в разы больше), поэтому кроме общей картины отдаётся разбивка по рангам:
    // рецепт существа ранг знает и может спросить именно свою строку.
    const byRank = {};
    for (const [rank, name] of RANK_NAMES.entries()) {
        const group = useful.filter((entry) => entry.rank === rank);
        if (group.length > 0) byRank[name] = distribution(group);
    }

    // База уровня зависит от класса существа и «эпохи» (exp): у ванильного и
    // котловского существа 80 уровня она разная. Отдаём ту пару, что встречается
    // чаще всего — по ней интерфейс переводит множитель формы в живые хиты.
    const pairs = new Map();
    for (const entry of useful) {
        const key = `${entry.unitClass}:${entry.expansion}`;
        const seen = pairs.get(key) ?? { unitClass: entry.unitClass, expansion: entry.expansion, health: entry.baseHealth, damage: entry.baseDamage, count: 0 };
        seen.count++;
        pairs.set(key, seen);
    }
    const common = [...pairs.values()].sort((left, right) => right.count - left.count)[0];

    return {
        available: true,
        level,
        ...distribution(useful),
        byRank,
        source: "creature_template + creature_classlevelstats",
        origin,
        base: { unitClass: common.unitClass, expansion: common.expansion, health: round(common.health), damage: round(common.damage) },
        computedAt: Date.now(),
    };
}

/** Строки из живой базы: одно соединение, весь отбор делает MySQL. */
async function entriesFromSql(level) {
    const rows = await query(
        "SELECT ct.rank, ct.type, ct.unit_class, ct.exp, ct.HealthModifier, ct.DamageModifier," +
            " CASE ct.exp WHEN 1 THEN s.basehp1 WHEN 2 THEN s.basehp2 ELSE s.basehp0 END," +
            " CASE ct.exp WHEN 1 THEN s.damage_exp1 WHEN 2 THEN s.damage_exp2 ELSE s.damage_base END" +
            ` FROM creature_template ct JOIN creature_classlevelstats s ON s.level = ${level} AND s.class = ct.unit_class` +
            ` WHERE ct.minlevel <= ${level} AND ct.maxlevel >= ${level}`,
    );
    return rows.map((row) => {
        const healthMod = Number(row[4]) || 0;
        const damageMod = Number(row[5]) || 0;
        const baseHealth = Number(row[6]) || 0;
        const baseDamage = Number(row[7]) || 0;
        return {
            rank: Number(row[0]) || 0,
            type: Number(row[1]) || 0,
            unitClass: Number(row[2]) || 0,
            expansion: Number(row[3]) || 0,
            baseHealth,
            baseDamage,
            health: baseHealth * healthMod,
            damage: baseDamage * damageMod,
        };
    });
}

// ── Офлайн: то же самое по дампу TDB ────────────────────────────────────────

/** Конец кортежа `( … )` в дампе: кавычки и \-экранирование внутри пропускаются. */
function tupleEnd(buffer, start) {
    let position = start + 1;
    while (position < buffer.length) {
        const byte = buffer[position];
        if (byte === 0x27) {
            position++;
            while (position < buffer.length) {
                if (buffer[position] === 0x5c) position += 2;
                else if (buffer[position] === 0x27) break;
                else position++;
            }
            position++;
            continue;
        }
        if (byte === 0x29) return position;
        position++;
    }
    return -1;
}

const CLASS_STATS_TABLE = "creature_classlevelstats";

/**
 * Базовые числа уровня из дампа. Индекс TDB (server/tdb.mjs) знает только четыре
 * таблицы шаблонов, а creature_classlevelstats среди них нет — поэтому дамп
 * читается потоком до её блока и на этом обрывается: нужный кусок лежит около
 * 100 МБ от начала файла, дочитывать остальные 180 незачем.
 */
async function classStatsFromDump(dump, report) {
    const head = Buffer.from(`CREATE TABLE \`${CLASS_STATS_TABLE}\``);
    const tail = Buffer.from("UNLOCK TABLES;");
    const stream = createReadStream(dump, { highWaterMark: 4 * 1024 * 1024 });
    const total = statSync(dump).size;
    let carry = Buffer.alloc(0);
    let region = null; // накопленный блок таблицы, когда он начался
    let seen = 0;

    try {
        for await (const chunk of stream) {
            seen += chunk.length;
            report?.(CLASS_STATS_TABLE, seen, total);
            report?.check();
            const buffer = carry.length ? Buffer.concat([carry, chunk]) : chunk;
            if (!region) {
                const at = buffer.indexOf(head);
                if (at < 0) {
                    // Хвост оставляем на случай, если маркер разрезало границей чтения.
                    carry = buffer.subarray(Math.max(0, buffer.length - head.length));
                    continue;
                }
                region = buffer.subarray(at);
            } else {
                region = Buffer.concat([region, chunk]);
            }
            carry = Buffer.alloc(0);
            const end = region.indexOf(tail);
            if (end >= 0) return parseClassStats(region.subarray(0, end));
        }
    } finally {
        stream.destroy();
    }
    return region ? parseClassStats(region) : new Map();
}

function parseClassStats(region) {
    const text = region.toString("latin1");
    const create = text.match(/CREATE TABLE [^(]*\(([\s\S]*?)\n\)/);
    const columns = [];
    for (const line of (create?.[1] ?? "").split("\n")) {
        const match = line.match(/^\s*`([^`]+)`\s+\S/);
        if (match) columns.push(match[1]);
    }
    const at = Object.fromEntries(columns.map((column, index) => [column, index]));
    const stats = new Map();
    const marker = `INSERT INTO \`${CLASS_STATS_TABLE}\` VALUES `;
    let from = text.indexOf(marker);
    while (from >= 0) {
        let position = from + marker.length;
        while (position < region.length && region[position] === 0x28) {
            const end = tupleEnd(region, position);
            if (end < 0) break;
            const values = parseTuple(region, position, end);
            const number = (column) => Number(values[at[column]]) || 0;
            stats.set(`${number("level")}:${number("class")}`, {
                health: [number("basehp0"), number("basehp1"), number("basehp2")],
                damage: [number("damage_base"), number("damage_exp1"), number("damage_exp2")],
            });
            position = end + 1;
            while (position < region.length && (region[position] === 0x2c || region[position] === 0x20)) position++;
        }
        from = text.indexOf(marker, position);
    }
    return stats;
}

/** Базовые числа уровня: из памяти, из кэша студии или из дампа. */
async function classLevelStats(dump, report) {
    if (classStats) return classStats;
    const stored = loadFileCache().classStats;
    if (stored) {
        classStats = new Map(Object.entries(stored));
        return classStats;
    }
    classStats = await classStatsFromDump(dump, report);
    fileCache.classStats = Object.fromEntries(classStats);
    saveFileCache();
    return classStats;
}

/**
 * Строки из дампа: индекс TDB даёт смещение каждой строки creature_template,
 * по нему читаются только те существа, что доживают до нужного уровня.
 */
async function entriesFromDump(level, report) {
    const index = await tdbIndex();
    const stats = await classLevelStats(index.dump, report);
    const columns = index.columns.creature_template ?? [];
    const at = Object.fromEntries(columns.map((column, position) => [column, position]));
    const wanted = index.lists.creature.filter((row) => row.minLevel <= level && row.maxLevel >= level);

    const entries = [];
    const handle = openSync(index.dump, "r");
    try {
        let done = 0;
        for (const row of wanted) {
            const buffer = Buffer.alloc(row.length);
            readSync(handle, buffer, 0, row.length, row.offset);
            const values = parseTuple(buffer, 0, row.length - 1);
            const number = (column) => Number(values[at[column]]) || 0;
            const unitClass = number("unit_class");
            const base = stats.get(`${level}:${unitClass}`);
            if (!base) continue;
            const expansion = Math.min(Math.max(number("exp"), 0), 2);
            entries.push({
                rank: number("rank"),
                type: number("type"),
                unitClass,
                expansion,
                baseHealth: base.health[expansion],
                baseDamage: base.damage[expansion],
                health: base.health[expansion] * number("HealthModifier"),
                damage: base.damage[expansion] * number("DamageModifier"),
            });
            if (++done % 500 === 0) {
                report?.("creature_template", done, wanted.length);
                report?.check();
            }
        }
    } finally {
        closeSync(handle);
    }
    return entries;
}

/**
 * Норма существа: медиана здоровья и урона по существам этого уровня.
 *
 * Считается один раз на уровень и кладётся в cache/curves-<датасет>.json —
 * запрос тяжёлый (соединение creature_template с базовыми числами уровня), а
 * ответ не меняется, пока не меняется база. Сама работа идёт через очередь
 * задач: второй запрос того же уровня присоединяется к первому, а не запускает
 * второй такой же.
 *
 * @param {number} level уровень существа
 * @returns {Promise<{available: true, level: number, health: {min: number, median: number, max: number},
 *                    damage: {min: number, median: number, max: number},
 *                    usual: object, sample: number, source: string, origin: "sql"|"tdb",
 *                    base: {unitClass: number, expansion: number, health: number, damage: number}}
 *                 | {available: false, reason: string}>}
 */
export async function creatureNorm(level) {
    const wanted = Math.trunc(Number(level));
    if (!Number.isFinite(wanted) || wanted < 1 || wanted > MAX_LEVEL) {
        return { available: false, reason: `Эталон считается для уровней с 1 по ${MAX_LEVEL}, а спрошен ${level}.` };
    }

    const known = memory.get(wanted);
    if (known) {
        counters.cached++;
        return known;
    }
    const stored = loadFileCache().levels[wanted];
    if (stored) {
        counters.cached++;
        memory.set(wanted, stored);
        return stored;
    }

    return runJob(`curves:creature:${wanted}`, `creature_template · ${wanted}`, async (report) => {
        // Пока стояли в очереди, тот же уровень мог посчитать кто-то другой.
        const done = memory.get(wanted);
        if (done) return done;

        counters.computed++;
        let liveError = "";
        let answer;
        try {
            report?.("creature_template", 0, 0);
            answer = summarize(wanted, await entriesFromSql(wanted), "sql");
        } catch (error) {
            liveError = error.message;
        }
        if (!answer) {
            // Запасной путь тот же, что у офлайн-поиска, — дамп TDB. Проверять его
            // наличие заранее не нужно: tdbIndex() сам объясняет, чего не хватает,
            // и объяснение это уже переведено.
            try {
                answer = summarize(wanted, await entriesFromDump(wanted, report), "tdb");
            } catch (error) {
                return { available: false, reason: `${liveError} Офлайн-дамп тоже не помог: ${error.message}` };
            }
        }

        memory.set(wanted, answer);
        // На диск кладём только ответ живой базы: он единственный видит контент
        // ваших модулей. Ответ из дампа живёт до перезапуска студии — иначе он
        // так и остался бы «базой из коробки» после запуска консоли tswow.
        if (answer.available && answer.origin === "sql") {
            loadFileCache().levels[wanted] = answer;
            saveFileCache();
        }
        return answer;
    });
}

/** Что уже посчитано, а что пришло из кэша — для проверок и диагностики. */
export function curvesStats() {
    return { ...counters, levels: memory.size };
}

/** Сброс кэшей (смена датасета или инсталяции). Файл кэша не трогаем: он свой на датасет. */
export function resetCurves() {
    levelRows = null;
    memory = new Map();
    fileCache = null;
    classStats = null;
    counters.computed = 0;
    counters.cached = 0;
}
