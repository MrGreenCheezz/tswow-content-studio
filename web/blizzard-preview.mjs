// Предпросмотр штатных окон Blizzard по дереву FrameXML (см. server/framexml-tree.mjs).
//
// Дерево содержит геометрию (размеры, якоря), текстуры (файл, texcoords, цвет),
// надписи (шрифт, цвет) и вложенные фреймы; то, что клиент ставит кодом (портреты,
// иконки, тексты, цвета полос), берётся из blizzard-hints.mjs. Правки пользователя
// (tweak.elements: скрыть, заменить текстуру, цвет, сдвиг, размер, шрифт) применяются
// поверх, чтобы схема показывала будущий вид.

import { pointOffset } from "/shared/ui-model.mjs";
import { h } from "./ui.mjs";
import { fontFamilyFor, regionStyle, textureUrl } from "./uipreview.mjs";
import { BUFF_LAYOUT, CHAT_LINES, WATCH_LINES, hintAlpha, hintBar, hintButtonTexture, hintText, hintTextureColor, hintTextureFile, hintVisible } from "./blizzard-hints.mjs";

const LAYER_ORDER = { BACKGROUND: 0, BORDER: 1, ARTWORK: 3, OVERLAY: 4, HIGHLIGHT: 5 };
/** Между BORDER и ARTWORK: normal-текстура кнопки. */
const BUTTON_TEXTURE_LAYER = 2;

const WHITE = "1,1,1,1";
const rgba = (list, fallback = [1, 1, 1, 1]) => {
    const value = Array.isArray(list) && list.length >= 3 ? list : fallback;
    const channel = (index) => Math.round(Math.min(1, Math.max(0, Number(value[index]) || 0)) * 255);
    const alpha = value[3] === undefined ? 1 : Math.min(1, Math.max(0, Number(value[3])));
    return `rgba(${channel(0)}, ${channel(1)}, ${channel(2)}, ${alpha})`;
};
const isWhite = (color) => !Array.isArray(color) || color.length < 3 || [color[0], color[1], color[2], color[3] ?? 1].map((v) => Number(v)).join(",") === WHITE;
const lower = (text) => String(text ?? "").toLowerCase();

// ---------------------------------------------------------------------------
// Раскладка: якоря WoW → прямоугольники предпросмотра (x вправо, y вниз)
// ---------------------------------------------------------------------------

/**
 * Прямоугольник элемента по его якорям. rects — уже посчитанные прямоугольники по
 * именам (в нижнем регистре); отсутствие якорей = растянуть на родителя (как в клиенте).
 * Возвращает null, если у элемента есть размер, но нет якорей (позицию задаёт Lua).
 */
export function solveRect(item, parentRect, rects, { size = item.size, textSize = null, allowUnanchored = false } = {}) {
    const anchors = Array.isArray(item.anchors) ? item.anchors : [];
    if (item.setAllPoints || anchors.length === 0) {
        if (item.setAllPoints || !size || allowUnanchored) {
            if (item.setAllPoints || !size) return { ...parentRect };
            // Размер есть, якорей нет: показываем по центру родителя (для корневых узлов)
            return { x: parentRect.x + (parentRect.width - size.x) / 2, y: parentRect.y + (parentRect.height - size.y) / 2, width: size.x, height: size.y };
        }
        return null;
    }
    const c = {};
    for (const anchor of anchors) {
        const relative = anchor.relativeTo ? rects.get(lower(anchor.relativeTo)) ?? parentRect : parentRect;
        const point = pointOffset(anchor.relativePoint || anchor.point || "TOPLEFT", relative.width, relative.height);
        const x = relative.x + point.x + (Number(anchor.x) || 0);
        const y = relative.y + point.y - (Number(anchor.y) || 0);
        const own = anchor.point || "TOPLEFT";
        if (/LEFT/.test(own)) c.left = x;
        else if (/RIGHT/.test(own)) c.right = x;
        else c.cx = x;
        if (/TOP/.test(own)) c.top = y;
        else if (/BOTTOM/.test(own)) c.bottom = y;
        else c.cy = y;
    }
    let width = size && Number.isFinite(size.x) ? size.x : null;
    let height = size && Number.isFinite(size.y) ? size.y : null;
    if (width === null || width === 0) width = c.left !== undefined && c.right !== undefined ? c.right - c.left : (width ?? textSize?.width ?? 0);
    if (height === null || height === 0) height = c.top !== undefined && c.bottom !== undefined ? c.bottom - c.top : (height ?? textSize?.height ?? 0);
    const x = c.left !== undefined ? c.left : c.right !== undefined ? c.right - width : c.cx !== undefined ? c.cx - width / 2 : parentRect.x;
    const y = c.top !== undefined ? c.top : c.bottom !== undefined ? c.bottom - height : c.cy !== undefined ? c.cy - height / 2 : parentRect.y;
    return { x, y, width: Math.max(0, width), height: Math.max(0, height), constraints: c };
}

/** Оценка размера надписи без DOM (для якорей соседей). */
function estimateTextSize(text, fontHeight) {
    const size = Number(fontHeight) || 12;
    const chars = String(text ?? "").length;
    return { width: Math.round(chars * size * 0.55), height: Math.round(size * 1.2) };
}

// ---------------------------------------------------------------------------
// Правки пользователя (tweak.elements[name])
// ---------------------------------------------------------------------------

function elementTweak(ctx, name) {
    if (!name || !ctx.elements) return null;
    return ctx.elements[name] ?? null;
}

/** Смещение/размер из правки: возвращает новый прямоугольник. */
function applyGeometryTweak(rect, tweak) {
    if (!rect || !tweak) return rect;
    const out = { ...rect };
    if (Number(tweak.dx)) out.x += Number(tweak.dx);
    if (Number(tweak.dy)) out.y -= Number(tweak.dy);
    if (Number(tweak.width) > 0) out.width = Number(tweak.width);
    if (Number(tweak.height) > 0) out.height = Number(tweak.height);
    return out;
}

// ---------------------------------------------------------------------------
// Рисование
// ---------------------------------------------------------------------------

/** Текстура из файла с texcoords, цветом вершин и режимом наложения. */
export function textureDom(file, texCoords, w, hh, { color = null, alphaMode = "", alpha = 1, desaturated = false } = {}) {
    const url = textureUrl(file);
    const style = { position: "absolute", left: 0, top: 0, width: `${w}px`, height: `${hh}px`, pointerEvents: "none" };
    if (!url) {
        // Без файла, но с цветом — сплошная заливка (SetTexture(r, g, b, a)); файл есть, но не распакован — пусто
        if (!file && Array.isArray(color) && color.length >= 3) return h("div", { style: { ...style, backgroundColor: rgba(color) } });
        return null;
    }
    Object.assign(style, regionStyle(url, texCoords, w, hh));
    const tint = !isWhite(color) && (color[0] !== 1 || color[1] !== 1 || color[2] !== 1);
    let opacity = Math.min(1, Math.max(0, Number(alpha) || 0)) * (Array.isArray(color) && color[3] !== undefined ? Math.min(1, Math.max(0, Number(color[3]))) : 1);
    if (tint) {
        // Умножение цвета вершин: картинка × цвет, обрезано по альфе картинки (маска — та же картинка)
        Object.assign(style, {
            backgroundColor: rgba([color[0], color[1], color[2], 1]),
            backgroundBlendMode: "multiply",
            WebkitMaskImage: `url("${url}")`,
            maskImage: `url("${url}")`,
            WebkitMaskSize: style.backgroundSize,
            maskSize: style.backgroundSize,
            WebkitMaskPosition: style.backgroundPosition,
            maskPosition: style.backgroundPosition,
            WebkitMaskRepeat: "no-repeat",
            maskRepeat: "no-repeat",
        });
    }
    if (alphaMode === "ADD") style.mixBlendMode = "plus-lighter";
    if (desaturated) style.filter = "grayscale(1)";
    if (opacity < 1) style.opacity = String(opacity);
    return h("div", { class: "blz-tex", style });
}

/** CSS шрифта надписи по данным FrameXML (+ правка). */
export function textStyle(font, tweak) {
    const file = tweak?.fontFile || font?.file || "Fonts\\FRIZQT__.TTF";
    const height = Number(tweak?.fontSize) > 0 ? Number(tweak.fontSize) : Number(font?.height) > 0 ? Number(font.height) : 12;
    const color = Array.isArray(tweak?.textColor) && tweak.textColor.length >= 3 ? tweak.textColor : font?.color ?? [1, 1, 1, 1];
    const outline = tweak?.outline !== undefined && tweak?.outline !== "" ? tweak.outline : font?.outline ?? "";
    const shadows = [];
    if (/NORMAL|THICK/i.test(outline)) shadows.push("-1px 0 #000, 1px 0 #000, 0 -1px #000, 0 1px #000");
    if (font?.shadow) shadows.push(`${font.shadow.x || 1}px ${-(font.shadow.y || -1)}px 0 ${rgba(font.shadow.color, [0, 0, 0, 1])}`);
    return { fontFamily: fontFamilyFor(file), fontSize: `${height}px`, color: rgba(color), textShadow: shadows.join(", ") || "none", lineHeight: 1.15, whiteSpace: "nowrap" };
}

const JUSTIFY = { LEFT: "flex-start", RIGHT: "flex-end", CENTER: "center" };
const VJUSTIFY = { TOP: "flex-start", BOTTOM: "flex-end", MIDDLE: "center" };

/**
 * Надпись. Если размера нет — авторазмер: узел ставится в точку якоря и сдвигается
 * transform'ом по стороне якоря (как делает клиент).
 */
function textDom(region, rect, parentRect, text, tweak) {
    const style = textStyle(region.font, tweak);
    const hasWidth = region.size && Number(region.size.x) > 0;
    const hasHeight = region.size && Number(region.size.y) > 0;
    const justifyH = region.justifyH || region.font?.justifyH || "CENTER";
    const justifyV = region.justifyV || region.font?.justifyV || "MIDDLE";
    if (hasWidth || (rect.constraints?.left !== undefined && rect.constraints?.right !== undefined)) {
        return h("div", {
            class: "blz-text",
            style: {
                position: "absolute", left: `${rect.x - parentRect.x}px`, top: `${rect.y - parentRect.y}px`, width: `${rect.width}px`, height: `${hasHeight || rect.height > 0 ? rect.height : Number(style.fontSize.replace("px", "")) * 1.3}px`,
                display: "flex", alignItems: VJUSTIFY[justifyV] ?? "center", justifyContent: JUSTIFY[justifyH] ?? "center", textAlign: justifyH.toLowerCase(), overflow: "visible", ...style,
            },
        }, text);
    }
    const c = rect.constraints ?? {};
    const x = c.left !== undefined ? c.left : c.right !== undefined ? c.right : c.cx !== undefined ? c.cx : rect.x;
    const y = c.top !== undefined ? c.top : c.bottom !== undefined ? c.bottom : c.cy !== undefined ? c.cy : rect.y;
    const tx = c.left !== undefined ? "0" : c.right !== undefined ? "-100%" : "-50%";
    const ty = c.top !== undefined ? "0" : c.bottom !== undefined ? "-100%" : "-50%";
    return h("div", { class: "blz-text", style: { position: "absolute", left: `${x - parentRect.x}px`, top: `${y - parentRect.y}px`, transform: `translate(${tx}, ${ty})`, ...style } }, text);
}

/** Бэкдроп из XML (bgFile + edgeFile). */
function backdropDom(backdrop, w, hh) {
    if (!backdrop || (!backdrop.bgFile && !backdrop.edgeFile)) return [];
    const nodes = [];
    const insets = backdrop.insets ?? { left: 0, right: 0, top: 0, bottom: 0 };
    const edge = Number(backdrop.edgeSize) || 0;
    if (backdrop.bgFile) {
        const url = textureUrl(backdrop.bgFile);
        nodes.push(h("div", { style: { position: "absolute", left: `${insets.left}px`, top: `${insets.top}px`, right: `${insets.right}px`, bottom: `${insets.bottom}px`, backgroundImage: url ? `url("${url}")` : "none", backgroundColor: url ? (backdrop.color && !isWhite(backdrop.color) ? rgba(backdrop.color) : "transparent") : "rgba(0,0,0,0.6)", backgroundBlendMode: "multiply", backgroundSize: backdrop.tile ? `${backdrop.tileSize || 32}px ${backdrop.tileSize || 32}px` : "100% 100%", backgroundRepeat: backdrop.tile ? "repeat" : "no-repeat", pointerEvents: "none" } }));
    }
    if (backdrop.edgeFile && edge > 0) {
        const url = textureUrl(backdrop.edgeFile);
        const cell = (index) => ({ backgroundImage: `url("${url}")`, backgroundSize: `${edge * 8}px ${edge}px`, backgroundPosition: `${-index * edge}px 0`, backgroundRepeat: "repeat-y" });
        const abs = { position: "absolute", pointerEvents: "none" };
        nodes.push(h("div", { style: { ...abs, left: 0, top: `${edge}px`, width: `${edge}px`, height: `${Math.max(0, hh - 2 * edge)}px`, ...cell(0) } }));
        nodes.push(h("div", { style: { ...abs, right: 0, top: `${edge}px`, width: `${edge}px`, height: `${Math.max(0, hh - 2 * edge)}px`, ...cell(1) } }));
        const horizontal = (index, top) => h("div", { style: { ...abs, left: `${edge}px`, top: `${top}px`, width: `${Math.max(0, w - 2 * edge)}px`, height: `${edge}px`, overflow: "hidden" } },
            h("div", { style: { position: "absolute", left: 0, top: 0, width: `${edge}px`, height: `${Math.max(0, w - 2 * edge)}px`, transformOrigin: "0 0", transform: `rotate(-90deg) translateX(-${Math.max(0, w - 2 * edge)}px)`, ...cell(index) } }));
        nodes.push(horizontal(2, 0), horizontal(3, hh - edge));
        const corner = (index, left, top) => h("div", { style: { ...abs, left: `${left}px`, top: `${top}px`, width: `${edge}px`, height: `${edge}px`, ...cell(index), backgroundRepeat: "no-repeat" } });
        nodes.push(corner(4, 0, 0), corner(5, w - edge, 0), corner(6, 0, hh - edge), corner(7, w - edge, hh - edge));
    }
    return nodes;
}

/** Синтетические дети, которых XML не содержит (создаются в Lua): баффы, строки чата/заданий. */
function syntheticChildren(node, ctx) {
    const list = [];
    if (node.name === "BuffFrame" && ctx.templates?.BuffButtonTemplate) {
        const template = ctx.templates.BuffButtonTemplate;
        let firstOfRow = "";
        let previous = "";
        for (let index = 1; index <= BUFF_LAYOUT.count; index++) {
            const name = `BuffButton${index}`;
            const clone = instantiateTemplate(template, name);
            clone.hidden = false;
            clone.synthetic = true;
            if (index === 1) clone.anchors = [{ point: "TOPRIGHT", relativeTo: "", relativePoint: "TOPRIGHT", x: 0, y: 0 }];
            else if ((index - 1) % BUFF_LAYOUT.perRow === 0) clone.anchors = [{ point: "TOP", relativeTo: firstOfRow, relativePoint: "BOTTOM", x: 0, y: -BUFF_LAYOUT.rowSpacing }];
            else clone.anchors = [{ point: "RIGHT", relativeTo: previous, relativePoint: "LEFT", x: -BUFF_LAYOUT.horizontalSpacing, y: 0 }];
            if ((index - 1) % BUFF_LAYOUT.perRow === 0) firstOfRow = name;
            previous = name;
            list.push(clone);
        }
    }
    return list;
}

/** Клон шаблона с заменой имени: BuffButtonTemplateIcon → BuffButton1Icon. */
export function instantiateTemplate(template, name) {
    const from = template.name;
    const rename = (value) => (typeof value === "string" && from && value.toLowerCase().startsWith(from.toLowerCase()) ? name + value.slice(from.length) : value);
    const walk = (value) => {
        if (Array.isArray(value)) return value.map(walk);
        if (value && typeof value === "object") {
            const out = {};
            for (const [key, item] of Object.entries(value)) out[key] = key === "name" || key === "relativeTo" || key === "parentName" ? rename(item) : walk(item);
            return out;
        }
        return value;
    };
    const clone = walk(template);
    clone.name = name;
    return clone;
}

/**
 * DOM одного узла дерева и всех его потомков. rect — прямоугольник узла (экранные
 * координаты), parentRect — родителя (для относительного позиционирования DOM).
 */
function nodeDom(node, rect, parentRect, ctx, depth) {
    const name = node.name || "";
    const tweak = elementTweak(ctx, name);
    const w = rect.width;
    const hh = rect.height;
    const selected = name && ctx.selectedElement === name;
    const attrs = {
        class: `blz-node ${selected ? "blz-el-selected" : ""} ${node.synthetic ? "blz-synthetic" : ""}`,
        style: { position: "absolute", left: `${rect.x - parentRect.x}px`, top: `${rect.y - parentRect.y}px`, width: `${w}px`, height: `${hh}px` },
    };
    if (name) attrs.dataset = { el: name, elType: node.type };
    const alpha = Number(tweak?.alpha) >= 0 && tweak?.alpha !== undefined && tweak?.alpha !== "" ? Number(tweak.alpha) : Number(node.alpha ?? 1);
    if (alpha < 1) attrs.style.opacity = String(Math.max(0, alpha));
    const scale = Number(tweak?.scale) > 0 ? Number(tweak.scale) : Number(node.scale) > 0 ? Number(node.scale) : 1;
    if (scale !== 1) {
        const first = node.anchors?.[0]?.point ?? "CENTER";
        const origin = pointOffset(first, w, hh);
        attrs.style.transform = `scale(${scale})`;
        attrs.style.transformOrigin = `${origin.x}px ${origin.y}px`;
    }
    const el = h("div", attrs);

    // Бэкдроп
    for (const part of backdropDom(node.backdrop, w, hh)) el.append(part);

    // Регионы + normal-текстура кнопки, по слоям
    const layered = [];
    for (const region of node.regions ?? []) layered.push({ order: LAYER_ORDER[region.layer] ?? 3, region });
    if (node.button) {
        const hint = hintButtonTexture(name);
        const buttonTweak = tweak;
        let normal = node.button.normal;
        if (hint) normal = { ...(normal ?? { name: `${name}NormalTexture`, anchors: [], setAllPoints: true, size: null }), file: hint.file, texCoords: hint.texCoords, kind: "texture" };
        if (buttonTweak?.normal) normal = { ...(normal ?? { name: `${name}NormalTexture`, anchors: [], size: null }), file: buttonTweak.normal, texCoords: buttonTweak.texCoordsReset ? null : normal?.texCoords ?? null, kind: "texture" };
        if (normal && (normal.file || hintTextureFile(normal.name))) layered.push({ order: BUTTON_TEXTURE_LAYER, region: { ...normal, kind: "texture", layer: "BORDER", buttonSlot: "normal" } });
        if (node.button.text) layered.push({ order: LAYER_ORDER.OVERLAY, region: { ...node.button.text, kind: "text", name: node.button.text.name || (name ? `${name}Text` : ""), buttonText: true } });
    }
    layered.sort((a, b) => a.order - b.order);
    const rects = ctx.rects;
    for (const { region } of layered) {
        const regionName = region.name || "";
        const regionTweak = elementTweak(ctx, regionName);
        if (regionTweak?.hide) continue;
        if (!hintVisible(region)) continue;
        if (region.kind === "texture") {
            const file = regionTweak?.texture || hintTextureFile(regionName, region.file);
            const color = Array.isArray(regionTweak?.color) && regionTweak.color.length >= 3 ? regionTweak.color : hintTextureColor(regionName) ?? region.color;
            if (!file && !(Array.isArray(color) && color.length >= 3)) continue;
            let coords = region.texCoords;
            if (regionTweak?.texture && regionTweak?.texCoordsReset) coords = null;
            let regionRect = solveRect(region, rect, rects);
            if (!regionRect) continue;
            regionRect = applyGeometryTweak(regionRect, regionTweak);
            if (regionName) rects.set(lower(regionName), regionRect);
            const dom = textureDom(file, coords, regionRect.width, regionRect.height, { color, alphaMode: region.alphaMode, alpha: regionTweak?.alpha !== undefined && regionTweak?.alpha !== "" ? Number(regionTweak.alpha) : hintAlpha(regionName, region.alpha ?? 1), desaturated: regionTweak?.desaturate || region.desaturated });
            if (!dom) continue;
            const wrap = h("div", { class: `blz-region ${ctx.selectedElement && ctx.selectedElement === regionName ? "blz-el-selected" : ""}`, dataset: regionName ? { el: regionName, elType: region.buttonSlot ? node.type : "Texture", elSlot: region.buttonSlot ?? "" } : undefined, style: { position: "absolute", left: `${regionRect.x - rect.x}px`, top: `${regionRect.y - rect.y}px`, width: `${regionRect.width}px`, height: `${regionRect.height}px` } }, dom);
            el.append(wrap);
        } else if (region.kind === "text") {
            const text = regionTweak?.text !== undefined && regionTweak?.text !== "" ? regionTweak.text : hintText(regionName, region.text ?? "");
            if (!text) continue;
            const textSize = estimateTextSize(text, regionTweak?.fontSize || region.font?.height);
            let regionRect = solveRect(region, rect, rects, { textSize });
            if (!regionRect) continue;
            regionRect = applyGeometryTweak(regionRect, regionTweak);
            if (regionName) rects.set(lower(regionName), regionRect);
            const dom = textDom(region, regionRect, rect, text, regionTweak);
            if (regionName) {
                dom.dataset.el = regionName;
                dom.dataset.elType = "FontString";
                if (ctx.selectedElement === regionName) dom.classList.add("blz-el-selected");
            }
            el.append(dom);
        }
    }

    // Особые типы
    switch (node.type) {
        case "StatusBar": {
            const bar = hintBar(name);
            const barTweak = tweak;
            const file = barTweak?.barTexture || (ctx.barTexture && ctx.barNames?.includes(name) ? ctx.barTexture : "") || node.bar?.texture?.file || "Interface\\TargetingFrame\\UI-StatusBar";
            const color = Array.isArray(barTweak?.barColor) && barTweak.barColor.length >= 3 ? barTweak.barColor : bar?.color ?? node.bar?.color ?? [0.8, 0.8, 0.8, 1];
            const fill = bar?.fill ?? 1;
            const dom = textureDom(file, node.bar?.texture?.texCoords ?? null, w, hh, { color });
            if (dom) el.append(h("div", { class: "blz-bar", style: { position: "absolute", left: 0, top: 0, width: `${w * fill}px`, height: `${hh}px`, overflow: "hidden", pointerEvents: "none" } }, dom));
            break;
        }
        case "Slider": {
            if (node.thumb?.file) {
                const size = node.thumb.size ?? { x: 16, y: 16 };
                const dom = textureDom(node.thumb.file, node.thumb.texCoords, size.x, size.y, {});
                if (dom) el.append(h("div", { style: { position: "absolute", left: `${w / 2 - size.x / 2}px`, top: `${hh / 2 - size.y / 2}px`, width: `${size.x}px`, height: `${size.y}px` } }, dom));
            }
            break;
        }
        case "Minimap": {
            el.append(h("div", { class: "blz-minimap", style: { position: "absolute", inset: 0, borderRadius: "50%", background: "radial-gradient(circle at 45% 40%, #6d7c4a 0%, #4b5a36 40%, #2f3a26 75%, #1a2018 100%)", boxShadow: "inset 0 0 12px rgba(0,0,0,0.7)", pointerEvents: "none" } },
                h("div", { style: { position: "absolute", left: "50%", top: "50%", width: "8px", height: "8px", transform: "translate(-50%,-50%)", borderRadius: "50%", background: "#ffe28a", boxShadow: "0 0 4px #000" } })));
            break;
        }
        case "ScrollingMessageFrame": {
            const font = node.fontString?.font;
            const style = textStyle(font, null);
            const lines = ctx.chatLines ?? CHAT_LINES;
            el.append(h("div", { class: "blz-chat", style: { position: "absolute", left: "2px", right: "2px", bottom: "2px", display: "flex", flexDirection: "column", justifyContent: "flex-end", gap: "1px", pointerEvents: "none", overflow: "hidden", maxHeight: `${hh}px` } },
                ...lines.map((line) => h("div", { style: { ...style, whiteSpace: "normal", color: rgba(line.color, [1, 1, 1, 1]) } }, line.text))));
            break;
        }
        case "MessageFrame": {
            const text = hintText(name, "");
            if (text) {
                const style = textStyle(node.fontString?.font, null);
                el.append(h("div", { style: { position: "absolute", left: 0, right: 0, top: "4px", textAlign: "center", ...style, color: name === "UIErrorsFrame" ? "rgb(255, 40, 40)" : style.color, pointerEvents: "none" } }, text));
            }
            break;
        }
        default:
            break;
    }
    if (name === "WatchFrame") {
        const style = textStyle({ file: "Fonts\\FRIZQT__.TTF", height: 12, color: [1, 0.82, 0, 1], shadow: { color: [0, 0, 0, 1], x: 1, y: -1 } }, null);
        const white = { ...style, color: "rgb(255,255,255)" };
        el.append(h("div", { class: "blz-watch", style: { position: "absolute", left: "10px", top: "24px", display: "flex", flexDirection: "column", gap: "3px", pointerEvents: "none" } },
            ...WATCH_LINES.map((line) => h("div", { style: line.header ? style : { ...white, paddingLeft: "10px", fontSize: "11px" } }, line.text))));
    }

    // Дочерние фреймы (XML + синтетические), два прохода — соседи могут ссылаться друг на друга
    const children = [...(node.frames ?? []).filter((child) => !child.reparented), ...syntheticChildren(node, ctx)];
    // Дети ссылаются друг на друга цепочками (микроменю, сумки) — считаем, пока не устаканится
    const childRects = new Map();
    for (let pass = 0; pass < 10; pass++) {
        let changed = false;
        for (const child of children) {
            const childName = child.name || "";
            const childTweak = elementTweak(ctx, childName);
            if (childTweak?.hide || !hintVisible(child)) continue;
            if (ctx.skipNames?.has(childName)) continue;
            let childRect = solveRect(child, rect, rects, { allowUnanchored: false });
            if (!childRect) continue;
            childRect = applyGeometryTweak(childRect, childTweak);
            const previous = childRects.get(child);
            if (!previous || previous.x !== childRect.x || previous.y !== childRect.y || previous.width !== childRect.width || previous.height !== childRect.height) changed = true;
            childRects.set(child, childRect);
            if (childName) rects.set(lower(childName), childRect);
        }
        if (!changed) break;
    }
    for (const child of children) {
        const childRect = childRects.get(child);
        if (!childRect) continue;
        if (depth > 14) break;
        el.append(nodeDom(child, childRect, rect, ctx, depth + 1));
    }
    return el;
}

/**
 * DOM штатного окна по дереву. rect — прямоугольник корня на экране предпросмотра.
 * @param {object} tree узел из /api/framexml/tree
 * @param {{rect: object, elements?: object, selectedElement?: string, barTexture?: string, barNames?: string[], templates?: object, skipNames?: Set<string>}} options
 */
export function renderBlizzardTree(tree, options) {
    const ctx = {
        elements: options.elements ?? null,
        selectedElement: options.selectedElement ?? "",
        barTexture: options.barTexture ?? "",
        barNames: options.barNames ?? [],
        templates: options.templates ?? {},
        skipNames: options.skipNames ?? new Set(),
        // Общая карта прямоугольников по именам: якоря к элементам других окон тоже работают
        rects: options.rects ?? new Map(),
        chatLines: options.chatLines,
    };
    const rect = { ...options.rect };
    if (tree.name) ctx.rects.set(lower(tree.name), rect);
    const zero = { x: 0, y: 0, width: 0, height: 0 };
    const dom = nodeDom(tree, rect, zero, ctx, 0);
    dom.style.left = "0px";
    dom.style.top = "0px";
    return dom;
}

/**
 * Плоский список именованных элементов дерева для панели «Элементы»:
 * [{name, type, depth, kind: "frame"|"texture"|"text"|"button-normal", label}].
 * Анонимные фреймы не показываются, их дети поднимаются на уровень выше.
 */
export function listTreeElements(tree, { includeHidden = true } = {}) {
    const out = [];
    const seen = new Set();
    const push = (entry) => {
        if (!entry.name || seen.has(entry.name)) return;
        seen.add(entry.name);
        out.push(entry);
    };
    const walk = (node, depth, isRoot) => {
        const named = Boolean(node.name);
        if (named && !isRoot) push({ name: node.name, type: node.type, depth, kind: "frame", hidden: !hintVisible(node) && !includeHidden ? true : node.hidden, synthetic: Boolean(node.synthetic) });
        const childDepth = named ? depth + 1 : depth;
        for (const region of node.regions ?? []) {
            if (!region.name) continue;
            push({ name: region.name, type: region.kind === "text" ? "FontString" : "Texture", depth: childDepth, kind: region.kind, hidden: region.hidden, layer: region.layer, file: region.file ?? "", text: region.text ?? "" });
        }
        if (node.button?.normal?.name || hintButtonTexture(node.name)) {
            const normalName = node.button?.normal?.name || `${node.name}NormalTexture`;
            push({ name: normalName, type: node.type, depth: childDepth, kind: "button-normal", owner: node.name, file: node.button?.normal?.file || hintButtonTexture(node.name)?.file || "" });
        }
        for (const child of node.frames ?? []) walk(child, childDepth, false);
    };
    walk(tree, 0, true);
    return out;
}
