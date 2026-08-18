// Иконки клиента: полный список из архивов, распаковка в PNG, каталог для выбора.
//
// Раньше и каталог, и распаковка строились по SpellIcon.dbc: выбрать можно было
// только иконку, у которой есть строка в этом DBC (≈3200 из ≈6300 в клиенте), а
// PNG клались как <id>.png — то есть иконка без строки в DBC не могла получить
// картинку в принципе. Теперь источник — сами архивы клиента (все
// Interface\Icons\*.blp), имя файла PNG равно имени иконки, а SpellIcon нужен
// лишь для подстановки id там, где его ждёт tswow (и для совместимости со
// старыми папками, где картинки лежат как <id>.png).
//
// Распаковку можно запускать и без веб-студии: `unpack.bat icons` (см. unpack.mjs).

import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { installPaths, loadConfig, saveConfig, STUDIO_ROOT } from "./config.mjs";
import { spellIconIndex } from "./dbc.mjs";
import { rankedSearch } from "./search.mjs";
import { hasContent, LIST_ROOT, listClientArchives, readArchiveListfile, safePath } from "./textures.mjs";

/** Куда складываются PNG иконок: icons/<имя иконки>.png */
export const ICONS_ROOT = join(STUDIO_ROOT, "icons");
const TEMP_ROOT = join(STUDIO_ROOT, "cache", "icons.tmp");
const LIST_CACHE = join(STUDIO_ROOT, "cache", "client-icons.json");
/** Иконки живут одной плоской папкой — имя файла уникально во всём клиенте. */
const ICON_FILE = /^interface\\icons\\([^\\]+)\.blp$/i;

const state = { running: false, log: [], done: 0, total: 0, finished: false, error: "", clientPath: "" };

function log(line) {
    state.log.push(line);
    if (state.log.length > 200) state.log.shift();
}

function run(command, args, options = {}) {
    return new Promise((resolve) => {
        const child = spawn(command, args, { windowsHide: true, ...options });
        let out = "";
        child.stdout?.on("data", (chunk) => (out += chunk.toString()));
        child.stderr?.on("data", (chunk) => (out += chunk.toString()));
        child.on("error", (error) => resolve({ code: -1, out: `${out}${error.message}` }));
        child.on("close", (code) => resolve({ code: code ?? -1, out }));
    });
}

/** Папка клиента: из node.conf (Default.Client) — там же, где её ищет tswow. */
export function detectClientPath() {
    const config = loadConfig();
    if (config.clientPath && existsSync(join(config.clientPath, "Data"))) return config.clientPath;
    try {
        const text = readFileSync(join(installPaths().root, "node.conf"), "utf8");
        const match = text.match(/^Default\.Client\s*=\s*"([^"]+)"/m);
        if (match) {
            const path = match[1].replace(/\\\\/g, "\\");
            if (existsSync(join(path, "Data"))) return path;
        }
    } catch {
        /* node.conf может отсутствовать */
    }
    return "";
}

function toolsAvailable() {
    return {
        extractor: existsSync(join(STUDIO_ROOT, "tools", "mpqextractor.exe")),
        converter: existsSync(join(installPaths().root, "bin", "BLPConverter", "blpconverter.exe")),
    };
}

// ── Список иконок клиента ───────────────────────────────────────────────────

/** Подпись набора архивов: путь+размер+время. Изменился клиент — перечитаем списки. */
function archivesSignature(archives) {
    return archives
        .map((archive) => {
            try {
                const info = statSync(archive);
                return `${archive}:${info.size}:${Math.round(info.mtimeMs)}`;
            } catch {
                return `${archive}:?`;
            }
        })
        .join("|");
}

/**
 * Ассеты модулей tswow кладёт в клиент папками (Data/**\/patch-*.MPQ/): там
 * тоже могут лежать иконки, и в listfile архивов их, конечно, нет.
 * @returns {Map<string, string>} имя в нижнем регистре → путь файла на диске
 */
function folderIcons(clientPath) {
    const found = new Map();
    const walk = (dir) => {
        let entries;
        try {
            entries = readdirSync(dir, { withFileTypes: true });
        } catch {
            return;
        }
        for (const entry of entries) {
            const path = join(dir, entry.name);
            if (entry.isDirectory()) {
                walk(path);
                continue;
            }
            if (!entry.isFile() || !/\.blp$/i.test(entry.name)) continue;
            const lower = path.toLowerCase().replace(/\//g, "\\");
            if (!lower.includes("\\interface\\icons\\")) continue;
            found.set(entry.name.replace(/\.blp$/i, "").toLowerCase(), path);
        }
    };
    walk(join(clientPath, "Data"));
    return found;
}

let listCache = null;

/**
 * Все иконки клиента: и из MPQ, и из папок-архивов с ассетами модулей.
 * Список кэшируется на диск (cache/client-icons.json) — чтение listfile всех
 * архивов занимает секунды, а меняются они только при обновлении клиента.
 *
 * @param {string} [clientPath] папка клиента; пусто — detectClientPath()
 * @returns {Array<{name: string, path: string, file: string}>} file — путь на диске для иконок из папок
 */
export function clientIconList(clientPath) {
    const client = clientPath || detectClientPath();
    if (!client || !existsSync(join(client, "Data"))) return [];
    if (listCache && listCache.client === client) return listCache.icons;

    const archives = listClientArchives(client);
    const signature = archivesSignature(archives);
    const folders = folderIcons(client);

    if (existsSync(LIST_CACHE)) {
        try {
            const stored = JSON.parse(readFileSync(LIST_CACHE, "utf8"));
            if (stored.client === client && stored.signature === signature && Array.isArray(stored.icons)) {
                // Иконки из папок дёшево перечитать каждый раз: их единицы, а меняются они после каждой сборки модулей.
                const icons = merge(stored.icons, folders);
                listCache = { client, icons };
                return icons;
            }
        } catch {
            /* повреждённый кэш — перечитаем архивы */
        }
    }

    const fromArchives = [];
    if (toolsAvailable().extractor) {
        const seen = new Set();
        try {
            for (const archive of archives) {
                const lines = readArchiveListfile(archive);
                if (!lines) continue;
                for (const line of lines) {
                    const path = line.trim().replace(/\//g, "\\");
                    const match = ICON_FILE.exec(path);
                    if (!match) continue;
                    const key = match[1].toLowerCase();
                    if (seen.has(key) || !safePath(path)) continue;
                    seen.add(key);
                    fromArchives.push({ name: match[1], path: path.replace(/\.blp$/i, "") });
                }
            }
        } finally {
            rmSync(LIST_ROOT, { recursive: true, force: true });
        }
    }

    if (fromArchives.length > 0) {
        try {
            mkdirSync(join(STUDIO_ROOT, "cache"), { recursive: true });
            writeFileSync(LIST_CACHE, JSON.stringify({ client, signature, icons: fromArchives }), "utf8");
        } catch {
            /* кэш необязателен */
        }
    }

    const icons = merge(fromArchives, folders);
    listCache = { client, icons };
    return icons;
}

/** Иконки архивов + иконки из папок модулей (папки главнее: это свежесобранные ассеты). */
function merge(fromArchives, folders) {
    const byKey = new Map();
    for (const icon of fromArchives) byKey.set(icon.name.toLowerCase(), { ...icon, file: "" });
    for (const [key, file] of folders) {
        const existing = byKey.get(key);
        if (existing) existing.file = file;
        else byKey.set(key, { name: key, path: `Interface\\Icons\\${key}`, file });
    }
    return [...byKey.values()].sort((left, right) => left.name.toLowerCase().localeCompare(right.name.toLowerCase()));
}

// ── Каталог для выбора ──────────────────────────────────────────────────────

/** Папки, где может лежать картинка иконки: настройка, своя icons/, старый набор WebClient. */
export function iconFolders() {
    const config = loadConfig();
    const candidates = [config.iconsPath, ICONS_ROOT, join(STUDIO_ROOT, "..", "WebClient", "public", "icons")];
    return candidates.filter((folder) => folder && existsSync(folder));
}

let pngCache = { at: 0, folders: "", names: new Set(), ids: new Set() };

/** Что уже распаковано: имена (<имя>.png) и номера (<id>.png — старая раскладка). */
export function iconPngs() {
    const folders = iconFolders();
    const key = folders.join("|");
    const now = Date.now();
    if (pngCache.folders === key && now - pngCache.at < 15000) return pngCache;
    const names = new Set();
    const ids = new Set();
    for (const folder of folders) {
        let entries = [];
        try {
            entries = readdirSync(folder);
        } catch {
            continue;
        }
        for (const entry of entries) {
            const match = /^(.+)\.png$/i.exec(entry);
            if (!match) continue;
            if (/^\d+$/.test(match[1])) ids.add(Number(match[1]));
            else names.add(match[1].toLowerCase());
        }
    }
    pngCache = { at: now, folders: key, names, ids };
    return pngCache;
}

/** Файл картинки для иконки по имени или номеру; пусто, если картинки нет. */
export function iconFileFor(key) {
    const wanted = String(key ?? "").toLowerCase();
    if (!wanted || !/^[a-z0-9_.\- ]+$/i.test(wanted)) return "";
    const folders = iconFolders();
    for (const folder of folders) {
        const file = join(folder, `${wanted}.png`);
        if (hasContent(file)) return file;
    }
    // Картинки с таким именем нет — возможно, набор старый, где имя файла это номер иконки.
    const entry = catalogByName().get(wanted);
    if (entry?.id) {
        for (const folder of folders) {
            const file = join(folder, `${entry.id}.png`);
            if (hasContent(file)) return file;
        }
    }
    return "";
}

let catalogCache = null;
let byNameCache = null;

/**
 * Каталог иконок для выбора: всё, что есть в клиенте, плюс пути из SpellIcon.dbc
 * (там встречаются иконки модулей, которых в архивах клиента ещё нет), плюс
 * уже распакованные PNG.
 * @returns {Array<{id: number, name: string, path: string, png: boolean}>}
 */
export function iconCatalog() {
    if (catalogCache) return catalogCache;
    const pngs = iconPngs();
    const byKey = new Map();

    const add = (name, path, id = 0) => {
        const key = name.toLowerCase();
        const existing = byKey.get(key);
        if (existing) {
            if (!existing.id && id) existing.id = id;
            return existing;
        }
        const entry = { id, name, path, png: false };
        byKey.set(key, entry);
        return entry;
    };

    for (const icon of clientIconList()) add(icon.name, icon.path);

    // SpellIcon.dbc: номера иконок и пути, которых в клиенте может не быть.
    try {
        for (const [id, path] of spellIconIndex()) {
            const short = path.slice(path.lastIndexOf("\\") + 1);
            if (short) add(short, path, id);
        }
    } catch {
        // Датасета нет (свежая инсталяция) — каталог остаётся клиентским, это рабочий режим.
    }

    for (const name of pngs.names) if (!byKey.has(name)) add(name, `Interface\\Icons\\${name}`);

    const list = [...byKey.values()];
    for (const entry of list) entry.png = pngs.names.has(entry.name.toLowerCase()) || (entry.id > 0 && pngs.ids.has(entry.id));
    list.sort((left, right) => left.name.toLowerCase().localeCompare(right.name.toLowerCase()));
    catalogCache = list;
    return list;
}

/** Поиск иконки: по имени, полному пути и номеру; с ранжированием и постранично. */
export function searchIcons(query, { limit = 120, offset = 0 } = {}) {
    return rankedSearch(iconCatalog(), query, {
        fields: [(icon) => icon.name, (icon) => icon.path, (icon) => (icon.id ? String(icon.id) : "")],
        limit,
        offset,
    });
}

/** Иконка каталога по имени — в том числе чтобы узнать её SpellIconID. */
export function catalogByName() {
    if (!byNameCache) byNameCache = new Map(iconCatalog().map((icon) => [icon.name.toLowerCase(), icon]));
    return byNameCache;
}

/** Сброс кэшей каталога (смена датасета, конец распаковки). */
export function resetIcons() {
    catalogCache = null;
    byNameCache = null;
    listCache = null;
    pngCache = { at: 0, folders: "", names: new Set(), ids: new Set() };
}

// ── Распаковка ──────────────────────────────────────────────────────────────

export function iconsStatus() {
    // Пока распаковка идёт, каталог не пересобираем: он всё равно меняется на ходу,
    // а перечисление архивов в этот момент только мешало бы конвертеру.
    const catalog = state.running ? [] : iconCatalog();
    return {
        ...state,
        log: [...state.log],
        tools: toolsAvailable(),
        client: state.clientPath || detectClientPath(),
        target: ICONS_ROOT,
        counts: {
            client: listCache?.icons.length ?? 0,
            catalog: catalog.length,
            png: catalog.filter((icon) => icon.png).length,
            missing: catalog.filter((icon) => !icon.png).length,
        },
    };
}

/** Проверки перед распаковкой; возвращает папку клиента. Бросает понятную ошибку. */
function preflight(clientPath) {
    if (state.running) throw new Error("Распаковка уже идёт.");
    const tools = toolsAvailable();
    if (!tools.extractor) throw new Error("Не найден tools/mpqextractor.exe рядом со студией.");
    if (!tools.converter) throw new Error("В инсталяции tswow нет bin/BLPConverter/blpconverter.exe.");
    const client = clientPath || detectClientPath();
    if (!client || !existsSync(join(client, "Data"))) throw new Error("Укажите папку клиента игры (в ней должна быть папка Data).");
    return client;
}

/**
 * Распаковка иконок клиента в PNG. Уже распакованные пропускаются, поэтому
 * запуск можно повторять — докачает недостающее.
 *
 * @param {string} [clientPath] папка клиента; пусто — из настроек/node.conf
 * @param {(line: string) => void} [onLog] куда дублировать сообщения (консоль CLI)
 */
export async function unpackIcons(clientPath, onLog) {
    const client = preflight(clientPath);

    state.running = true;
    state.finished = false;
    state.error = "";
    state.log = [];
    state.done = 0;
    state.total = 0;
    state.clientPath = client;
    const say = (line) => {
        log(line);
        onLog?.(line);
    };

    mkdirSync(ICONS_ROOT, { recursive: true });
    rmSync(TEMP_ROOT, { recursive: true, force: true });
    mkdirSync(TEMP_ROOT, { recursive: true });

    try {
        say("Читаем списки файлов из архивов клиента…");
        resetIcons();
        const all = clientIconList(client);
        if (all.length === 0) throw new Error("В архивах клиента не нашлось ни одной иконки — проверьте путь к клиенту.");

        const pending = all.filter((icon) => !hasContent(join(ICONS_ROOT, `${icon.name.toLowerCase()}.png`)));
        state.total = pending.length;
        say(`Иконок в клиенте: ${all.length}; уже распаковано: ${all.length - pending.length}; к распаковке: ${pending.length}.`);

        if (pending.length > 0) {
            const fromArchives = pending.filter((icon) => !icon.file);
            const fromFolders = pending.filter((icon) => icon.file);

            if (fromArchives.length > 0) {
                const list = join(TEMP_ROOT, "list.txt");
                writeFileSync(list, fromArchives.map((icon) => `${icon.name}.blp\t${icon.path}.blp`).join("\n"), "utf8");
                say(`Распаковываем ${fromArchives.length} BLP из архивов…`);
                const extracted = await run(join(STUDIO_ROOT, "tools", "mpqextractor.exe"), [client, TEMP_ROOT, list]);
                const message = extracted.out.trim();
                if (message) say(message.split("\n").slice(-1)[0]);
                if (extracted.code !== 0 && readdirSync(TEMP_ROOT).filter((name) => /\.blp$/i.test(name)).length === 0) {
                    throw new Error("Не удалось прочитать архивы клиента.");
                }
            }

            for (const icon of fromFolders) {
                // Иконка из папки с ассетами модуля — просто кладём рядом, дальше общий конвейер.
                try {
                    copyFileSync(icon.file, join(TEMP_ROOT, `${icon.name}.blp`));
                } catch {
                    /* файл мог исчезнуть между перечислением и копированием */
                }
            }
            if (fromFolders.length > 0) say(`Взяли из папок с ассетами модулей: ${fromFolders.length}.`);

            const names = readdirSync(TEMP_ROOT);
            // Пустые BLP в архивах встречаются — конвертер на них падает вместе с соседями по пачке.
            const blps = names.filter((name) => /\.blp$/i.test(name) && hasContent(join(TEMP_ROOT, name)));
            const empty = names.filter((name) => /\.blp$/i.test(name)).length - blps.length;
            if (empty) say(`Пустых BLP: ${empty} — пропускаем.`);

            say(`Конвертируем ${blps.length} BLP в PNG…`);
            const converter = join(installPaths().root, "bin", "BLPConverter", "blpconverter.exe");
            const pngOf = (name) => join(TEMP_ROOT, name.replace(/\.blp$/i, ".png"));
            for (let offset = 0; offset < blps.length; offset += 100) {
                const batch = blps.slice(offset, offset + 100);
                const result = await run(converter, batch, { cwd: TEMP_ROOT });
                if (result.code !== 0) {
                    // Конвертер многопоточный: один битый файл роняет всю пачку — добиваем по одному.
                    for (const name of batch) {
                        if (!hasContent(pngOf(name))) await run(converter, [name], { cwd: TEMP_ROOT });
                    }
                }
                state.done = Math.min(blps.length, offset + 100);
                if (state.done % 1000 === 0 || state.done === blps.length) say(`…${state.done} из ${blps.length}`);
            }

            let moved = 0;
            for (const icon of pending) {
                const source = pngOf(`${icon.name}.blp`);
                if (!hasContent(source)) continue;
                renameSync(source, join(ICONS_ROOT, `${icon.name.toLowerCase()}.png`));
                moved++;
            }
            state.done = pending.length;
            const failed = pending.length - moved;
            if (failed > 0) say(`Не сконвертировалось: ${failed} (битые BLP — пропущены).`);
            say(`Готово: ${moved} PNG сохранено в ${ICONS_ROOT}.`);
        }

        resetIcons();
        const catalog = iconCatalog();
        say(`В каталоге иконок: ${catalog.length}, с картинкой: ${catalog.filter((icon) => icon.png).length}.`);
        saveConfig({ clientPath: client });
        state.finished = true;
        return iconsStatus();
    } catch (error) {
        state.error = error.message;
        say(`Ошибка: ${error.message}`);
        throw error;
    } finally {
        rmSync(TEMP_ROOT, { recursive: true, force: true });
        state.running = false;
    }
}

/** Запуск распаковки из интерфейса: не ждём окончания, прогресс — через iconsStatus(). */
export function extractIcons(clientPath) {
    // Проверки — до старта, чтобы понятная ошибка ушла ответом на запрос, а не в лог.
    preflight(clientPath);
    const promise = unpackIcons(clientPath);
    // Ошибку уже записали в state.error — здесь только глушим необработанный reject.
    promise.catch(() => {});
    return iconsStatus();
}
