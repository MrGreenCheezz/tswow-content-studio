// Текстуры интерфейса и шрифты клиента для предпросмотра в дизайнере аддонов.
//
// Инструменты те же, что у иконок (icons.mjs): mpqextractor из tools/ студии и
// blpconverter из комплекта tswow. Разница в том, что список файлов заранее не
// известен — сначала читаем встроенный (listfile) каждого архива клиента, потом
// распаковываем всё из Interface\ (кроме иконок, карт мира и заставок) и Fonts\.
// PNG раскладываются по папкам cache/ui/Interface/…, шрифты — в cache/ui/Fonts/,
// а индекс cache/ui/index.json (пути + размеры) нужен для поиска в дизайнере.

import { spawn, spawnSync } from "node:child_process";
import {
    closeSync,
    existsSync,
    linkSync,
    mkdirSync,
    openSync,
    readdirSync,
    readFileSync,
    readSync,
    renameSync,
    rmSync,
    statSync,
    writeFileSync,
} from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { installPaths, saveConfig, STUDIO_ROOT } from "./config.mjs";
import { detectClientPath } from "./icons.mjs";
import { BACKDROP_PRESETS, FONT_FILES, POPULAR_TEXTURES } from "../shared/ui-model.mjs";

/** Куда складываются PNG/TTF: cache/ui/Interface/…, cache/ui/Fonts/…  */
export const UI_TEXTURES_ROOT = join(STUDIO_ROOT, "cache", "ui");
const INDEX_FILE = join(UI_TEXTURES_ROOT, "index.json");
/** Временные папки: рабочая для распаковки и отдельная для чтения listfile. */
const TEMP_ROOT = join(STUDIO_ROOT, "cache", "ui.tmp");
export const LIST_ROOT = join(STUDIO_ROOT, "cache", "mpqlist");

/** Папки Interface\, которые не распаковываем: иконки берёт icons.mjs, тайлы карт мира (WorldMap\<континент>\…), заставки — не про UI аддонов. */
const SKIPPED_FOLDERS = /^interface\\(icons\\|worldmap\\[^\\]+\\|glues\\|cinematics\\)/i;

const state = { running: false, finished: false, error: "", total: 0, done: 0, log: [], clientPath: "" };
let cachedIndex = null;

function log(line) {
    state.log.push(line);
    if (state.log.length > 200) state.log.shift();
}

/** Запуск внешней программы; ответ — {code, out} (stdout+stderr), без исключений. Общий с framexml.mjs. */
export function run(command, args, options = {}) {
    return new Promise((resolve) => {
        const child = spawn(command, args, { windowsHide: true, ...options });
        let out = "";
        child.stdout?.on("data", (chunk) => (out += chunk.toString()));
        child.stderr?.on("data", (chunk) => (out += chunk.toString()));
        child.on("error", (error) => resolve({ code: -1, out: `${out}${error.message}` }));
        child.on("close", (code) => resolve({ code: code ?? -1, out }));
    });
}

/** tools/mpqextractor.exe студии: `mpqextractor <клиент> <папка-вывода> <список>`, строки списка «плоскоеИмя\tвнутреннийПуть». */
export function extractorPath() {
    return join(STUDIO_ROOT, "tools", "mpqextractor.exe");
}

function converterPath() {
    return join(installPaths().root, "bin", "BLPConverter", "blpconverter.exe");
}

function toolsAvailable() {
    return { extractor: existsSync(extractorPath()), converter: existsSync(converterPath()) };
}

/**
 * Все архивы клиента: <client>/Data/**\/*.MPQ. Папки с именем *.MPQ (так tswow
 * подкладывает ассеты модулей, например patch-ruRU-A.MPQ/) и симлинки на папки
 * пропускаем — это не архивы.
 */
export function listClientArchives(clientPath) {
    const found = [];
    const walk = (dir) => {
        let entries;
        try {
            entries = readdirSync(dir, { withFileTypes: true });
        } catch {
            return;
        }
        for (const entry of entries) {
            const path = join(dir, entry.name);
            const isArchiveName = /\.mpq$/i.test(entry.name);
            if (entry.isSymbolicLink()) {
                // Симлинк на файл — сойдёт за архив, на папку — пропускаем.
                let target;
                try {
                    target = statSync(path);
                } catch {
                    continue;
                }
                if (target.isFile() && isArchiveName) found.push(path);
                continue;
            }
            if (entry.isDirectory()) {
                if (!isArchiveName) walk(path);
                continue;
            }
            if (entry.isFile() && isArchiveName) found.push(path);
        }
    };
    walk(join(clientPath, "Data"));
    return found;
}

/**
 * Читает встроенный список файлов одного архива. mpqextractor умеет только
 * «<клиент>/Data/**\/*.mpq», поэтому подсовываем ему временную папку с одним
 * хардлинком на архив (файлы на одном томе — копировать гигабайты не нужно).
 * @returns {string[]|null} строки списка или null, если архив прочитать не удалось
 */
export function readArchiveListfile(archive) {
    // Хардлинк живёт только внутри одного тома. Студия может лежать на другом
    // диске, чем клиент, поэтому пробуем сначала рядом со студией, а потом —
    // рядом с самим архивом: там том заведомо тот же.
    const roots = [LIST_ROOT, join(dirname(archive), ".studio-listfiles")];
    for (const root of roots) {
        const lines = listfileVia(root, archive);
        if (lines) return lines;
    }
    return null;
}

/** Одна попытка прочитать список: своя временная папка, хардлинк, распаковка. */
function listfileVia(root, archive) {
    const dataDir = join(root, "Data");
    const outDir = join(root, "out");
    try {
        rmSync(root, { recursive: true, force: true });
        mkdirSync(dataDir, { recursive: true });
        mkdirSync(outDir, { recursive: true });
        linkSync(archive, join(dataDir, "x.MPQ"));
    } catch {
        // Другой том или папка только на чтение — попробуем следующее место.
        rmSync(root, { recursive: true, force: true });
        return null;
    }
    const list = join(root, "list.txt");
    writeFileSync(list, "listfile.txt\t(listfile)\n", "utf8");
    const result = spawnSync(extractorPath(), [root, outDir, list], { windowsHide: true, encoding: "utf8" });
    const file = join(outDir, "listfile.txt");
    if (result.status !== 0 || !existsSync(file)) {
        rmSync(root, { recursive: true, force: true });
        return null;
    }
    // Список — однобайтовый текст с CRLF; путей вне latin1 в клиенте не бывает.
    const lines = readFileSync(file, "latin1").split(/\r?\n/);
    rmSync(root, { recursive: true, force: true });
    return lines;
}

/** Текстура интерфейса или шрифт? Путь уже с обратными слэшами. */
function isUiFile(path) {
    return /^interface\\.+\.blp$/i.test(path) || /^fonts\\[^\\]+\.ttf$/i.test(path);
}

/** Пути из курируемых списков дизайнера — их добавляем всегда, даже если в listfile их нет. */
function curatedUiFiles() {
    const paths = [];
    for (const item of POPULAR_TEXTURES) paths.push(`${item.path}.blp`);
    for (const preset of Object.values(BACKDROP_PRESETS)) {
        if (preset.bgFile) paths.push(`${preset.bgFile}.blp`);
        if (preset.edgeFile) paths.push(`${preset.edgeFile}.blp`);
    }
    for (const files of Object.values(FONT_FILES)) paths.push(...files);
    return paths;
}

/**
 * Все Interface\…\*.blp и Fonts\*.ttf в архивах клиента (регистр — как в архиве,
 * без дублей с точностью до регистра, отсортировано). Если ни один архив не
 * дал списка — остаётся курируемый список из shared/ui-model.mjs; он в любом
 * случае добавляется к результату.
 * @param {string} [clientPath] папка клиента; пусто — detectClientPath()
 */
export function enumerateUiFiles(clientPath) {
    const client = clientPath || detectClientPath();
    const seen = new Map();
    const add = (raw) => {
        const path = String(raw).trim().replace(/\//g, "\\");
        if (!path) return;
        const key = path.toLowerCase();
        if (!seen.has(key)) seen.set(key, path);
    };

    let listed = 0;
    if (client && toolsAvailable().extractor) {
        try {
            for (const archive of listClientArchives(client)) {
                const lines = readArchiveListfile(archive);
                if (!lines) continue;
                listed++;
                for (const line of lines) {
                    const path = line.trim().replace(/\//g, "\\");
                    if (isUiFile(path)) add(path);
                }
            }
        } finally {
            rmSync(LIST_ROOT, { recursive: true, force: true });
        }
    }
    if (listed === 0 && state.running) log("Списки файлов из архивов прочитать не удалось — берём встроенный список текстур.");
    for (const path of curatedUiFiles()) add(path);
    return [...seen.values()].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
}

/** Куда ложится файл после распаковки: BLP → PNG в той же структуре папок, TTF — как есть. */
function targetFor(path) {
    const segments = path.split("\\");
    const name = segments.pop();
    return join(UI_TEXTURES_ROOT, ...segments, name.replace(/\.blp$/i, ".png"));
}

/** Файл есть и не пустой (пустые остаются после упавшего конвертера — их считаем нераспакованными). */
export function hasContent(file) {
    try {
        return statSync(file).size > 0;
    } catch {
        return false;
    }
}

/** Путь годится в имя файла на диске (нет запрещённых символов и «..»)? */
export function safePath(path) {
    // eslint-disable-next-line no-control-regex
    return !/[<>:"|?*\u0000-\u001f]/.test(path) && !/(^|\\)\.\.?(\\|$)/.test(path);
}

/** Ширина/высота PNG из заголовка IHDR (байты 16..24, big-endian) — без библиотек. */
function pngSize(file) {
    const buffer = Buffer.alloc(24);
    let read = 0;
    const fd = openSync(file, "r");
    try {
        read = readSync(fd, buffer, 0, 24, 0);
    } finally {
        closeSync(fd);
    }
    if (read < 24 || buffer.readUInt32BE(0) !== 0x89504e47) return { width: 0, height: 0 };
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

/** Перечитать cache/ui с диска, записать index.json и закэшировать в памяти. */
function buildIndex() {
    const files = [];
    const fonts = [];
    const walk = (dir, relative) => {
        let entries;
        try {
            entries = readdirSync(dir, { withFileTypes: true });
        } catch {
            return;
        }
        for (const entry of entries) {
            const path = relative ? `${relative}\\${entry.name}` : entry.name;
            if (entry.isDirectory()) {
                walk(join(dir, entry.name), path);
                continue;
            }
            if (!entry.isFile()) continue;
            if (/\.png$/i.test(entry.name)) {
                let size = { width: 0, height: 0 };
                try {
                    size = pngSize(join(dir, entry.name));
                } catch {
                    /* не читается — считаем битым */
                }
                if (!size.width || !size.height) {
                    // Пустой/битый PNG (например, после упавшего конвертера): убираем, чтобы
                    // следующая распаковка попробовала снова, и в индекс не пускаем.
                    rmSync(join(dir, entry.name), { force: true });
                    continue;
                }
                files.push({ path: path.replace(/\.png$/i, ""), folder: relative, name: entry.name.replace(/\.png$/i, ""), ...size });
            } else if (/\.ttf$/i.test(entry.name)) {
                if (!hasContent(join(dir, entry.name))) {
                    rmSync(join(dir, entry.name), { force: true });
                    continue;
                }
                fonts.push(path);
            }
        }
    };
    walk(UI_TEXTURES_ROOT, "");
    const byPath = (a, b) => a.path.toLowerCase().localeCompare(b.path.toLowerCase());
    files.sort(byPath);
    fonts.sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
    const index = { files, fonts };
    mkdirSync(UI_TEXTURES_ROOT, { recursive: true });
    writeFileSync(INDEX_FILE, JSON.stringify(index), "utf8");
    cachedIndex = index;
    return index;
}

/** Индекс распакованных текстур (из памяти или index.json); пустой, если ещё не распаковано. */
export function uiTexturesIndex() {
    if (cachedIndex) return cachedIndex;
    if (existsSync(INDEX_FILE)) {
        try {
            const parsed = JSON.parse(readFileSync(INDEX_FILE, "utf8"));
            if (Array.isArray(parsed.files) && Array.isArray(parsed.fonts)) {
                cachedIndex = parsed;
                return cachedIndex;
            }
        } catch {
            /* повреждённый индекс — перестроим ниже */
        }
    }
    // Индекса нет, а файлы есть (например, прошлая распаковка оборвалась) — соберём заново.
    if (!state.running && existsSync(UI_TEXTURES_ROOT)) return buildIndex();
    return { files: [], fonts: [] };
}

/** URL текстуры для веб-интерфейса: /ui/Interface/Buttons/UI-Panel-Button-Up.png */
function urlFor(path) {
    return `/ui/${path.split("\\").map((segment) => encodeURIComponent(segment)).join("/")}.png`;
}

/**
 * Поиск по индексу: подстрока имени/пути без учёта регистра (несколько слов —
 * все должны встретиться), опционально внутри папки (с подпапками).
 * @returns {{items: object[], folders: {folder: string, count: number}[], total: number}}
 */
export function searchUiTextures(query = "", folder = "", limit = 200) {
    const index = uiTexturesIndex();
    const terms = String(query || "").toLowerCase().replace(/\//g, "\\").split(/\s+/).filter(Boolean);
    const scope = String(folder || "").toLowerCase().replace(/\//g, "\\").replace(/^\\+|\\+$/g, "");
    const max = Math.max(0, Number(limit) || 0);
    const counts = new Map();
    const items = [];
    let total = 0;
    for (const file of index.files) {
        const folderLower = file.folder.toLowerCase();
        if (scope && folderLower !== scope && !folderLower.startsWith(`${scope}\\`)) continue;
        const haystack = file.path.toLowerCase();
        if (!terms.every((term) => haystack.includes(term))) continue;
        total++;
        counts.set(file.folder, (counts.get(file.folder) ?? 0) + 1);
        if (items.length < max) items.push({ ...file, url: urlFor(file.path) });
    }
    const folders = [...counts]
        .map(([name, count]) => ({ folder: name, count }))
        .sort((a, b) => a.folder.toLowerCase().localeCompare(b.folder.toLowerCase()));
    return { items, folders, total };
}

/**
 * Абсолютный путь распакованного PNG/TTF по внутреннему пути клиента
 * (Interface\Buttons\X, с .blp или без) или хвосту URL (Interface/Buttons/X.png).
 * Возвращает "" если файла нет или путь ведёт за пределы cache/ui.
 */
export function uiFileFor(pathLike) {
    let text = String(pathLike || "");
    try {
        text = decodeURIComponent(text);
    } catch {
        /* уже раскодирован или мусор — проверим как есть */
    }
    text = text.replace(/\\/g, "/").replace(/^\/+/, "").replace(/^ui\//i, "").trim();
    if (!text) return "";
    let file = text.replace(/\.blp$/i, ".png");
    if (!/\.(png|ttf)$/i.test(file)) file += /^fonts\//i.test(file) ? ".ttf" : ".png";
    const target = resolve(UI_TEXTURES_ROOT, file);
    if (target !== UI_TEXTURES_ROOT && !target.startsWith(UI_TEXTURES_ROOT + sep)) return "";
    return existsSync(target) ? target : "";
}

export function uiTexturesStatus() {
    const index = cachedIndex ?? (state.running ? { files: [], fonts: [] } : uiTexturesIndex());
    return {
        running: state.running,
        finished: state.finished,
        error: state.error,
        total: state.total,
        done: state.done,
        log: [...state.log],
        extracted: index.files.length,
        fonts: index.fonts.length,
        tools: toolsAvailable(),
        clientPath: state.clientPath || detectClientPath(),
        target: UI_TEXTURES_ROOT,
    };
}

/** Запуск распаковки в фоне; прогресс — через uiTexturesStatus(). */
export async function extractUiTextures(clientPath) {
    if (state.running) throw new Error("Распаковка уже идёт.");
    const tools = toolsAvailable();
    if (!tools.extractor) throw new Error("Не найден tools/mpqextractor.exe рядом со студией.");
    if (!tools.converter) throw new Error("В инсталяции tswow нет bin/BLPConverter/blpconverter.exe.");
    const client = clientPath || detectClientPath();
    if (!client || !existsSync(join(client, "Data"))) throw new Error("Укажите папку клиента игры (в ней должна быть папка Data).");

    state.running = true;
    state.finished = false;
    state.error = "";
    state.log = [];
    state.done = 0;
    state.total = 0;
    state.clientPath = client;

    mkdirSync(UI_TEXTURES_ROOT, { recursive: true });
    rmSync(TEMP_ROOT, { recursive: true, force: true });
    mkdirSync(TEMP_ROOT, { recursive: true });

    (async () => {
        try {
            log("Читаем списки файлов из архивов клиента…");
            const all = enumerateUiFiles(client);
            const wanted = all.filter((path) => !SKIPPED_FOLDERS.test(path) && safePath(path));
            const pending = wanted
                .map((path) => ({ path, out: path.replace(/\\/g, "__"), target: targetFor(path) }))
                .filter((entry) => !hasContent(entry.target));
            state.total = pending.length;
            log(`Файлов интерфейса и шрифтов в архивах: ${all.length}, из них к распаковке: ${pending.length} (пропущено папок иконок/карт/заставок: ${all.length - wanted.length}, уже есть: ${wanted.length - pending.length}).`);

            if (pending.length > 0) {
                const list = join(TEMP_ROOT, "list.txt");
                writeFileSync(list, pending.map((entry) => `${entry.out}\t${entry.path}`).join("\n"), "utf8");
                log("Распаковываем из архивов…");
                const extracted = await run(extractorPath(), [client, TEMP_ROOT, list]);
                log(extracted.out.trim() || `mpqextractor завершился с кодом ${extracted.code}`);

                const names = readdirSync(TEMP_ROOT);
                // Пустые BLP (в архивах такие встречаются) конвертеру не даём — он на них падает.
                const blps = names.filter((name) => /\.blp$/i.test(name) && hasContent(join(TEMP_ROOT, name)));
                const ttfs = names.filter((name) => /\.ttf$/i.test(name));
                if (extracted.code !== 0 && blps.length === 0 && ttfs.length === 0) throw new Error("Не удалось прочитать архивы клиента.");
                const empty = names.filter((name) => /\.blp$/i.test(name)).length - blps.length;
                if (empty) log(`Пустых BLP в архивах: ${empty} — пропускаем.`);

                log(`Конвертируем ${blps.length} BLP в PNG…`);
                const converter = converterPath();
                const pngOf = (name) => join(TEMP_ROOT, name.replace(/\.blp$/i, ".png"));
                for (let offset = 0; offset < blps.length; offset += 100) {
                    // Имена относительно временной папки — командная строка короче.
                    const batch = blps.slice(offset, offset + 100);
                    const result = await run(converter, batch, { cwd: TEMP_ROOT });
                    if (result.code !== 0) {
                        // Конвертер многопоточный: один битый BLP роняет процесс вместе с
                        // соседями по пачке — недоделанные добиваем по одному.
                        for (const name of batch) {
                            if (!hasContent(pngOf(name))) await run(converter, [name], { cwd: TEMP_ROOT });
                        }
                    }
                    state.done = Math.min(blps.length, offset + 100);
                    if (state.done % 2000 === 0) log(`…${state.done} из ${blps.length}`);
                }
                const failed = blps.filter((name) => !hasContent(pngOf(name))).length;
                if (failed) log(`Не сконвертировалось: ${failed} (битые BLP — пропущены).`);

                let textures = 0;
                let fonts = 0;
                for (const entry of pending) {
                    const isFont = /\.ttf$/i.test(entry.path);
                    const source = isFont ? join(TEMP_ROOT, entry.out) : pngOf(entry.out);
                    if (!hasContent(source)) continue;
                    mkdirSync(dirname(entry.target), { recursive: true });
                    renameSync(source, entry.target);
                    if (isFont) fonts++;
                    else textures++;
                }
                state.done = pending.length;
                log(`Разложено: ${textures} PNG и ${fonts} шрифтов в ${UI_TEXTURES_ROOT}.`);
            }

            log("Строим индекс…");
            const index = buildIndex();
            log(`Готово: в индексе ${index.files.length} текстур и ${index.fonts.length} шрифтов.`);
            saveConfig({ clientPath: client });
            state.finished = true;
        } catch (error) {
            state.error = error.message;
            log(`Ошибка: ${error.message}`);
        } finally {
            rmSync(TEMP_ROOT, { recursive: true, force: true });
            state.running = false;
        }
    })();

    return uiTexturesStatus();
}
