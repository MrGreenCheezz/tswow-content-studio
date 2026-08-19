// Исходники интерфейса Blizzard 3.3.5 (FrameXML и Blizzard_*-аддоны) для дизайнера аддонов.
//
// Читаем их из <датасет>/luaxml_source/Interface — туда tswow распаковывает FrameXML
// клиента при сборке датасета. Если датасет ещё не собран, достаём то же самое из архивов
// клиента сами (Interface\FrameXML\*.xml|lua|toc и Interface\AddOns\Blizzard_*\…, тем же
// mpqextractor'ом, что и текстуры) и кладём в cache/framexml/Interface/….
//
// По исходникам строим каталог cache/framexml/catalog.json:
// шаблоны (virtual="true"), штатные окна (именованные фреймы верхнего уровня файла),
// шрифты (<Font>) и события (RegisterEvent("…") / event == "…"). Каталог нужен, чтобы
// в дизайнере подставлять inherits="UIPanelButtonTemplate", рисовать предпросмотр по
// текстурам шаблона и подсказывать имена событий и родительских фреймов.
//
// XML разбирается собственным минимальным парсером: файлы Blizzard well-formed,
// но тела <Scripts> — Lua, поэтому их содержимое пропускается целиком.

import { existsSync, linkSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { currentDataset, saveConfig, STUDIO_ROOT } from "./config.mjs";
import { detectClientPath } from "./icons.mjs";
import { extractorPath, hasContent, listClientArchives, run, safePath } from "./textures.mjs";

/** Куда ложатся исходники, распакованные самой студией (запасной источник). */
const CACHE_ROOT = join(STUDIO_ROOT, "cache", "framexml");
const CATALOG_FILE = join(CACHE_ROOT, "catalog.json");

/**
 * Откуда читать исходники интерфейса клиента.
 *
 * tswow распаковывает FrameXML сам: при сборке датасета он лежит в
 * `<датасет>/luaxml_source/Interface`. Файлы там те же байт в байт, но их больше —
 * своя распаковка идёт по listfile архивов, а он у клиента неполон, и до кэша не
 * доезжают, например, окно настроек, боевой журнал и интерфейс транспорта. Поэтому
 * датасет — первый источник, а распаковка из архивов остаётся запасной: она нужна
 * инсталяции, где датасет ещё ни разу не собирали.
 *
 * Соседнюю папку `luaxml` (с патчами) намеренно не берём: поверх оригинала там лежат
 * собранные аддоны модулей — свои же экраны из студии, — а редактор штатных окон
 * должен показывать чистый клиент. Читаем мы отсюда только на чтение: ничего в
 * датасет не пишется, собранные аддоны трогать нечем.
 */
export function frameXmlRoot() {
    const dataset = currentDataset();
    const fromDataset = dataset ? join(dataset.path, "luaxml_source") : "";
    if (fromDataset && existsSync(join(fromDataset, "Interface"))) return fromDataset;
    return CACHE_ROOT;
}

/** Временная папка: подставной «клиент» с хардлинком на один архив и вывод экстрактора. */
const TEMP_ROOT = join(STUDIO_ROOT, "cache", "framexml.tmp");

/** Какие файлы забираем из архивов (регистр не важен, путь с обратными слэшами). UI.xsd — схема XML, тоже полезна дизайнеру. */
const WANTED = /^interface\\(framexml|addons\\blizzard_[^\\]+)\\.+\.(xml|lua|toc|xsd)$/i;

const state = { running: false, finished: false, error: "", total: 0, done: 0, log: [], clientPath: "" };
let cachedCatalog = null;

function log(line) {
    state.log.push(line);
    if (state.log.length > 200) state.log.shift();
}

function emptyCatalog() {
    return { built: "", files: 0, errors: 0, templates: [], frames: [], fonts: [], events: [] };
}

// ---------------------------------------------------------------------------
// Архивы клиента: приоритет и распаковка по одному
// ---------------------------------------------------------------------------

/**
 * Порядок загрузки архивов клиентом 3.3.5 (больше — перекрывает): базовые → локальные
 * базовые → patch, patch-2…9, patch-A…Z → patch-XX, patch-XX-2…9, patch-XX-A…Z.
 * mpqextractor сортирует патчи по имени и ставит patch-XX.MPQ выше patch-XX-3.MPQ,
 * поэтому версию файла выбираем сами по спискам архивов и распаковываем каждый архив отдельно.
 */
function archivePriority(archive) {
    const name = basename(archive).toLowerCase();
    const patch = /^patch(?:-([a-z]{4}))?(?:-([0-9a-z]))?\.mpq$/.exec(name);
    if (patch) {
        const base = patch[1] ? 600 : 500;
        const suffix = patch[2] ?? "";
        if (!suffix) return base + 1;
        return /[0-9]/.test(suffix) ? base + Number(suffix) : base + 10 + (suffix.charCodeAt(0) - 96);
    }
    const bases = ["common", "common-2", "expansion", "lichking"];
    const localeBases = ["base", "locale", "speech", "expansion-locale", "lichking-locale", "expansion-speech", "lichking-speech"];
    const plain = name.replace(/\.mpq$/, "");
    if (bases.includes(plain)) return 300 + bases.indexOf(plain);
    const locale = /^(.+)-[a-z]{4}$/.exec(plain);
    if (locale && localeBases.includes(locale[1])) return 400 + localeBases.indexOf(locale[1]);
    return 100;
}

/**
 * Запуск mpqextractor на одном архиве: он умеет только «<клиент>/Data/**\/*.mpq», поэтому
 * подсовываем ему временную папку с хардлинком на архив (файлы на одном томе — копировать
 * гигабайты не нужно). Внутренний путь "(listfile)" даёт встроенный список файлов архива.
 * @param {{out: string, path: string}[]} entries плоское имя файла в outDir + внутренний путь
 * @returns {Promise<{ok: boolean, out: string}>}
 */
async function extractFromArchive(archive, entries, outDir) {
    mkdirSync(outDir, { recursive: true });
    // Хардлинк работает только внутри одного тома, а студия может лежать на
    // другом диске, чем клиент. Тогда делаем времянку рядом с самим архивом:
    // там том заведомо совпадает.
    const places = [join(TEMP_ROOT, "mpq"), join(dirname(archive), ".studio-framexml")];
    let lastError = "";
    for (const fake of places) {
        try {
            rmSync(fake, { recursive: true, force: true });
            mkdirSync(join(fake, "Data"), { recursive: true });
            linkSync(archive, join(fake, "Data", "x.MPQ"));
        } catch (error) {
            lastError = `хардлинк не создаётся (${error.code ?? "ошибка"})`;
            rmSync(fake, { recursive: true, force: true });
            continue;
        }
        const list = join(fake, "list.txt");
        writeFileSync(list, entries.map((entry) => `${entry.out}\t${entry.path}`).join("\n"), "utf8");
        const result = await run(extractorPath(), [fake, outDir, list]);
        rmSync(fake, { recursive: true, force: true });
        return { ok: result.code === 0, out: result.out.trim() };
    }
    return { ok: false, out: lastError || "архив не читается" };
}

/** Встроенный список файлов архива (строки) или null, если архив не читается. */
async function readListfile(archive) {
    const outDir = join(TEMP_ROOT, "list");
    rmSync(outDir, { recursive: true, force: true });
    const result = await extractFromArchive(archive, [{ out: "listfile.txt", path: "(listfile)" }], outDir);
    const file = join(outDir, "listfile.txt");
    if (!result.ok || !existsSync(file)) return null;
    // Список — однобайтовый текст с CRLF; путей вне latin1 в клиенте не бывает.
    return readFileSync(file, "latin1").split(/\r?\n/);
}

/**
 * Все нужные файлы во всех архивах: для каждого пути (без учёта регистра) — архив с
 * наибольшим приоритетом, где он лежит, и написание пути из этого архива.
 * @returns {Promise<{path: string, archive: string}[]>}
 */
async function enumerateFrameXmlFiles(client) {
    const archives = listClientArchives(client).sort((a, b) => archivePriority(b) - archivePriority(a) || a.localeCompare(b));
    const claimed = new Map();
    let listed = 0;
    for (const archive of archives) {
        const lines = await readListfile(archive);
        if (!lines) continue;
        listed++;
        for (const line of lines) {
            const path = line.trim().replace(/\//g, "\\");
            if (!WANTED.test(path)) continue;
            const key = path.toLowerCase();
            if (!claimed.has(key)) claimed.set(key, { path, archive });
        }
    }
    if (listed === 0) throw new Error("Не удалось прочитать список файлов ни из одного архива клиента (нужен tools/mpqextractor.exe и клиент на том же томе, что студия).");
    return [...claimed.values()].sort((a, b) => a.path.toLowerCase().localeCompare(b.path.toLowerCase()));
}

// ---------------------------------------------------------------------------
// Минимальный XML-парсер: элементы, атрибуты, дети; текст, комментарии, CDATA и тела
// обработчиков <Scripts> пропускаются.
// ---------------------------------------------------------------------------

const NAME_RE = /[A-Za-z_:][\w:.-]*/y;
const ATTR_RE = /\s*([A-Za-z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;
const ENTITIES = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

function decodeEntities(value) {
    if (!value.includes("&")) return value;
    return value.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (whole, code) => {
        if (code[0] === "#") {
            const number = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
            return Number.isFinite(number) ? String.fromCodePoint(number) : whole;
        }
        return ENTITIES[code.toLowerCase()] ?? whole;
    });
}

/** Индекс сразу за токеном (или конец текста, если токена нет). */
function skipPast(text, token, from) {
    const at = text.indexOf(token, from);
    return at < 0 ? text.length : at + token.length;
}

/**
 * Разбор XML в дерево {name, attrs, children}. Возвращает синтетический корень "#document".
 * Парсер снисходительный: незакрытые/лишние теги не роняют разбор, «<» вне тега — текст.
 * Тела обработчиков (детей <Scripts>) — Lua с неэкранированными «<» — пропускаются до закрывающего тега.
 */
export function parseXml(text) {
    const root = { name: "#document", attrs: {}, children: [] };
    const stack = [root];
    const length = text.length;
    let i = 0;
    while (i < length) {
        const lt = text.indexOf("<", i);
        if (lt < 0) break;
        if (text.startsWith("<!--", lt)) {
            i = skipPast(text, "-->", lt + 4);
            continue;
        }
        if (text.startsWith("<![CDATA[", lt)) {
            i = skipPast(text, "]]>", lt + 9);
            continue;
        }
        if (text.startsWith("<?", lt)) {
            i = skipPast(text, "?>", lt + 2);
            continue;
        }
        if (text.startsWith("<!", lt)) {
            i = skipPast(text, ">", lt + 2);
            continue;
        }
        if (text.startsWith("</", lt)) {
            NAME_RE.lastIndex = lt + 2;
            const match = NAME_RE.exec(text);
            const name = match ? match[0] : "";
            i = skipPast(text, ">", lt + 2);
            for (let depth = stack.length - 1; depth > 0; depth--) {
                if (stack[depth].name === name) {
                    stack.length = depth;
                    break;
                }
            }
            continue;
        }
        NAME_RE.lastIndex = lt + 1;
        const nameMatch = NAME_RE.exec(text);
        if (!nameMatch) {
            // «<» посреди текста (например, «a < b» в скрипте) — не тег.
            i = lt + 1;
            continue;
        }
        const node = { name: nameMatch[0], attrs: {}, children: [] };
        let j = NAME_RE.lastIndex;
        for (;;) {
            ATTR_RE.lastIndex = j;
            const attr = ATTR_RE.exec(text);
            if (!attr) break;
            node.attrs[attr[1]] = decodeEntities(attr[2] ?? attr[3] ?? "");
            j = ATTR_RE.lastIndex;
        }
        const gt = text.indexOf(">", j);
        if (gt < 0) break;
        const selfClosing = text[gt - 1] === "/";
        i = gt + 1;
        const parent = stack[stack.length - 1];
        parent.children.push(node);
        if (selfClosing) continue;
        if (parent.name === "Scripts") {
            // Тело обработчика — Lua-код: до </OnLoad> и т.п. ничего не разбираем.
            i = skipPast(text, ">", skipPast(text, `</${node.name}`, i));
            continue;
        }
        stack.push(node);
    }
    return root;
}

// ---------------------------------------------------------------------------
// Описание виджетов из XML-дерева
// ---------------------------------------------------------------------------

export function child(node, name) {
    return node ? node.children.find((item) => item.name === name) : undefined;
}

export function childrenOf(node, name) {
    return node ? node.children.filter((item) => item.name === name) : [];
}

export function num(value, fallback = 0) {
    if (value === undefined || value === "") return fallback;
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
}

export function bool(value) {
    return /^(true|1)$/i.test(value ?? "");
}

/** <Size x y/> или <Size><AbsDimension x y/></Size> → {x, y}; RelDimension и отсутствие → null. */
export function parseDimension(node) {
    if (!node) return null;
    const source = child(node, "AbsDimension") ?? node;
    if (source.attrs.x === undefined && source.attrs.y === undefined) return null;
    return { x: num(source.attrs.x), y: num(source.attrs.y) };
}

/** <Anchors><Anchor point relativeTo relativePoint><Offset><AbsDimension x y/></Offset></Anchor>… */
export function parseAnchors(node) {
    return childrenOf(node, "Anchor").map((anchor) => {
        const offset = child(anchor, "Offset");
        const dimension = offset ? (child(offset, "AbsDimension") ?? offset) : null;
        const point = anchor.attrs.point ?? "";
        return {
            point,
            relativePoint: anchor.attrs.relativePoint ?? point,
            relativeTo: anchor.attrs.relativeTo ?? "",
            x: num(dimension?.attrs.x ?? anchor.attrs.x),
            y: num(dimension?.attrs.y ?? anchor.attrs.y),
        };
    });
}

/** <TexCoords left right top bottom/> → [l, r, t, b] */
export function parseTexCoords(node) {
    const coords = child(node, "TexCoords");
    if (!coords) return null;
    return [num(coords.attrs.left), num(coords.attrs.right, 1), num(coords.attrs.top), num(coords.attrs.bottom, 1)];
}

/** <Color r g b a/> → [r, g, b, a] (a по умолчанию 1) */
export function parseColor(node) {
    if (!node) return null;
    return [num(node.attrs.r), num(node.attrs.g), num(node.attrs.b), num(node.attrs.a, 1)];
}

/** <X><AbsValue val/></X> → число (или fallback) */
export function parseValue(node, fallback = 0) {
    const abs = child(node, "AbsValue");
    return abs ? num(abs.attrs.val, fallback) : num(node?.attrs.val, fallback);
}

/** <Backdrop bgFile edgeFile tile><BackgroundInsets><AbsInset …/></BackgroundInsets><TileSize>…<EdgeSize>…</Backdrop> */
export function parseBackdrop(node) {
    if (!node) return null;
    const insets = child(child(node, "BackgroundInsets"), "AbsInset");
    return {
        bgFile: node.attrs.bgFile ?? "",
        edgeFile: node.attrs.edgeFile ?? "",
        tile: bool(node.attrs.tile),
        tileSize: parseValue(child(node, "TileSize")),
        edgeSize: parseValue(child(node, "EdgeSize")),
        insets: {
            left: num(insets?.attrs.left),
            right: num(insets?.attrs.right),
            top: num(insets?.attrs.top),
            bottom: num(insets?.attrs.bottom),
        },
        color: parseColor(child(node, "Color")),
        borderColor: parseColor(child(node, "BorderColor")),
    };
}

/** <Texture> (и NormalTexture/PushedTexture/ThumbTexture/BarTexture — та же форма). */
function parseTexture(node, layer = "") {
    return {
        name: node.attrs.name ?? "",
        layer,
        inherits: node.attrs.inherits ?? "",
        file: node.attrs.file ?? "",
        size: parseDimension(child(node, "Size")),
        setAllPoints: bool(node.attrs.setAllPoints),
        texCoords: parseTexCoords(node),
        anchors: parseAnchors(child(node, "Anchors")),
        color: parseColor(child(node, "Color")),
        alphaMode: node.attrs.alphaMode ?? "",
        hidden: bool(node.attrs.hidden),
    };
}

/** <FontString> (и <ButtonText> — та же форма). */
function parseFontString(node, layer = "") {
    return {
        name: node.attrs.name ?? "",
        layer,
        inherits: node.attrs.inherits ?? "",
        text: node.attrs.text ?? "",
        justifyH: node.attrs.justifyH ?? "",
        justifyV: node.attrs.justifyV ?? "",
        size: parseDimension(child(node, "Size")),
        anchors: parseAnchors(child(node, "Anchors")),
        setAllPoints: bool(node.attrs.setAllPoints),
        color: parseColor(child(node, "Color")),
        hidden: bool(node.attrs.hidden),
    };
}

/** Вложенный фрейм из <Frames> — только заголовок, без содержимого. */
function parseChildFrame(node) {
    return {
        name: node.attrs.name ?? "",
        type: node.name,
        inherits: node.attrs.inherits ?? "",
        size: parseDimension(child(node, "Size")),
        anchors: parseAnchors(child(node, "Anchors")),
        setAllPoints: bool(node.attrs.setAllPoints),
        hidden: bool(node.attrs.hidden),
    };
}

/** <Font name font virtual><FontHeight><AbsValue val/></FontHeight><Color/><Shadow><Color/><Offset/></Shadow></Font> */
function describeFont(node, file) {
    const shadow = child(node, "Shadow");
    const offset = child(shadow, "Offset");
    const dimension = offset ? (child(offset, "AbsDimension") ?? offset) : null;
    return {
        name: node.attrs.name ?? "",
        inherits: node.attrs.inherits ?? "",
        file,
        font: node.attrs.font ?? "",
        height: parseValue(child(node, "FontHeight"), 0),
        outline: node.attrs.outline ?? "",
        monochrome: bool(node.attrs.monochrome),
        justifyH: node.attrs.justifyH ?? "",
        justifyV: node.attrs.justifyV ?? "",
        color: parseColor(child(node, "Color")),
        shadow: shadow ? { color: parseColor(child(shadow, "Color")), x: num(dimension?.attrs.x), y: num(dimension?.attrs.y) } : null,
    };
}

const BUTTON_TYPES = new Set(["Button", "CheckButton"]);

/** Полное описание виджета верхнего уровня (шаблон или штатное окно). */
function describeWidget(node, file) {
    const type = node.name;
    const textures = [];
    const fontStrings = [];
    for (const layer of childrenOf(child(node, "Layers"), "Layer")) {
        const level = layer.attrs.level ?? "ARTWORK";
        for (const item of layer.children) {
            if (item.name === "Texture") textures.push(parseTexture(item, level));
            else if (item.name === "FontString") fontStrings.push(parseFontString(item, level));
        }
    }
    // Шаблон самой текстуры/надписи (<Texture name="X" virtual="true">): её свойства — в собственном списке.
    if (type === "Texture") textures.push(parseTexture(node));
    if (type === "FontString") fontStrings.push(parseFontString(node));

    const scripts = [];
    for (const handler of child(node, "Scripts")?.children ?? []) {
        if (!scripts.includes(handler.name)) scripts.push(handler.name);
    }

    const widget = {
        name: node.attrs.name ?? "",
        type,
        inherits: node.attrs.inherits ?? "",
        parent: node.attrs.parent ?? "",
        file,
        size: parseDimension(child(node, "Size")),
        anchors: parseAnchors(child(node, "Anchors")),
        setAllPoints: bool(node.attrs.setAllPoints),
        hidden: bool(node.attrs.hidden),
        movable: bool(node.attrs.movable),
        enableMouse: bool(node.attrs.enableMouse),
        frameStrata: node.attrs.frameStrata ?? "",
        toplevel: bool(node.attrs.toplevel),
        clampedToScreen: bool(node.attrs.clampedToScreen),
        resizable: bool(node.attrs.resizable),
        backdrop: parseBackdrop(child(node, "Backdrop")),
        textures,
        fontStrings,
        buttonTextures: null,
        buttonText: null,
        buttonFonts: null,
        frames: (child(node, "Frames")?.children ?? []).map(parseChildFrame),
        scripts,
    };
    if (BUTTON_TYPES.has(type)) {
        const texture = (name) => (child(node, name) ? parseTexture(child(node, name)) : null);
        widget.buttonTextures = {
            normal: texture("NormalTexture"),
            pushed: texture("PushedTexture"),
            highlight: texture("HighlightTexture"),
            disabled: texture("DisabledTexture"),
        };
        if (type === "CheckButton") {
            widget.buttonTextures.checked = texture("CheckedTexture");
            widget.buttonTextures.disabledChecked = texture("DisabledCheckedTexture");
        }
        widget.buttonText = child(node, "ButtonText") ? parseFontString(child(node, "ButtonText")) : null;
        widget.buttonFonts = {
            normal: child(node, "NormalFont")?.attrs.style ?? "",
            highlight: child(node, "HighlightFont")?.attrs.style ?? "",
            disabled: child(node, "DisabledFont")?.attrs.style ?? "",
        };
    }
    // Особые части других виджетов — тоже нужны для предпросмотра.
    if (type === "Slider") widget.thumbTexture = child(node, "ThumbTexture") ? parseTexture(child(node, "ThumbTexture")) : null;
    if (type === "StatusBar") {
        widget.barTexture = child(node, "BarTexture") ? parseTexture(child(node, "BarTexture")) : null;
        widget.barColor = parseColor(child(node, "BarColor"));
    }
    if (type === "EditBox" || type === "ScrollingMessageFrame" || type === "MessageFrame" || type === "SimpleHTML") {
        widget.fontString = child(node, "FontString") ? parseFontString(child(node, "FontString")) : null;
    }
    return widget;
}

// ---------------------------------------------------------------------------
// События из Lua/XML
// ---------------------------------------------------------------------------

/** RegisterEvent("X"), event == "X", "X" == event — имена вида PLAYER_ENTERING_WORLD. */
const EVENT_RE = /RegisterEvent\s*\(\s*(["'])([A-Z][A-Z0-9_]{4,})\1|\bevent\s*==\s*(["'])([A-Z][A-Z0-9_]{4,})\3|(["'])([A-Z][A-Z0-9_]{4,})\5\s*==\s*event\b/g;

function collectEvents(text, file, events) {
    EVENT_RE.lastIndex = 0;
    let match;
    while ((match = EVENT_RE.exec(text))) {
        const name = match[2] ?? match[4] ?? match[6];
        let entry = events.get(name);
        if (!entry) {
            entry = { name, uses: 0, files: [] };
            events.set(name, entry);
        }
        entry.uses++;
        if (entry.files.length < 5 && !entry.files.includes(file)) entry.files.push(file);
    }
}

// ---------------------------------------------------------------------------
// Каталог
// ---------------------------------------------------------------------------

/** Текст файла: UTF-8 (с BOM или без), а если он не декодируется — latin1. */
export function readText(file) {
    const buffer = readFileSync(file);
    let text = buffer.toString("utf8");
    if (text.includes("\uFFFD")) text = buffer.toString("latin1");
    return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** Все распакованные файлы: {abs, rel} (rel — с обратными слэшами, как путь в клиенте). Пустые удаляем. */
function listExtractedFiles() {
    const files = [];
    const walk = (dir, relative) => {
        let entries;
        try {
            entries = readdirSync(dir, { withFileTypes: true });
        } catch {
            return;
        }
        for (const entry of entries) {
            const abs = join(dir, entry.name);
            const rel = relative ? `${relative}\\${entry.name}` : entry.name;
            if (entry.isDirectory()) walk(abs, rel);
            else if (entry.isFile() && /\.(xml|lua|toc|xsd)$/i.test(entry.name)) {
                // Пустой файл — след оборвавшейся распаковки: убираем, чтобы следующая попытка достала его снова.
                if (!hasContent(abs)) rmSync(abs, { force: true });
                else files.push({ abs, rel });
            }
        }
    };
    walk(join(frameXmlRoot(), "Interface"), "Interface");
    return files;
}

const byName = (a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.file.localeCompare(b.file);

/**
 * Обработчики, вызываемые после перестроения каталога (сбрасывают зависимые кэши —
 * например, деревья фреймов в framexml-tree.mjs). Регистрация: catalogHooks.push(fn).
 */
export const catalogHooks = [];

/**
 * Разобрать все распакованные .xml/.lua, собрать каталог, записать catalog.json и закэшировать.
 * Шаблоны — элементы верхнего уровня <Ui> с virtual="true"; штатные окна — именованные
 * невиртуальные без "$parent" в имени; события — из всех .lua и .xml.
 */
export function buildCatalog() {
    const files = listExtractedFiles();
    const templates = [];
    const frames = [];
    const fonts = [];
    const events = new Map();
    let errors = 0;
    for (const file of files) {
        const isXml = /\.xml$/i.test(file.rel);
        if (!isXml && !/\.lua$/i.test(file.rel)) continue;
        let text;
        try {
            text = readText(file.abs);
        } catch {
            errors++;
            continue;
        }
        collectEvents(text, file.rel, events);
        if (!isXml) continue;
        try {
            const document = parseXml(text);
            for (const ui of document.children) {
                if (ui.name !== "Ui") continue;
                for (const node of ui.children) {
                    if (node.name === "Script" || node.name === "Include") continue;
                    if (node.name === "Font") {
                        if (node.attrs.name) fonts.push(describeFont(node, file.rel));
                        continue;
                    }
                    if (node.name === "FontFamily") continue;
                    const name = node.attrs.name ?? "";
                    if (bool(node.attrs.virtual)) {
                        if (name) templates.push(describeWidget(node, file.rel));
                        continue;
                    }
                    if (!name || /\$parent/i.test(name)) continue;
                    frames.push(describeWidget(node, file.rel));
                }
            }
        } catch {
            errors++;
        }
    }
    templates.sort(byName);
    frames.sort(byName);
    fonts.sort(byName);
    const catalog = {
        built: new Date().toISOString(),
        files: files.length,
        errors,
        templates,
        frames,
        fonts,
        events: [...events.values()].sort((a, b) => a.name.localeCompare(b.name)),
    };
    mkdirSync(CACHE_ROOT, { recursive: true });
    writeFileSync(CATALOG_FILE, JSON.stringify({ ...catalog, source: frameXmlRoot() }), "utf8");
    cachedCatalog = catalog;
    for (const hook of catalogHooks) {
        try {
            hook(catalog);
        } catch {
            /* сброс чужого кэша не должен ронять построение каталога */
        }
    }
    return catalog;
}

/**
 * Сброс разобранного каталога и всего, что от него зависит.
 *
 * Нужен при смене датасета: исходники интерфейса теперь берутся из самого датасета,
 * и у другого датасета это другой набор файлов.
 */
export function resetFrameXml() {
    cachedCatalog = null;
    for (const hook of catalogHooks) {
        try {
            hook(emptyCatalog());
        } catch {
            /* сброс чужого кэша не должен ронять смену датасета */
        }
    }
}

/** Каталог из памяти или catalog.json; пустой, если исходники ещё не распакованы. */
export function frameXmlCatalog() {
    if (cachedCatalog) return cachedCatalog;
    if (existsSync(CATALOG_FILE)) {
        try {
            const parsed = JSON.parse(readFileSync(CATALOG_FILE, "utf8"));
            // Каталог собран из конкретной папки: сменился датасет — сменился и набор
            // файлов, поэтому старый каталог годится только для того же источника.
            // Каталог без пометки остался от прежних версий студии, когда источник был
            // один: его тоже пересобираем, иначе полный набор окон не появится.
            const sameSource = parsed.source === frameXmlRoot();
            if (sameSource && Array.isArray(parsed.templates) && Array.isArray(parsed.frames) && Array.isArray(parsed.events)) {
                cachedCatalog = { ...emptyCatalog(), ...parsed };
                return cachedCatalog;
            }
        } catch {
            /* повреждённый каталог — перестроим ниже */
        }
    }
    // Каталога нет, а файлы есть (прошлая распаковка оборвалась) — соберём заново.
    if (!state.running && existsSync(join(frameXmlRoot(), "Interface"))) return buildCatalog();
    return emptyCatalog();
}

/**
 * Поиск шаблонов по подстроке имени (без регистра; несколько слов — все должны встретиться)
 * и типу (тег: Frame, Button, …). types — сколько шаблонов каждого типа подходит под запрос.
 * @returns {{items: object[], total: number, types: {type: string, count: number}[]}}
 */
export function searchTemplates(query = "", type = "", limit = 100) {
    const terms = String(query || "").toLowerCase().split(/\s+/).filter(Boolean);
    const wanted = String(type || "").toLowerCase();
    const max = Math.max(0, Number(limit) || 0);
    const counts = new Map();
    const items = [];
    let total = 0;
    for (const template of frameXmlCatalog().templates) {
        const name = template.name.toLowerCase();
        if (!terms.every((term) => name.includes(term))) continue;
        counts.set(template.type, (counts.get(template.type) ?? 0) + 1);
        if (wanted && template.type.toLowerCase() !== wanted) continue;
        total++;
        if (items.length < max) items.push(template);
    }
    const types = [...counts].map(([name, count]) => ({ type: name, count })).sort((a, b) => a.type.localeCompare(b.type));
    return { items, total, types };
}

/** Штатные окна верхнего уровня: без parent или с parent="UIParent" (имена с "$parent" в каталог не попадают). */
/**
 * Какие аддоны Blizzard_* клиент грузит по требованию (а не при входе в мир).
 *
 * Это важно для правок штатных окон: код аддона применяет их на PLAYER_ENTERING_WORLD,
 * а окна из подгружаемого аддона в этот момент ещё не существуют — правка тихо
 * не применяется. Флаг берём из самого .toc: строка «## LoadOnDemand: 1».
 */
let addonFlagsCache = null;

export function addonLoadOnDemand() {
    if (addonFlagsCache) return addonFlagsCache;
    const flags = new Map();
    const root = join(frameXmlRoot(), "Interface", "AddOns");
    try {
        for (const entry of readdirSync(root, { withFileTypes: true })) {
            if (!entry.isDirectory()) continue;
            for (const file of readdirSync(join(root, entry.name))) {
                if (!/\.toc$/i.test(file)) continue;
                let text = "";
                try {
                    text = readFileSync(join(root, entry.name, file), "utf8");
                } catch {
                    continue;
                }
                const found = /^##\s*LoadOnDemand\s*:\s*(\d+)/im.exec(text);
                // Сравниваем со строкой, а не через Boolean: «0» — тоже непустая строка.
                if (found) flags.set(entry.name.toLowerCase(), found[1] !== "0");
            }
        }
    } catch {
        /* нет распакованных аддонов — считаем, что подгружаемых окон нет */
    }
    addonFlagsCache = flags;
    return flags;
}

/** Аддон, которому принадлежит файл каталога (Interface\AddOns\<имя>\…), иначе пусто. */
function addonOfFile(file) {
    const found = /^interface[\\/]addons[\\/]([^\\/]+)/i.exec(String(file ?? ""));
    return found ? found[1] : "";
}

/**
 * Верхнеуровневые окна клиента — те, что висят прямо на экране.
 * К каждому добавлены аддон-владелец и признак подгружаемости: по ним редактор
 * решает, можно ли применять правку сразу или ждать загрузки аддона.
 */
export function standardFrames() {
    const flags = addonLoadOnDemand();
    // Одно имя встречается в каталоге дважды, когда в архивах лежит файл старого патча
    // рядом с актуальным (FocusFrame.xml из 2.x и FocusFrame внутри TargetFrame.xml).
    // Записи уже отсортированы так, что загружаемый клиентом файл идёт первым.
    const seen = new Set();
    const list = [];
    for (const frame of frameXmlCatalog().frames) {
        if (frame.parent && frame.parent.toLowerCase() !== "uiparent") continue;
        const key = frame.name.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        const addon = addonOfFile(frame.file);
        list.push({ ...frame, addon, onDemand: addon ? flags.get(addon.toLowerCase()) === true : false });
    }
    return list;
}

/** Все имена событий с числом использований и файлами. */
export function eventList() {
    return frameXmlCatalog().events;
}

/** Шаблон по имени (без учёта регистра); если такого шаблона нет — штатное окно с таким именем. */
export function templateByName(name) {
    const key = String(name || "").toLowerCase();
    if (!key) return null;
    const catalog = frameXmlCatalog();
    return catalog.templates.find((item) => item.name.toLowerCase() === key) ?? catalog.frames.find((item) => item.name.toLowerCase() === key) ?? null;
}

// ---------------------------------------------------------------------------
// Распаковка
// ---------------------------------------------------------------------------

export function frameXmlStatus() {
    const catalog = cachedCatalog ?? (state.running ? emptyCatalog() : frameXmlCatalog());
    return {
        running: state.running,
        finished: state.finished,
        error: state.error,
        total: state.total,
        done: state.done,
        log: [...state.log],
        ready: !state.running && catalog.files > 0,
        counts: {
            templates: catalog.templates.length,
            frames: catalog.frames.length,
            fonts: catalog.fonts.length,
            events: catalog.events.length,
            files: catalog.files,
        },
        built: catalog.built,
        tools: { extractor: existsSync(extractorPath()) },
        clientPath: state.clientPath || detectClientPath(),
        target: frameXmlRoot(),
        fromDataset: frameXmlRoot() !== CACHE_ROOT,
    };
}

/** Запуск распаковки и построения каталога в фоне; прогресс — через frameXmlStatus(). */
export async function extractFrameXml(clientPath) {
    if (state.running) throw new Error("Распаковка уже идёт.");
    if (!existsSync(extractorPath())) throw new Error("Не найден tools/mpqextractor.exe рядом со студией.");
    const client = clientPath || detectClientPath();
    if (!client || !existsSync(join(client, "Data"))) throw new Error("Укажите папку клиента игры (в ней должна быть папка Data).");

    state.running = true;
    state.finished = false;
    state.error = "";
    state.log = [];
    state.done = 0;
    state.total = 0;
    state.clientPath = client;

    mkdirSync(CACHE_ROOT, { recursive: true });
    rmSync(TEMP_ROOT, { recursive: true, force: true });
    mkdirSync(TEMP_ROOT, { recursive: true });

    (async () => {
        try {
            log("Читаем списки файлов из архивов клиента…");
            const all = await enumerateFrameXmlFiles(client);
            const wanted = all.filter((entry) => safePath(entry.path));
            const pending = wanted
                .map((entry) => ({ ...entry, out: entry.path.replace(/\\/g, "__"), target: join(CACHE_ROOT, ...entry.path.split("\\")) }))
                .filter((entry) => !hasContent(entry.target));
            state.total = pending.length;
            log(`Файлов FrameXML и Blizzard_*-аддонов в архивах: ${all.length}, к распаковке: ${pending.length} (уже есть: ${wanted.length - pending.length}).`);

            if (pending.length > 0) {
                // Каждый файл берём из архива с наибольшим приоритетом — по одному экстрактору на архив.
                const byArchive = new Map();
                for (const entry of pending) {
                    if (!byArchive.has(entry.archive)) byArchive.set(entry.archive, []);
                    byArchive.get(entry.archive).push(entry);
                }
                const outDir = join(TEMP_ROOT, "out");
                let placed = 0;
                let deleted = 0;
                for (const [archive, entries] of byArchive) {
                    log(`Распаковываем ${entries.length} из ${basename(archive)}…`);
                    const result = await extractFromArchive(archive, entries, outDir);
                    if (!result.ok) log(`  ${basename(archive)}: ${result.out || "экстрактор завершился с ошибкой"}`);
                    for (const entry of entries) {
                        const source = join(outDir, entry.out);
                        if (!hasContent(source)) {
                            // Пустой файл в патче — метка «удалено» (OptionsFrame.xml, ThreatMeter.lua…): в кэш не кладём.
                            if (existsSync(source)) deleted++;
                            continue;
                        }
                        mkdirSync(dirname(entry.target), { recursive: true });
                        renameSync(source, entry.target);
                        placed++;
                    }
                    state.done += entries.length;
                }
                if (placed === 0 && deleted < pending.length) throw new Error("Не удалось распаковать ни одного файла из архивов клиента.");
                log(`Разложено: ${placed} файлов в ${CACHE_ROOT}${deleted ? `; пустых (удалены патчами, в кэш не идут): ${deleted}` : ""}.`);
            }

            log("Строим каталог шаблонов, окон и событий…");
            const catalog = buildCatalog();
            log(`Готово: файлов ${catalog.files}, шаблонов ${catalog.templates.length}, окон ${catalog.frames.length}, шрифтов ${catalog.fonts.length}, событий ${catalog.events.length}${catalog.errors ? `, файлов с ошибками разбора: ${catalog.errors}` : ""}.`);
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

    return frameXmlStatus();
}
