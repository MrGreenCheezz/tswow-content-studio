// Полное визуальное дерево штатного фрейма Blizzard 3.3.5 (или шаблона) для WYSIWYG-предпросмотра
// интерфейса в браузере: наследование шаблонов применено, «$parent» в именах раскрыт, регионы
// (текстуры и надписи) собраны и упорядочены по слоям, шрифты надписей разрешены по цепочкам <Font>,
// строки text="KEY" подставлены из GlobalStrings.lua.
//
// Источник — распакованные исходники FrameXML (frameXmlRoot() в framexml.mjs: сначала
// <датасет>/luaxml_source, иначе свой кэш): каталог cache/framexml/catalog.json
// даёт имена шаблонов, штатных окон и шрифтов вместе с файлами, а сами XML-деревья разбираются
// лениво и кэшируются по файлу. Вложенные именованные фреймы (ActionButton1, PlayerFrameHealthBar…)
// в каталоге отсутствуют: они попадают в индекс по мере разрешения деревьев, а при промахе
// ищутся сырым обходом <Frames> во всех файлах каталога.
//
// Семантика наследования — как в клиенте: шаблоны из inherits применяются по порядку (сначала
// база каждого шаблона, потом он сам), производный узел перекрывает скалярные атрибуты, размер,
// якоря и Backdrop; регионы и дочерние фреймы дописываются (сначала унаследованные); текстуры
// кнопок и ButtonText перекрываются послотово; «$parent» в содержимом шаблона раскрывается именем
// ПРОИЗВОДНОГО фрейма (для анонимного — именем ближайшего именованного предка).

import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
    bool,
    catalogHooks,
    child,
    childrenOf,
    frameXmlCatalog,
    frameXmlRoot,
    num,
    parseAnchors,
    parseBackdrop,
    parseColor,
    parseDimension,
    parseTexCoords,
    parseValue,
    parseXml,
    readText,
} from "./framexml.mjs";

/** Предел вложенности фреймов и глубины цепочек наследования — защита от циклов в данных. */
const MAX_DEPTH = 12;
const LAYER_ORDER = { BACKGROUND: 0, BORDER: 1, ARTWORK: 2, OVERLAY: 3, HIGHLIGHT: 4 };
const BUTTON_TYPES = new Set(["Button", "CheckButton"]);
const FONTSTRING_HOSTS = new Set(["EditBox", "MessageFrame", "ScrollingMessageFrame", "SimpleHTML"]);
/** Элементы верхнего уровня <Ui>, которые виджетами не являются (шаблоны Texture/FontString — являются). */
const NON_WIDGET_TAGS = new Set(["Script", "Include", "Font", "FontFamily"]);
/** Родители, к которым «прикреплять» все окна каталога бессмысленно (получился бы весь интерфейс целиком). */
const NO_ATTACH_PARENTS = new Set(["uiparent", "worldframe"]);
/** text="PLAYER" — ключ GlobalStrings, а не буквальный текст. */
const STRING_KEY_RE = /^[A-Z][A-Z0-9_]+$/;

// ---------------------------------------------------------------------------
// Кэши: живут, пока не сменился каталог (frameXmlCatalog().built)
// ---------------------------------------------------------------------------

const cache = {
    built: null,
    docs: new Map(), // файл (нижний регистр) → корень XML-дерева
    trees: new Map(), // имя (нижний регистр) → разрешённый узел (корни и все найденные вложенные)
    templateNodes: new Map(), // имя шаблона → {name, node, file} | null
    fonts: new Map(), // имя <Font> → разрешённый шрифт
    strings: null, // Map GlobalStrings
    index: null, // индексы каталога: frames, templates, fonts, attached
    loaded: null, // файлы, которые клиент действительно грузит (по .toc и <Include>)
    nested: null, // сырой индекс вложенных <Frames> по всем файлам каталога
    nestedTemplates: null, // virtual="true" не на верхнем уровне
    allResolved: false, // все окна каталога уже разрешены (последний резерв поиска по имени)
    resolving: new Set(), // имена окон, разрешаемых прямо сейчас (защита от циклов parent=)
};

/** Сбросить все кэши деревьев (после перестроения каталога или по запросу). */
export function resetFrameTrees() {
    cache.built = null;
    cache.docs = new Map();
    cache.trees = new Map();
    cache.templateNodes = new Map();
    cache.fonts = new Map();
    cache.strings = null;
    cache.index = null;
    cache.loaded = null;
    cache.nested = null;
    cache.nestedTemplates = null;
    cache.allResolved = false;
    cache.resolving = new Set();
}

catalogHooks.push(() => resetFrameTrees());

/** Каталог; если он перестроен с момента заполнения кэшей — кэши сбрасываются. */
function freshCatalog() {
    const catalog = frameXmlCatalog();
    if (cache.built !== catalog.built) {
        resetFrameTrees();
        cache.built = catalog.built;
    }
    return catalog;
}

/** Клиентский путь (обратные слэши) относительно папки dir с раскрытием «..» и «.». */
function resolveClientPath(dir, relative) {
    const parts = [];
    for (const part of `${dir}\\${String(relative).replace(/\//g, "\\")}`.split("\\")) {
        if (!part || part === ".") continue;
        if (part === "..") parts.pop();
        else parts.push(part);
    }
    return parts.join("\\");
}

/**
 * Файлы, которые клиент действительно грузит: перечисленные в Interface\FrameXML\FrameXML.toc и в
 * Interface\AddOns\Blizzard_*\*.toc, плюс всё, что они подключают через <Include file>/<Script file>.
 * В архивах клиента лежат и осиротевшие файлы старых патчей (FocusFrame.xml из 2.x рядом с
 * актуальным FocusFrame внутри TargetFrame.xml) — при совпадении имён предпочитаем загружаемый файл.
 * Возвращает Set путей в нижнем регистре; пустой, если .toc не найдены.
 */
function loadedFiles() {
    if (cache.loaded) return cache.loaded;
    const loaded = new Set();
    const queue = [];
    const enqueueToc = (dir, tocName) => {
        const abs = join(frameXmlRoot(), ...dir.split("\\"), tocName);
        if (!existsSync(abs)) return;
        try {
            for (const line of readText(abs).split(/\r?\n/)) {
                const item = line.trim();
                if (!item || item.startsWith("#")) continue;
                queue.push(resolveClientPath(dir, item));
            }
        } catch {
            /* нечитаемый .toc — пропускаем */
        }
    };
    enqueueToc("Interface\\FrameXML", "FrameXML.toc");
    try {
        const addons = join(frameXmlRoot(), "Interface", "AddOns");
        for (const entry of existsSync(addons) ? readdirSync(addons, { withFileTypes: true }) : []) {
            if (!entry.isDirectory()) continue;
            for (const file of readdirSync(join(addons, entry.name))) {
                if (/\.toc$/i.test(file)) enqueueToc(`Interface\\AddOns\\${entry.name}`, file);
            }
        }
    } catch {
        /* нет папки аддонов — только FrameXML.toc */
    }
    while (queue.length) {
        const file = queue.pop();
        const key = file.toLowerCase();
        if (loaded.has(key)) continue;
        loaded.add(key);
        if (!/\.xml$/i.test(file)) continue;
        const dir = file.slice(0, file.lastIndexOf("\\"));
        for (const node of topLevelNodes(document(file))) {
            if ((node.name === "Include" || node.name === "Script") && node.attrs.file) queue.push(resolveClientPath(dir, node.attrs.file));
        }
    }
    cache.loaded = loaded;
    return loaded;
}

/** Записи каталога так, чтобы определения из загружаемых клиентом файлов шли первыми (устойчивая сортировка). */
function preferLoaded(items) {
    const loaded = loadedFiles();
    if (loaded.size === 0) return items;
    const rank = (item) => (loaded.has(String(item.file ?? "").toLowerCase()) ? 0 : 1);
    return items.map((item, index) => ({ item, index, rank: rank(item) })).sort((a, b) => a.rank - b.rank || a.index - b.index).map((entry) => entry.item);
}

/** Индексы каталога по именам в нижнем регистре (первое вхождение выигрывает; загружаемые файлы — в приоритете). */
function catalogIndex() {
    if (cache.index) return cache.index;
    const catalog = freshCatalog();
    const frames = new Map();
    const templates = new Map();
    const fonts = new Map();
    const attached = new Map();
    for (const frame of preferLoaded(catalog.frames)) {
        const key = frame.name.toLowerCase();
        if (!frames.has(key)) frames.set(key, frame);
    }
    for (const frame of frames.values()) {
        const parent = (frame.parent ?? "").toLowerCase();
        if (parent && !NO_ATTACH_PARENTS.has(parent)) {
            if (!attached.has(parent)) attached.set(parent, []);
            attached.get(parent).push(frame);
        }
    }
    for (const template of preferLoaded(catalog.templates)) {
        const key = template.name.toLowerCase();
        if (!templates.has(key)) templates.set(key, template);
    }
    for (const font of preferLoaded(catalog.fonts)) {
        const key = font.name.toLowerCase();
        if (!fonts.has(key)) fonts.set(key, font);
    }
    // Прикреплённые окна — в порядке файла и «естественном» порядке имён (ActionButton2 раньше ActionButton10).
    const natural = (a, b) => a.file.localeCompare(b.file) || a.name.localeCompare(b.name, undefined, { numeric: true });
    for (const list of attached.values()) list.sort(natural);
    cache.index = { frames, templates, fonts, attached };
    return cache.index;
}

// ---------------------------------------------------------------------------
// XML-документы и поиск узлов
// ---------------------------------------------------------------------------

/** Разобранный документ по клиентскому пути (Interface\FrameXML\X.xml); пустой корень, если файла нет. */
function document(file) {
    const key = String(file || "").toLowerCase();
    if (cache.docs.has(key)) return cache.docs.get(key);
    let root = { name: "#document", attrs: {}, children: [] };
    try {
        const abs = join(frameXmlRoot(), ...String(file).split("\\"));
        if (existsSync(abs)) root = parseXml(readText(abs));
    } catch {
        /* нечитаемый файл — считаем пустым */
    }
    cache.docs.set(key, root);
    return root;
}

/** Элементы верхнего уровня всех <Ui> документа. */
function topLevelNodes(root) {
    const nodes = [];
    for (const ui of root.children) {
        if (ui.name === "Ui") nodes.push(...ui.children);
    }
    return nodes;
}

/** Узел верхнего уровня файла по имени; virtual — искать шаблон (true) или окно (false). */
function topLevelNode(file, name, virtual) {
    const key = name.toLowerCase();
    const candidates = topLevelNodes(document(file)).filter((node) => !NON_WIDGET_TAGS.has(node.name) && (node.attrs.name ?? "").toLowerCase() === key);
    return candidates.find((node) => bool(node.attrs.virtual) === virtual) ?? candidates[0] ?? null;
}

/** Дочерние фреймы узла: <Frames> и <ScrollChild> (виртуальные определения не создаются — пропускаем). */
function frameChildren(node) {
    const list = [];
    for (const frame of child(node, "Frames")?.children ?? []) {
        if (!bool(frame.attrs.virtual)) list.push({ node: frame, scrollChild: false });
    }
    for (const frame of child(node, "ScrollChild")?.children ?? []) {
        if (!bool(frame.attrs.virtual)) list.push({ node: frame, scrollChild: true });
    }
    return list;
}

/** «$parent»/«$Parent» → имя родителя (регистр не важен). */
function expandName(raw, parentName) {
    const value = String(raw ?? "");
    if (!value || !/\$parent/i.test(value)) return value;
    return value.replace(/\$parent/gi, parentName ?? "");
}

/**
 * Сырой обход всех файлов каталога: индекс вложенных именованных фреймов (имя раскрыто по
 * контейнеру) и виртуальных определений не на верхнем уровне. Строится один раз при первом промахе.
 */
function nestedIndex() {
    if (cache.nested) return cache.nested;
    const catalog = freshCatalog();
    const nested = new Map();
    const templates = new Map();
    const files = new Set();
    for (const item of preferLoaded([...catalog.frames, ...catalog.templates, ...catalog.fonts])) files.add(item.file);
    const walk = (node, file, parentName, directParentAnonymous, depth) => {
        if (depth > MAX_DEPTH) return;
        for (const { node: frame } of frameChildren(node)) {
            const explicit = frame.attrs.parent ?? "";
            const owner = explicit || parentName;
            const name = expandName(frame.attrs.name ?? "", owner);
            const key = name.toLowerCase();
            if (name && !nested.has(key)) nested.set(key, { node: frame, file, parentName: owner, directParentAnonymous: !explicit && directParentAnonymous });
            walk(frame, file, name || owner, !name, depth + 1);
        }
        for (const frame of child(node, "Frames")?.children ?? []) {
            const key = (frame.attrs.name ?? "").toLowerCase();
            if (bool(frame.attrs.virtual) && key && !templates.has(key)) templates.set(key, { name: frame.attrs.name, node: frame, file });
        }
    };
    for (const file of files) {
        for (const top of topLevelNodes(document(file))) {
            if (NON_WIDGET_TAGS.has(top.name)) continue;
            const key = (top.attrs.name ?? "").toLowerCase();
            if (bool(top.attrs.virtual) && key && !templates.has(key)) templates.set(key, { name: top.attrs.name, node: top, file });
            const name = expandName(top.attrs.name ?? "", top.attrs.parent ?? "UIParent");
            walk(top, file, name, !name, 0);
        }
    }
    cache.nested = nested;
    cache.nestedTemplates = templates;
    return nested;
}

/** Узел шаблона по имени: каталог (шаблоны, в т.ч. Texture/FontString), затем вложенные virtual-определения. */
function templateNode(name) {
    const key = String(name || "").toLowerCase();
    if (!key) return null;
    if (cache.templateNodes.has(key)) return cache.templateNodes.get(key);
    let found = null;
    const entry = catalogIndex().templates.get(key);
    if (entry) {
        const node = topLevelNode(entry.file, entry.name, true);
        if (node) found = { name: entry.name, node, file: entry.file };
    }
    if (!found) {
        nestedIndex();
        const nestedEntry = cache.nestedTemplates.get(key);
        if (nestedEntry) found = nestedEntry;
    }
    cache.templateNodes.set(key, found);
    return found;
}

/**
 * Полная цепочка наследования в порядке применения (база первой): для каждого имени из inherits
 * сначала его собственная цепочка, потом он сам. Повторы и циклы отбрасываются.
 */
function templateChain(inherits, out = [], seen = new Set(), visiting = new Set(), depth = 0) {
    if (!inherits || depth > MAX_DEPTH) return out;
    for (const raw of String(inherits).split(",")) {
        const name = raw.trim();
        const key = name.toLowerCase();
        if (!key || seen.has(key) || visiting.has(key)) continue;
        const found = templateNode(name);
        if (!found) continue;
        visiting.add(key);
        templateChain(found.node.attrs.inherits ?? "", out, seen, visiting, depth + 1);
        visiting.delete(key);
        if (!seen.has(key)) {
            seen.add(key);
            out.push(found);
        }
    }
    return out;
}

// ---------------------------------------------------------------------------
// GlobalStrings.lua
// ---------------------------------------------------------------------------

const LUA_ESCAPES = { n: "\n", t: "\t", r: "\r", a: "\x07", b: "\b", f: "\f", v: "\v", "\\": "\\", '"': '"', "'": "'", "\n": "\n" };

function unescapeLua(value) {
    if (!value.includes("\\")) return value;
    return value.replace(/\\(\d{1,3}|.)/gs, (whole, code) => {
        if (/^\d+$/.test(code)) return String.fromCharCode(Number(code));
        return LUA_ESCAPES[code] ?? code;
    });
}

const STRING_LINE_RE = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')\s*;?\s*$/;

/** Строки интерфейса из GlobalStrings.lua (KEY = "…";) — пустая карта, если файла нет. */
export function globalStrings() {
    freshCatalog();
    if (cache.strings) return cache.strings;
    const strings = new Map();
    const file = join(frameXmlRoot(), "Interface", "FrameXML", "GlobalStrings.lua");
    if (existsSync(file)) {
        try {
            for (const line of readText(file).split(/\r?\n/)) {
                const match = STRING_LINE_RE.exec(line);
                if (match) strings.set(match[1], unescapeLua(match[2] ?? match[3] ?? ""));
            }
        } catch {
            /* нечитаемый файл — без строк */
        }
    }
    cache.strings = strings;
    return strings;
}

// ---------------------------------------------------------------------------
// Шрифты
// ---------------------------------------------------------------------------

function emptyFont() {
    return { object: "", file: "", height: 0, outline: "", color: null, shadow: null, justifyH: "", justifyV: "" };
}

/** Наложить непустые поля шрифта source на target. */
function mergeFont(target, source) {
    if (!source) return target;
    if (source.object) target.object = source.object;
    if (source.file) target.file = source.file;
    if (source.height) target.height = source.height;
    if (source.outline) target.outline = source.outline;
    if (source.color) target.color = source.color;
    if (source.shadow) target.shadow = source.shadow;
    if (source.justifyH) target.justifyH = source.justifyH;
    if (source.justifyV) target.justifyV = source.justifyV;
    return target;
}

/** Разрешённый объект <Font> по имени: цепочка inherits (ближайший выигрывает); null, если такого шрифта нет. */
function fontObject(name, visiting = new Set()) {
    const key = String(name || "").toLowerCase();
    if (!key) return null;
    if (cache.fonts.has(key)) return cache.fonts.get(key);
    const entry = catalogIndex().fonts.get(key);
    if (!entry) return null;
    const font = emptyFont();
    if (entry.inherits && !visiting.has(key) && visiting.size <= MAX_DEPTH) {
        visiting.add(key);
        for (const raw of String(entry.inherits).split(",")) mergeFont(font, fontObject(raw.trim(), visiting));
        visiting.delete(key);
    }
    mergeFont(font, {
        object: entry.name,
        file: entry.font,
        height: entry.height,
        outline: entry.outline,
        color: entry.color,
        shadow: entry.shadow,
        justifyH: entry.justifyH,
        justifyV: entry.justifyV,
    });
    cache.fonts.set(key, font);
    return font;
}

/** <Shadow><Color/><Offset><AbsDimension/></Offset></Shadow> → {color, x, y} */
function parseShadow(node) {
    if (!node) return null;
    const offset = child(node, "Offset");
    const dimension = offset ? (child(offset, "AbsDimension") ?? offset) : null;
    return { color: parseColor(child(node, "Color")), x: num(dimension?.attrs.x), y: num(dimension?.attrs.y) };
}

// ---------------------------------------------------------------------------
// Регионы: текстуры и надписи
// ---------------------------------------------------------------------------

function expandAnchors(node, parentName) {
    return parseAnchors(child(node, "Anchors")).map((anchor) => ({ ...anchor, relativeTo: expandName(anchor.relativeTo, parentName) }));
}

function emptyTexture(layer) {
    return {
        kind: "texture",
        name: "",
        layer,
        file: "",
        size: null,
        anchors: [],
        setAllPoints: false,
        texCoords: null,
        color: null,
        alphaMode: "",
        hidden: false,
        alpha: 1,
        inherits: "",
        desaturated: false,
        horizTile: false,
        vertTile: false,
    };
}

/**
 * Наложить на текстуру то, что явно задано в узле (parentName — для «$parent» в имени и relativeTo).
 * У виртуального шаблона name — это имя шаблона, экземпляру оно не достаётся.
 */
function applyTextureNode(texture, node, parentName) {
    const attrs = node.attrs;
    if (attrs.name && !bool(attrs.virtual)) texture.name = expandName(attrs.name, parentName);
    if (attrs.file) texture.file = attrs.file;
    const size = parseDimension(child(node, "Size"));
    if (size) texture.size = size;
    const anchors = expandAnchors(node, parentName);
    if (anchors.length) texture.anchors = anchors;
    if (attrs.setAllPoints !== undefined) texture.setAllPoints = bool(attrs.setAllPoints);
    const texCoords = parseTexCoords(node);
    if (texCoords) texture.texCoords = texCoords;
    const color = parseColor(child(node, "Color"));
    if (color) texture.color = color;
    if (attrs.alphaMode) texture.alphaMode = attrs.alphaMode;
    if (attrs.hidden !== undefined) texture.hidden = bool(attrs.hidden);
    if (attrs.alpha !== undefined) texture.alpha = num(attrs.alpha, 1);
    if (attrs.desaturated !== undefined) texture.desaturated = bool(attrs.desaturated);
    if (attrs.horizTile !== undefined) texture.horizTile = bool(attrs.horizTile);
    if (attrs.vertTile !== undefined) texture.vertTile = bool(attrs.vertTile);
}

/** <Texture> (или NormalTexture/BarTexture/ThumbTexture…) с учётом виртуальных шаблонов текстур. */
function resolveTexture(node, parentName, layer = "") {
    const texture = emptyTexture(layer);
    for (const template of templateChain(node.attrs.inherits ?? "")) {
        if (template.node.name === "Texture") applyTextureNode(texture, template.node, parentName);
    }
    applyTextureNode(texture, node, parentName);
    texture.inherits = node.attrs.inherits ?? "";
    return texture;
}

function emptyText(layer) {
    return {
        kind: "text",
        name: "",
        layer,
        text: "",
        textKey: "",
        size: null,
        anchors: [],
        setAllPoints: false,
        hidden: false,
        alpha: 1,
        inherits: "",
        justifyH: "",
        justifyV: "",
        nonSpaceWrap: false,
        maxLines: null,
        font: emptyFont(),
    };
}

/**
 * Наложить на надпись узел <FontString>: сначала его inherits (объект <Font> или виртуальный
 * <FontString> со своей цепочкой), затем собственные атрибуты и inline-шрифт.
 */
function applyTextNode(text, node, parentName, depth = 0) {
    for (const raw of String(node.attrs.inherits ?? "").split(",")) {
        const name = raw.trim();
        if (!name) continue;
        const font = fontObject(name);
        if (font) {
            mergeFont(text.font, font);
            continue;
        }
        const template = templateNode(name);
        if (template && template.node.name === "FontString" && depth < MAX_DEPTH) applyTextNode(text, template.node, parentName, depth + 1);
    }
    const attrs = node.attrs;
    if (attrs.name && !bool(attrs.virtual)) text.name = expandName(attrs.name, parentName);
    if (attrs.text !== undefined) text.text = attrs.text;
    const size = parseDimension(child(node, "Size"));
    if (size) text.size = size;
    const anchors = expandAnchors(node, parentName);
    if (anchors.length) text.anchors = anchors;
    if (attrs.setAllPoints !== undefined) text.setAllPoints = bool(attrs.setAllPoints);
    if (attrs.hidden !== undefined) text.hidden = bool(attrs.hidden);
    if (attrs.alpha !== undefined) text.alpha = num(attrs.alpha, 1);
    if (attrs.justifyH) text.justifyH = attrs.justifyH;
    if (attrs.justifyV) text.justifyV = attrs.justifyV;
    const wrap = attrs.nonspacewrap ?? attrs.nonSpaceWrap;
    if (wrap !== undefined) text.nonSpaceWrap = bool(wrap);
    if (attrs.maxLines !== undefined) text.maxLines = num(attrs.maxLines, 0);
    // font="X" — имя объекта <Font> либо путь к файлу шрифта.
    if (attrs.font) {
        const font = fontObject(attrs.font);
        if (font) mergeFont(text.font, font);
        else text.font.file = attrs.font;
    }
    const height = child(node, "FontHeight");
    if (height) text.font.height = parseValue(height, text.font.height);
    if (attrs.outline !== undefined) text.font.outline = attrs.outline;
    const color = parseColor(child(node, "Color"));
    if (color) text.font.color = color;
    const shadow = child(node, "Shadow");
    if (shadow) text.font.shadow = parseShadow(shadow);
}

/** text="KEY" → строка из GlobalStrings (ключ сохраняется в textKey); выравнивание по умолчанию — из шрифта. */
function finishText(text) {
    const raw = text.text;
    if (raw && STRING_KEY_RE.test(raw)) {
        text.textKey = raw;
        const value = globalStrings().get(raw);
        if (value !== undefined) text.text = value;
    }
    if (!text.justifyH) text.justifyH = text.font.justifyH;
    if (!text.justifyV) text.justifyV = text.font.justifyV;
    return text;
}

/** <FontString> (или ButtonText / FontString внутри EditBox) с разрешённым шрифтом. */
function resolveText(node, parentName, layer = "") {
    const text = emptyText(layer);
    applyTextNode(text, node, parentName);
    text.inherits = node.attrs.inherits ?? "";
    return finishText(text);
}

// ---------------------------------------------------------------------------
// Фреймы
// ---------------------------------------------------------------------------

function emptyButton() {
    return { normal: null, pushed: null, highlight: null, disabled: null, checked: null, disabledChecked: null, text: null, fonts: { normal: "", highlight: "", disabled: "" } };
}

const BUTTON_SLOTS = [
    ["NormalTexture", "normal"],
    ["PushedTexture", "pushed"],
    ["HighlightTexture", "highlight"],
    ["DisabledTexture", "disabled"],
    ["CheckedTexture", "checked"],
    ["DisabledCheckedTexture", "disabledChecked"],
];
const BUTTON_FONTS = [
    ["NormalFont", "normal"],
    ["HighlightFont", "highlight"],
    ["DisabledFont", "disabled"],
];

/**
 * Наложить на дерево один XML-узел (шаблон из цепочки или сам фрейм).
 * names.parentName — родитель фрейма (для «$parent» в собственных якорях),
 * names.ownerName — имя, которым раскрывается «$parent» у регионов и слотов кнопки.
 */
function applyFrameNode(tree, node, names, extra) {
    const attrs = node.attrs;
    const size = parseDimension(child(node, "Size"));
    if (size) tree.size = size;
    const anchors = expandAnchors(node, names.parentName);
    if (anchors.length) tree.anchors = anchors;
    if (attrs.setAllPoints !== undefined) tree.setAllPoints = bool(attrs.setAllPoints);
    if (attrs.hidden !== undefined) tree.hidden = bool(attrs.hidden);
    if (attrs.alpha !== undefined) tree.alpha = num(attrs.alpha, 1);
    if (attrs.scale !== undefined) tree.scale = num(attrs.scale, 1);
    if (attrs.id !== undefined) tree.id = num(attrs.id, 0);
    if (attrs.frameStrata !== undefined) tree.frameStrata = attrs.frameStrata;
    if (attrs.frameLevel !== undefined) tree.frameLevel = num(attrs.frameLevel, 0);
    if (attrs.toplevel !== undefined) tree.toplevel = bool(attrs.toplevel);
    if (attrs.movable !== undefined) tree.movable = bool(attrs.movable);
    if (attrs.enableMouse !== undefined) tree.enableMouse = bool(attrs.enableMouse);
    if (attrs.clampedToScreen !== undefined) tree.clampedToScreen = bool(attrs.clampedToScreen);
    const backdrop = parseBackdrop(child(node, "Backdrop"));
    if (backdrop) tree.backdrop = backdrop;

    for (const layer of childrenOf(child(node, "Layers"), "Layer")) {
        const level = (layer.attrs.level ?? "ARTWORK").toUpperCase();
        for (const item of layer.children) {
            if (item.name === "Texture") tree.regions.push(resolveTexture(item, names.ownerName, level));
            else if (item.name === "FontString") tree.regions.push(resolveText(item, names.ownerName, level));
        }
    }

    if (tree.button) {
        for (const [tag, slot] of BUTTON_SLOTS) {
            const texture = child(node, tag);
            if (texture) tree.button[slot] = resolveTexture(texture, names.ownerName);
        }
        for (const [tag, slot] of BUTTON_FONTS) {
            const style = child(node, tag)?.attrs.style;
            if (style) tree.button.fonts[slot] = style;
        }
        const buttonText = child(node, "ButtonText");
        if (buttonText) tree.button.text = resolveText(buttonText, names.ownerName);
        if (attrs.text !== undefined) extra.buttonText = attrs.text;
    }
    if (tree.bar) {
        const texture = child(node, "BarTexture");
        if (texture) tree.bar.texture = resolveTexture(texture, names.ownerName);
        const color = parseColor(child(node, "BarColor"));
        if (color) tree.bar.color = color;
    }
    if (tree.type === "Slider") {
        const thumb = child(node, "ThumbTexture");
        if (thumb) tree.thumb = resolveTexture(thumb, names.ownerName);
    }
    if (FONTSTRING_HOSTS.has(tree.type)) {
        const fontString = child(node, "FontString");
        if (fontString) tree.fontString = resolveText(fontString, names.ownerName);
        // font="ChatFontNormal" на самом EditBox/ScrollingMessageFrame — объект шрифта для его текста.
        if (attrs.font) {
            const font = fontObject(attrs.font);
            if (font) {
                tree.fontString = tree.fontString ?? finishText(emptyText(""));
                mergeFont(tree.fontString.font, font);
            }
        }
    }
    for (const handler of child(node, "Scripts")?.children ?? []) {
        if (!tree.scripts.includes(handler.name)) tree.scripts.push(handler.name);
    }
}

/** Регистрация именованного узла в общем индексе (первое найденное дерево выигрывает). */
function register(tree) {
    if (!tree.name) return;
    const key = tree.name.toLowerCase();
    if (!cache.trees.has(key)) cache.trees.set(key, tree);
}

/**
 * Разрешить фрейм из XML-узла.
 * ctx: {parentName, file, depth, directParentAnonymous, ancestors:Set<имя в нижнем регистре>, scrollChild}
 */
function resolveFrame(node, ctx) {
    const attrs = node.attrs;
    const name = expandName(attrs.name ?? "", ctx.parentName);
    const chain = templateChain(attrs.inherits ?? "");
    const type = node.name;
    const tree = {
        name,
        type,
        inherits: attrs.inherits ?? "",
        templates: chain.map((template) => template.name),
        parentName: ctx.parentName,
        size: null,
        anchors: [],
        setAllPoints: false,
        hidden: false,
        alpha: 1,
        scale: 1,
        id: null,
        frameStrata: "",
        frameLevel: null,
        toplevel: false,
        movable: false,
        enableMouse: false,
        clampedToScreen: false,
        backdrop: null,
        regions: [],
        button: BUTTON_TYPES.has(type) ? emptyButton() : null,
        bar: type === "StatusBar" ? { texture: null, color: null } : null,
        thumb: null,
        fontString: null,
        frames: [],
        scripts: [],
        file: ctx.file,
    };
    if (ctx.directParentAnonymous) tree.directParentAnonymous = true;
    if (ctx.reparented) tree.reparented = true;
    if (ctx.scrollChild) tree.scrollChild = true;

    // «$parent» у регионов и детей — имя этого фрейма, для анонимного — ближайшего именованного предка.
    const ownerName = name || ctx.parentName;
    const names = { parentName: ctx.parentName, ownerName };
    const sources = [...chain.map((template) => ({ node: template.node, file: template.file })), { node, file: ctx.file }];
    const extra = {};
    for (const source of sources) {
        try {
            applyFrameNode(tree, source.node, names, extra);
        } catch {
            /* повреждённый фрагмент — пропускаем */
        }
    }
    if (tree.button) {
        // Текст кнопки: text="…" на самой кнопке (последний в цепочке выигрывает), шрифт — из NormalFont.
        if (extra.buttonText !== undefined || tree.button.fonts.normal) tree.button.text = tree.button.text ?? emptyText("");
        if (tree.button.text) {
            if (extra.buttonText !== undefined) {
                tree.button.text.text = extra.buttonText;
                tree.button.text.textKey = "";
            }
            if (tree.button.fonts.normal) mergeFont(tree.button.text.font, fontObject(tree.button.fonts.normal));
            finishText(tree.button.text);
        }
    }
    tree.regions = tree.regions
        .map((region, index) => ({ region, index, order: LAYER_ORDER[region.layer] ?? LAYER_ORDER.ARTWORK }))
        .sort((a, b) => a.order - b.order || a.index - b.index)
        .map((item) => item.region);

    // Дочерние фреймы: сначала из шаблонов (по порядку цепочки), потом собственные.
    const ancestors = new Set(ctx.ancestors ?? []);
    if (name) ancestors.add(name.toLowerCase());
    if (ctx.depth < MAX_DEPTH) {
        for (const source of sources) {
            for (const { node: frame, scrollChild } of frameChildren(source.node)) {
                const explicit = frame.attrs.parent ?? "";
                const reparented = Boolean(explicit) && explicit.toLowerCase() !== ownerName.toLowerCase();
                const parentName = reparented ? explicit : ownerName;
                const childName = expandName(frame.attrs.name ?? "", parentName).toLowerCase();
                if (childName && ancestors.has(childName)) continue;
                try {
                    tree.frames.push(resolveFrame(frame, {
                        parentName,
                        file: source.file,
                        depth: ctx.depth + 1,
                        directParentAnonymous: !name && !reparented,
                        ancestors,
                        reparented,
                        scrollChild,
                    }));
                } catch {
                    /* повреждённый дочерний фрейм — пропускаем */
                }
            }
        }
        // Окна каталога с parent="ИмяЭтогоФрейма" — прикреплённые дети (ActionButton1 → MainMenuBarArtFrame).
        if (name) {
            const present = new Set(tree.frames.map((frame) => frame.name.toLowerCase()).filter(Boolean));
            for (const entry of catalogIndex().attached.get(name.toLowerCase()) ?? []) {
                const key = entry.name.toLowerCase();
                if (present.has(key) || ancestors.has(key) || cache.resolving.has(key)) continue;
                const attached = resolveKnown(entry.name);
                if (attached) {
                    tree.frames.push({ ...attached, attached: true });
                    present.add(key);
                }
            }
        }
    }
    register(tree);
    return tree;
}

/** Разрешить узел верхнего уровня файла (окно или шаблон) как корень дерева. */
function resolveTopLevel(entry, virtual) {
    const node = topLevelNode(entry.file, entry.name, virtual);
    if (!node) return null;
    // parent берётся с самого узла, иначе из цепочки шаблонов, иначе UIParent.
    let parentName = node.attrs.parent ?? "";
    if (!parentName) {
        for (const template of templateChain(node.attrs.inherits ?? "")) {
            if (template.node.attrs.parent) parentName = template.node.attrs.parent;
        }
    }
    return resolveFrame(node, { parentName: parentName || "UIParent", file: entry.file, depth: 0, directParentAnonymous: false, ancestors: new Set() });
}

/** Дерево по имени, известному каталогу или уже разрешённому (без сырого поиска по файлам). */
function resolveKnown(name) {
    const key = String(name || "").toLowerCase();
    if (!key) return null;
    if (cache.trees.has(key)) return cache.trees.get(key);
    const index = catalogIndex();
    const frame = index.frames.get(key);
    const template = frame ? null : index.templates.get(key);
    const entry = frame ?? template;
    if (!entry || cache.resolving.has(key)) return null;
    cache.resolving.add(key);
    let tree = null;
    try {
        tree = resolveTopLevel(entry, !frame);
    } catch {
        tree = null;
    } finally {
        cache.resolving.delete(key);
    }
    if (tree) cache.trees.set(key, tree);
    return tree;
}

/** Вложенный фрейм по сырому индексу файлов, разрешённый вместе с раскрытой цепочкой родителей. */
function resolveNested(name) {
    const key = name.toLowerCase();
    const found = nestedIndex().get(key);
    if (!found) return null;
    try {
        const tree = resolveFrame(found.node, {
            parentName: found.parentName,
            file: found.file,
            depth: 0,
            directParentAnonymous: found.directParentAnonymous,
            ancestors: new Set(),
        });
        cache.trees.set(key, tree);
        return tree;
    } catch {
        return null;
    }
}

/**
 * Полное дерево штатного окна или шаблона по имени (регистр не важен): каталог окон, затем
 * шаблонов, затем вложенные фреймы (индекс разрешённых деревьев → сырой обход файлов →
 * разрешение всех окон каталога, чтобы найти детей, унаследованных из шаблонов). null — имя неизвестно.
 */
export function frameTree(name) {
    freshCatalog();
    const key = String(name || "").trim().toLowerCase();
    if (!key) return null;
    let tree = resolveKnown(key) ?? resolveNested(key);
    if (!tree && !cache.allResolved) {
        cache.allResolved = true;
        for (const frame of freshCatalog().frames) resolveKnown(frame.name);
        tree = cache.trees.get(key) ?? null;
    }
    return tree ?? null;
}

/** Деревья для списка имён: { [имя]: дерево | null }. */
export function frameTrees(names) {
    const trees = {};
    for (const name of Array.isArray(names) ? names : []) {
        const label = String(name ?? "").trim();
        if (!label) continue;
        trees[label] = frameTree(label);
    }
    return trees;
}
