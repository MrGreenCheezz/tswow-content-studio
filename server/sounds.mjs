// Справочник звуков клиента: что можно повесить на заклинание и как это слушать
// прямо в браузере.
//
// SoundEntries.dbc — одна строка на «звук» в понимании игры: имя
// («Fireball Impact»), папка (DirectoryBase, например Sound\Spells) и до десяти
// файлов. Несколько файлов — это не ошибка, а разнообразие: клиент каждый раз
// берёт случайный из списка, поэтому удар молнии не звучит десять раз подряд
// одинаково. Значит и выбирать человек должен не «звук», а «звук и какой
// именно из вариантов» — отсюда пара (id, index) во всех функциях ниже.
//
// Формат файлов клиента 3.3.5 — .wav (несжатый PCM 16 бит) и .mp3. Оба браузер
// играет тегом <audio> как есть, конвертировать нечего: единственное, что нужно
// от сервера, — отдать файл с верным content-type.
//
// Распаковка идёт через ту же очередь, что модели и карты: файл достаётся из
// архивов клиента один раз и остаётся в cache/sounds/<id>-<номер>.<расширение>.

import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { STUDIO_ROOT } from "./config.mjs";
import { openDbc } from "./dbc.mjs";
import { extractClientFiles } from "./m2.mjs";
import { run as runJob } from "./jobs.mjs";
import { rankedSearch } from "./search.mjs";
import { hasContent, safePath } from "./textures.mjs";

/** Распакованные звуки: cache/sounds/<id>-<номер варианта>.<расширение>. */
const CACHE_ROOT = join(STUDIO_ROOT, "cache", "sounds");

/** Сколько вариантов файла держит одна строка SoundEntries. */
const FILE_SLOTS = 10;

let cache = null;

/** Пути в DBC записаны через обратную косую; заодно снимаем пробелы по краям. */
function clean(value) {
    return String(value ?? "").trim().replace(/\//g, "\\");
}

/** Расширение файла в нижнем регистре («wav», «mp3»); пусто — расширения нет. */
function extensionOf(file) {
    const match = /\.([a-z0-9]+)$/i.exec(String(file ?? ""));
    return match ? match[1].toLowerCase() : "";
}

/**
 * Путь файла внутри архивов клиента: папка строки плюс имя варианта.
 *
 * В DBC попадается мусор из чужих сборок — например, у строки 13401
 * DirectoryBase равен `\\guldan\Drive2\projects\WoW\…`, то есть сетевой путь с
 * машины сборщика. В клиент такое не ведёт, и распаковщику его показывать незачем.
 *
 * @returns {string} пусто, если путь заведомо не про архивы клиента
 */
function clientPathOf(dir, file) {
    const folder = clean(dir).replace(/\\+$/, "");
    const name = clean(file).replace(/^\\+/, "");
    if (!name) return "";
    const path = folder ? `${folder}\\${name}` : name;
    if (path.startsWith("\\\\") || !safePath(path)) return "";
    return path;
}

/** Список звуков датасета: id, имя, папка, варианты файлов. */
function soundIndex() {
    if (cache) return cache;

    const dbc = openDbc("SoundEntries");
    const items = [];
    const byId = new Map();
    for (let row = 0; row < dbc.rowCount; row++) {
        const id = dbc.number(row, "ID");
        if (!id) continue;
        const files = [];
        for (let index = 0; index < FILE_SLOTS; index++) {
            const file = clean(dbc.string(row, "File", index));
            // Вариант без расширения слушать нечем: в 3.3.5 таких два на все
            // двадцать пять тысяч (у 12292 — оборванное имя, у 13401 — остаток
            // сетевого пути со сборочной машины Blizzard).
            if (file && extensionOf(file)) files.push({ index, file });
        }
        // Строка без единого файла — заготовка: показывать её в пикере нечего.
        if (files.length === 0) continue;
        const entry = { id, name: clean(dbc.string(row, "Name")), dir: clean(dbc.string(row, "DirectoryBase")), files };
        items.push(entry);
        byId.set(id, entry);
    }
    items.sort((left, right) => left.id - right.id);

    cache = { items, byId };
    return cache;
}

/**
 * Поиск звука: по имени строки, по именам самих файлов, по папке и по номеру.
 * Имя файла ищется наравне с именем строки не для красоты: имена в DBC часто
 * не про то, что слышно. Строка 3 названа «Invisibility Impact», а файл в ней —
 * `Dispel_Low_Base.wav`; по имени строки такой звук не найти.
 *
 * @param {string} query
 * @param {{limit?: number, offset?: number}} [options]
 * @returns {{items: Array<{id: number, name: string, dir: string, files: Array<{index: number, file: string}>}>,
 *           total: number, offset: number, limit: number}}
 */
export function searchSounds(query, { limit = 40, offset = 0 } = {}) {
    return rankedSearch(soundIndex().items, query, {
        fields: [
            (entry) => entry.name,
            (entry) => entry.files.map((variant) => variant.file).join(" "),
            (entry) => String(entry.id),
            (entry) => entry.dir,
        ],
        limit,
        offset,
    });
}

/**
 * Файл варианта звука на диске: если его ещё нет — достаём из архивов клиента.
 *
 * @param {number} id номер строки SoundEntries
 * @param {number} index номер варианта внутри строки (0..9)
 * @returns {Promise<string>} путь к файлу или пустая строка, если такого нет
 */
export async function soundFile(id, index) {
    const entry = soundIndex().byId.get(Number(id));
    if (!entry) return "";
    const variant = entry.files.find((file) => file.index === Number(index));
    if (!variant) return "";

    const target = join(CACHE_ROOT, `${entry.id}-${variant.index}.${extensionOf(variant.file)}`);
    if (hasContent(target)) return target;

    const path = clientPathOf(entry.dir, variant.file);
    if (!path) return "";

    // Один и тот же звук просится сразу из нескольких мест страницы (список и
    // проигрыватель): очередь сводит эти просьбы в одну распаковку.
    return runJob(`sound:${entry.id}-${variant.index}`, `Звук ${variant.file}`, async (report) => {
        // Пока задача стояла в очереди, файл мог появиться от соседнего запроса.
        if (hasContent(target)) return target;
        const files = await extractClientFiles([path], { signal: report.signal });
        report.check();
        const data = files?.get(path);
        if (!data || data.length === 0) return "";
        mkdirSync(CACHE_ROOT, { recursive: true });
        // Через временное имя: недописанный файл не должен попасть в браузер,
        // если распаковку оборвали на полуслове.
        const part = `${target}.part`;
        try {
            writeFileSync(part, data);
            renameSync(part, target);
        } catch {
            rmSync(part, { force: true });
            return "";
        }
        return target;
    });
}

/**
 * Сброс справочника — вызывать при смене датасета или клиента.
 *
 * Заодно чистим распакованное: имя файла в кэше — это номер строки и номер
 * варианта, а какой звук за ними стоит, решает датасет. У другого датасета за
 * теми же номерами лежит другой звук, и старый файл выдавался бы за него.
 * Так же поступает resetMeshCache() с разобранными моделями.
 */
export function resetSounds() {
    cache = null;
    rmSync(CACHE_ROOT, { recursive: true, force: true });
}
