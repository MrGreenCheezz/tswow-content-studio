// Предпросмотр экрана аддона: рисует дерево виджетов так, как их покажет клиент.
//
// Текстуры берутся из распакованного клиента (/ui/...png), иконки — из /icons,
// шрифты — из cache/ui/Fonts через @font-face. Фидельность разумная: бэкдропы
// из 8 частей, texcoords, шаблоны кнопок/полей/ползунков; чего нет — рисуем схемой.

import { BACKDROP_PRESETS, FONT_OBJECTS, SCREEN, anchorRect, walkWidgets } from "/shared/ui-model.mjs";
import { h } from "./ui.mjs";

let iconIdByName = new Map();
let fontsInjected = false;

/** Карта «имя иконки → номер» — иконки лежат в /icons/<id>.png. */
export function setIconIndex(map) {
    iconIdByName = map ?? new Map();
}

/** URL PNG по внутреннему пути WoW (Interface\...). Иконки — из папки иконок. */
export function textureUrl(path) {
    const clean = String(path ?? "").replace(/\//g, "\\").replace(/\.blp$/i, "");
    if (!clean) return "";
    const iconMatch = clean.match(/^Interface\\Icons\\(.+)$/i);
    if (iconMatch) {
        const id = iconIdByName.get(iconMatch[1].toLowerCase());
        return id ? `/icons/${id}.png` : "";
    }
    return `/ui/${clean.split("\\").map((part) => encodeURIComponent(part)).join("/")}.png`;
}

/** Шрифты клиента для предпросмотра (один раз). */
export function injectFonts() {
    if (fontsInjected) return;
    fontsInjected = true;
    const css = `
@font-face { font-family: "WoWFriz"; src: url("/ui/Fonts/FRIZQT___CYR.TTF"), url("/ui/Fonts/FRIZQT__.TTF"); }
@font-face { font-family: "WoWArialN"; src: url("/ui/Fonts/ARIALN.TTF"); }
@font-face { font-family: "WoWMorpheus"; src: url("/ui/Fonts/MORPHEUS_CYR.TTF"), url("/ui/Fonts/MORPHEUS.TTF"); }
@font-face { font-family: "WoWSkurri"; src: url("/ui/Fonts/SKURRI_CYR.TTF"), url("/ui/Fonts/SKURRI.TTF"); }
@font-face { font-family: "WoWNimrod"; src: url("/ui/Fonts/NIM_____.ttf"); }
`;
    document.head.append(h("style", {}, css));
}

export const FONT_FAMILY = { FRIZQT: '"WoWFriz", "Friz Quadrata TT", Georgia, serif', ARIALN: '"WoWArialN", "Arial Narrow", Arial, sans-serif', MORPHEUS: '"WoWMorpheus", Georgia, serif', SKURRI: '"WoWSkurri", "WoWFriz", Georgia, serif', NIM: '"WoWNimrod", "WoWFriz", Georgia, serif' };

/** CSS-семейство по пути к файлу шрифта клиента (FontsFRIZQT__.TTF → WoWFriz). */
export function fontFamilyFor(file) {
    const name = String(file ?? "").replace(/^.*[\\/]/, "").toUpperCase();
    if (name.startsWith("ARIALN")) return FONT_FAMILY.ARIALN;
    if (name.startsWith("MORPHEUS")) return FONT_FAMILY.MORPHEUS;
    if (name.startsWith("SKURRI")) return FONT_FAMILY.SKURRI;
    if (name.startsWith("NIM")) return FONT_FAMILY.NIM;
    return FONT_FAMILY.FRIZQT;
}

const rgba = (list, fallback = [1, 1, 1, 1]) => {
    const value = Array.isArray(list) && list.length >= 3 ? list : fallback;
    const channel = (index) => Math.round(Math.min(1, Math.max(0, Number(value[index]) || 0)) * 255);
    const alpha = value[3] === undefined ? 1 : Math.min(1, Math.max(0, Number(value[3])));
    return `rgba(${channel(0)}, ${channel(1)}, ${channel(2)}, ${alpha})`;
};

/**
 * Стиль фонового изображения, растянутого так, чтобы область текстуры
 * [l, r, t, b] (доли 0..1) заняла весь элемент размером w×h.
 */
export function regionStyle(url, coords, w, h_) {
    const [l, r, t, b] = coords && coords.length === 4 ? coords.map(Number) : [0, 1, 0, 1];
    const spanX = Math.max(0.0001, r - l);
    const spanY = Math.max(0.0001, b - t);
    const sizeX = w / spanX;
    const sizeY = h_ / spanY;
    return {
        backgroundImage: `url("${url}")`,
        backgroundSize: `${sizeX}px ${sizeY}px`,
        backgroundPosition: `${-l * sizeX}px ${-t * sizeY}px`,
        backgroundRepeat: "no-repeat",
    };
}

/** Прямоугольники всех виджетов (экранные координаты предпросмотра). */
export function layoutRects(root) {
    const rects = new Map();
    const screenRect = { x: 0, y: 0, width: SCREEN.width, height: SCREEN.height };
    const place = (widget, parentRect, siblingRects) => {
        const rect = anchorRect(widget, parentRect, siblingRects);
        rects.set(widget.id, rect);
        const childRects = {};
        // Дети могут ссылаться друг на друга — считаем в несколько проходов
        const children = widget.children ?? [];
        for (let pass = 0; pass < 3; pass++) {
            for (const child of children) {
                const own = anchorRect(child, rect, childRects);
                childRects[child.id] = own;
            }
        }
        for (const child of children) place(child, rect, childRects);
    };
    place(root, screenRect, {});
    return rects;
}

/** Бэкдроп из 8 частей: фон + рамка. */
function backdropNodes(widget, width, height) {
    const key = widget.backdrop ?? "none";
    const preset = key === "custom" ? { ...BACKDROP_PRESETS.custom, ...(widget.backdropCustom ?? {}) } : BACKDROP_PRESETS[key];
    if (!preset || (!preset.bgFile && !preset.edgeFile)) return [];
    const nodes = [];
    const insets = preset.insets ?? { left: 0, right: 0, top: 0, bottom: 0 };
    const edge = Number(preset.edgeSize) || 0;
    const tint = rgba(widget.backdropColor, [1, 1, 1, 1]);
    if (preset.bgFile) {
        const url = textureUrl(preset.bgFile);
        nodes.push(
            h("div", {
                class: "uiw-bg",
                style: {
                    position: "absolute",
                    left: `${insets.left}px`, top: `${insets.top}px`, right: `${insets.right}px`, bottom: `${insets.bottom}px`,
                    backgroundImage: url ? `url("${url}")` : "none",
                    backgroundColor: url ? "transparent" : "rgba(0,0,0,0.75)",
                    backgroundSize: preset.tile ? `${preset.tileSize || 32}px ${preset.tileSize || 32}px` : "100% 100%",
                    backgroundRepeat: preset.tile ? "repeat" : "no-repeat",
                },
            }),
        );
        // Оттенок бэкдропа (SetBackdropColor) — умножение цвета имитируем полупрозрачной заливкой
        if (widget.backdropColor && widget.backdropColor.join(",") !== "1,1,1,1") {
            nodes.push(h("div", { style: { position: "absolute", left: `${insets.left}px`, top: `${insets.top}px`, right: `${insets.right}px`, bottom: `${insets.bottom}px`, backgroundColor: tint, mixBlendMode: "multiply" } }));
        }
    }
    if (preset.edgeFile && edge > 0) {
        const url = textureUrl(preset.edgeFile);
        const cell = (index) => ({ backgroundImage: `url("${url}")`, backgroundSize: `${edge * 8}px ${edge}px`, backgroundPosition: `${-index * edge}px 0`, backgroundRepeat: "repeat-y" });
        const border = Array.isArray(widget.borderColor) && widget.borderColor.join(",") !== "1,1,1,1" ? { filter: "brightness(1)" } : {};
        // Порядок частей в файле рамки: лево, право, верх, низ, углы (лв, пв, лн, пн)
        nodes.push(h("div", { style: { position: "absolute", left: 0, top: `${edge}px`, width: `${edge}px`, height: `${Math.max(0, height - 2 * edge)}px`, ...cell(0), ...border } }));
        nodes.push(h("div", { style: { position: "absolute", right: 0, top: `${edge}px`, width: `${edge}px`, height: `${Math.max(0, height - 2 * edge)}px`, ...cell(1), ...border } }));
        // Верх и низ — вертикальные полосы, повёрнутые на 90°
        const horizontal = (index, top) =>
            h("div", { style: { position: "absolute", left: `${edge}px`, top: `${top}px`, width: `${Math.max(0, width - 2 * edge)}px`, height: `${edge}px`, overflow: "hidden" } },
                h("div", { style: { position: "absolute", left: 0, top: 0, width: `${edge}px`, height: `${Math.max(0, width - 2 * edge)}px`, transformOrigin: "0 0", transform: `rotate(-90deg) translateX(-${Math.max(0, width - 2 * edge)}px)`, ...cell(index) } }));
        nodes.push(horizontal(2, 0));
        nodes.push(horizontal(3, height - edge));
        const corner = (index, left, top) => h("div", { style: { position: "absolute", left: `${left}px`, top: `${top}px`, width: `${edge}px`, height: `${edge}px`, ...cell(index), backgroundRepeat: "no-repeat" } });
        nodes.push(corner(4, 0, 0));
        nodes.push(corner(5, width - edge, 0));
        nodes.push(corner(6, 0, height - edge));
        nodes.push(corner(7, width - edge, height - edge));
        if (Array.isArray(widget.borderColor) && widget.borderColor.join(",") !== "1,1,1,1") {
            nodes.push(h("div", { style: { position: "absolute", inset: 0, boxShadow: `inset 0 0 0 ${edge}px ${rgba(widget.borderColor)}`, mixBlendMode: "multiply", pointerEvents: "none" } }));
        }
    }
    return nodes;
}

function fontStyle(fontName, sizeOverride, colorOverride, outline, shadow) {
    const font = FONT_OBJECTS.find((entry) => entry.name === fontName) ?? FONT_OBJECTS[0];
    const size = Number(sizeOverride) > 0 ? Number(sizeOverride) : font.size;
    const color = rgba(Array.isArray(colorOverride) && colorOverride.length >= 3 ? colorOverride : font.color);
    const shadows = [];
    if (outline) shadows.push("-1px 0 #000, 1px 0 #000, 0 -1px #000, 0 1px #000");
    if (shadow !== false) shadows.push("1px 1px 1px rgba(0,0,0,0.9)");
    return { fontFamily: FONT_FAMILY[font.font] ?? FONT_FAMILY.FRIZQT, fontSize: `${size}px`, color, textShadow: shadows.join(", ") || "none", lineHeight: 1.15 };
}

const locText = (value) => (value && typeof value === "object" ? value.ru || value.en || "" : String(value ?? ""));

/** DOM одного виджета (без детей), размером rect. */
function widgetBody(widget, rect, screen) {
    const w = rect.width;
    const hh = rect.height;
    const box = (children, extra = {}) => h("div", { class: "uiw-body", style: { position: "absolute", inset: 0, ...extra } }, ...children);
    switch (widget.type) {
        case "Frame":
        case "ScrollFrame": {
            const nodes = backdropNodes(widget, w, hh);
            if (widget.type === "ScrollFrame") {
                // Полоса прокрутки справа: кнопки и бегунок
                const track = h("div", { style: { position: "absolute", right: 0, top: "16px", bottom: "16px", width: "16px", background: "rgba(0,0,0,0.35)" } });
                const up = h("div", { style: { position: "absolute", right: 0, top: 0, width: "16px", height: "16px", ...regionStyle(textureUrl("Interface\\Buttons\\UI-ScrollBar-ScrollUpButton-Up"), [0.2, 0.8, 0.25, 0.75], 16, 16) } });
                const down = h("div", { style: { position: "absolute", right: 0, bottom: 0, width: "16px", height: "16px", ...regionStyle(textureUrl("Interface\\Buttons\\UI-ScrollBar-ScrollDownButton-Up"), [0.2, 0.8, 0.25, 0.75], 16, 16) } });
                const knob = h("div", { style: { position: "absolute", right: 0, top: "18px", width: "16px", height: "24px", ...regionStyle(textureUrl("Interface\\Buttons\\UI-ScrollBar-Knob"), [0.2, 0.8, 0.125, 0.875], 16, 24) } });
                nodes.push(track, up, down, knob);
                if (nodes.length === 4) nodes.unshift(h("div", { style: { position: "absolute", inset: 0, border: "1px dashed rgba(255,255,255,0.35)" } }));
            }
            if (nodes.length === 0 && widget.id === screen.id) nodes.push(h("div", { style: { position: "absolute", inset: 0, border: "1px dashed rgba(255,255,255,0.4)" } }));
            if (nodes.length === 0) nodes.push(h("div", { style: { position: "absolute", inset: 0, border: "1px dashed rgba(255,255,255,0.25)" } }));
            return box(nodes, { opacity: widget.alpha === undefined ? 1 : widget.alpha });
        }
        case "Texture": {
            if (widget.solid) return box([], { backgroundColor: rgba(widget.color) });
            const url = textureUrl(widget.texture);
            if (!url) return box([h("div", { style: { position: "absolute", inset: 0, border: "1px dashed #f0674f", display: "flex", alignItems: "center", justifyContent: "center", color: "#f0674f", fontSize: "10px" } }, "нет текстуры")]);
            const tint = Array.isArray(widget.color) && widget.color.join(",") !== "1,1,1,1";
            return box([
                h("div", { style: { position: "absolute", inset: 0, ...regionStyle(url, widget.texCoords, w, hh) } }),
                tint ? h("div", { style: { position: "absolute", inset: 0, backgroundColor: rgba(widget.color), mixBlendMode: "multiply", opacity: 0.85 } }) : null,
            ]);
        }
        case "Text": {
            const style = fontStyle(widget.font, widget.size, widget.color, widget.outline, widget.shadow);
            const align = { LEFT: "flex-start", RIGHT: "flex-end", CENTER: "center" }[widget.justifyH || "CENTER"];
            const valign = { TOP: "flex-start", BOTTOM: "flex-end", MIDDLE: "center" }[widget.justifyV || "MIDDLE"];
            return box([h("div", { style: { position: "absolute", inset: 0, display: "flex", alignItems: valign, justifyContent: align, textAlign: (widget.justifyH || "CENTER").toLowerCase(), whiteSpace: widget.wrap === false ? "nowrap" : "normal", overflow: "hidden", ...style } }, locText(widget.text))]);
        }
        case "Button": {
            const template = widget.template || "UIPanelButtonTemplate";
            const style = fontStyle(widget.enabled === false ? "GameFontDisable" : "GameFontNormal");
            const label = h("div", { style: { position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", ...style, fontSize: `${Math.min(12, Math.max(8, hh - 10))}px` } }, locText(widget.text));
            if (template === "UIPanelCloseButton") {
                return box([h("div", { style: { position: "absolute", inset: 0, ...regionStyle(textureUrl("Interface\\Buttons\\UI-Panel-MinimizeButton-Up"), [0, 1, 0, 1], w, hh) } })]);
            }
            if (template === "custom") {
                const normal = textureUrl(widget.textures?.normal);
                return box([normal ? h("div", { style: { position: "absolute", inset: 0, ...regionStyle(normal, [0, 1, 0, 1], w, hh) } }) : h("div", { style: { position: "absolute", inset: 0, border: "1px solid #888", background: "rgba(80,80,80,0.5)" } }), label]);
            }
            // UIPanelButtonTemplate: три части текстуры UI-Panel-Button-Up (лево 12, середина, право 12)
            const url = textureUrl(widget.enabled === false ? "Interface\\Buttons\\UI-Panel-Button-Disabled" : "Interface\\Buttons\\UI-Panel-Button-Up");
            const side = Math.min(12, w / 3);
            const middle = Math.max(0, w - side * 2);
            return box([
                h("div", { style: { position: "absolute", left: 0, top: 0, width: `${side}px`, height: `${hh}px`, ...regionStyle(url, [0, 0.09375, 0, 0.6875], side, hh) } }),
                h("div", { style: { position: "absolute", left: `${side}px`, top: 0, width: `${middle}px`, height: `${hh}px`, ...regionStyle(url, [0.09375, 0.53125, 0, 0.6875], middle, hh) } }),
                h("div", { style: { position: "absolute", left: `${side + middle}px`, top: 0, width: `${side}px`, height: `${hh}px`, ...regionStyle(url, [0.53125, 0.625, 0, 0.6875], side, hh) } }),
                label,
            ]);
        }
        case "CheckButton": {
            const style = fontStyle(widget.font || "GameFontNormalSmall");
            const size = Math.min(w, hh);
            return box([
                h("div", { style: { position: "absolute", left: 0, top: 0, width: `${size}px`, height: `${size}px`, ...regionStyle(textureUrl("Interface\\Buttons\\UI-CheckBox-Up"), [0, 1, 0, 1], size, size) } }),
                widget.checked ? h("div", { style: { position: "absolute", left: 0, top: 0, width: `${size}px`, height: `${size}px`, ...regionStyle(textureUrl("Interface\\Buttons\\UI-CheckBox-Check"), [0, 1, 0, 1], size, size) } }) : null,
                h("div", { style: { position: "absolute", left: `${size + 2}px`, top: 0, height: `${size}px`, display: "flex", alignItems: "center", whiteSpace: "nowrap", ...style } }, locText(widget.text)),
            ], { overflow: "visible" });
        }
        case "EditBox": {
            const url = textureUrl("Interface\\Common\\Common-Input-Border");
            const style = fontStyle("GameFontHighlight");
            const side = Math.min(8, w / 3);
            const middle = Math.max(0, w - side * 2);
            return box([
                h("div", { style: { position: "absolute", left: `${-side}px`, top: 0, width: `${side}px`, height: `${hh}px`, ...regionStyle(url, [0, 0.0625, 0, 0.625], side, hh) } }),
                h("div", { style: { position: "absolute", left: 0, top: 0, width: `${middle + side}px`, height: `${hh}px`, ...regionStyle(url, [0.0625, 0.9375, 0, 0.625], middle + side, hh) } }),
                h("div", { style: { position: "absolute", left: `${middle + side}px`, top: 0, width: `${side}px`, height: `${hh}px`, ...regionStyle(url, [0.9375, 1, 0, 0.625], side, hh) } }),
                h("div", { style: { position: "absolute", left: "4px", right: "4px", top: 0, bottom: 0, display: "flex", alignItems: "center", ...style, fontFamily: '"WoWArialN", Arial, sans-serif', overflow: "hidden", whiteSpace: "nowrap" } }, locText(widget.text) || h("span", { style: { opacity: 0.4 } }, "|")),
            ], { overflow: "visible" });
        }
        case "StatusBar": {
            const min = Number(widget.min) || 0;
            const max = Number(widget.max) || 100;
            const value = Number(widget.value) || 0;
            const pct = max > min ? Math.min(1, Math.max(0, (value - min) / (max - min))) : 0;
            const url = textureUrl(widget.texture || "Interface\\TargetingFrame\\UI-StatusBar");
            const style = fontStyle(widget.font || "GameFontHighlightSmall");
            return box([
                h("div", { style: { position: "absolute", inset: 0, backgroundColor: rgba(widget.background, [0, 0, 0, 0.5]) } }),
                h("div", { style: { position: "absolute", left: 0, top: 0, bottom: 0, width: `${pct * 100}%`, ...(url ? regionStyle(url, [0, 1, 0, 1], w, hh) : {}), backgroundColor: rgba(widget.color, [0.2, 0.8, 0.2, 1]), backgroundBlendMode: "multiply" } }),
                widget.showText ? h("div", { style: { position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", ...style } }, `${value} / ${max}`) : null,
            ]);
        }
        case "Slider": {
            const min = Number(widget.min) || 0;
            const max = Number(widget.max) || 100;
            const value = Number(widget.value) || 0;
            const pct = max > min ? Math.min(1, Math.max(0, (value - min) / (max - min))) : 0;
            const style = fontStyle("GameFontHighlightSmall");
            const labelStyle = fontStyle("GameFontNormalSmall");
            return box([
                h("div", { style: { position: "absolute", left: 0, right: 0, top: `${hh / 2 - 4}px`, height: "8px", ...regionStyle(textureUrl("Interface\\Buttons\\UI-SliderBar-Background"), [0, 1, 0, 1], w, 8), border: "1px solid rgba(0,0,0,0.6)" } }),
                h("div", { style: { position: "absolute", left: `${pct * (w - 16)}px`, top: `${hh / 2 - 12}px`, width: "16px", height: "24px", ...regionStyle(textureUrl("Interface\\Buttons\\UI-SliderBar-Button-Horizontal"), [0.25, 0.75, 0.125, 0.875], 16, 24) } }),
                h("div", { style: { position: "absolute", left: 0, top: `${hh + 2}px`, ...style } }, String(min)),
                h("div", { style: { position: "absolute", right: 0, top: `${hh + 2}px`, ...style } }, String(max)),
                h("div", { style: { position: "absolute", left: 0, right: 0, top: `${-labelStyle.fontSize.replace("px", "") - 4}px`, textAlign: "center", ...labelStyle } }, locText(widget.label)),
            ], { overflow: "visible" });
        }
        case "ItemButton": {
            const url = textureUrl(widget.icon || "Interface\\Icons\\INV_Misc_QuestionMark");
            const style = fontStyle("NumberFontNormal");
            return box([
                url ? h("div", { style: { position: "absolute", left: "2px", top: "2px", right: "2px", bottom: "2px", ...regionStyle(url, [0.08, 0.92, 0.08, 0.92], w - 4, hh - 4) } }) : h("div", { style: { position: "absolute", inset: "2px", background: "#222" } }),
                h("div", { style: { position: "absolute", left: `${-w * 0.35}px`, top: `${-hh * 0.35}px`, width: `${w * 1.7}px`, height: `${hh * 1.7}px`, ...regionStyle(textureUrl("Interface\\Buttons\\UI-Quickslot2"), [0, 1, 0, 1], w * 1.7, hh * 1.7), pointerEvents: "none" } }),
                Number(widget.count) > 0 ? h("div", { style: { position: "absolute", right: "3px", bottom: "1px", ...style, fontSize: "12px" } }, String(widget.count)) : null,
                Number(widget.itemId) > 0 || Number(widget.spellId) > 0 ? h("div", { style: { position: "absolute", left: "1px", top: "1px", fontSize: "9px", color: "#9df", textShadow: "1px 1px 0 #000" } }, Number(widget.itemId) > 0 ? `#${widget.itemId}` : `s${widget.spellId}`) : null,
            ], { overflow: "visible" });
        }
        case "DropDown": {
            const style = fontStyle("GameFontHighlightSmall");
            const labelStyle = fontStyle("GameFontNormalSmall");
            const options = String(widget.options ?? "").split(/\r?\n/).map((text) => text.trim()).filter(Boolean);
            const selected = options[Math.max(0, (Number(widget.selected) || 1) - 1)] ?? "";
            return box([
                h("div", { style: { position: "absolute", left: "16px", right: "16px", top: "4px", height: "24px", background: "rgba(0,0,0,0.6)", border: "1px solid #6b5a30", borderRadius: "3px" } }),
                h("div", { style: { position: "absolute", left: "24px", right: "48px", top: "4px", height: "24px", display: "flex", alignItems: "center", ...style, overflow: "hidden", whiteSpace: "nowrap" } }, selected),
                h("div", { style: { position: "absolute", right: "16px", top: "4px", width: "24px", height: "24px", ...regionStyle(textureUrl("Interface\\ChatFrame\\UI-ChatIcon-ScrollDown-Up"), [0.15, 0.85, 0.15, 0.85], 24, 24) } }),
                widget.label?.ru ? h("div", { style: { position: "absolute", left: "16px", top: "-12px", ...labelStyle } }, locText(widget.label)) : null,
            ], { overflow: "visible" });
        }
        case "Model": {
            const style = fontStyle("GameFontDisable");
            return box([
                h("div", { style: { position: "absolute", inset: 0, background: "radial-gradient(ellipse at 50% 80%, rgba(80,90,120,0.6), rgba(0,0,0,0.2))", border: "1px dashed rgba(255,255,255,0.3)" } }),
                h("div", { style: { position: "absolute", left: 0, right: 0, bottom: "8px", textAlign: "center", ...style } }, Number(widget.creature) > 0 ? `3D-модель существа #${widget.creature}` : `3D-модель: ${widget.unit || "player"}`),
                h("div", { style: { position: "absolute", left: "50%", top: "15%", width: "30%", height: "70%", transform: "translateX(-50%)", borderRadius: "40% 40% 10% 10%", background: "rgba(200,200,220,0.15)" } }),
            ]);
        }
        default:
            return box([h("div", { style: { position: "absolute", inset: 0, border: "1px dashed #f0674f" } })]);
    }
}

/** Служебные части корня: плашка заголовка, текст заголовка, крестик. */
function rootDecorations(root, rect) {
    const nodes = [];
    if (root.titleTexture) {
        const url = textureUrl("Interface\\DialogFrame\\UI-DialogBox-Header");
        nodes.push(h("div", { class: "uiw-deco", style: { position: "absolute", left: `${rect.width / 2 - 128}px`, top: "-12px", width: "256px", height: "64px", pointerEvents: "none", ...regionStyle(url, [0, 1, 0, 1], 256, 64) } }));
    }
    if (root.title?.ru || root.title?.en) {
        const style = fontStyle("GameFontNormal");
        nodes.push(h("div", { class: "uiw-deco", style: { position: "absolute", left: 0, right: 0, top: root.titleTexture ? "2px" : "8px", textAlign: "center", pointerEvents: "none", ...style } }, locText(root.title)));
    }
    if (root.closeButton) {
        nodes.push(h("div", { class: "uiw-deco", style: { position: "absolute", right: "-1px", top: "-1px", width: "32px", height: "32px", pointerEvents: "none", ...regionStyle(textureUrl("Interface\\Buttons\\UI-Panel-MinimizeButton-Up"), [0, 1, 0, 1], 32, 32) } }));
    }
    return nodes;
}

/**
 * Рисует экран. Возвращает элемент экрана SCREEN×scale; виджеты — абсолютно
 * позиционированные узлы с data-id (для выделения и перетаскивания).
 */
export function renderScreen(root, { scale = 1, selectedId = null, onSelect, onDragStart, onResizeStart } = {}) {
    injectFonts();
    const rects = layoutRects(root);
    const screen = h("div", {
        class: "ui-screen",
        style: { position: "relative", width: `${SCREEN.width}px`, height: `${SCREEN.height}px`, transform: `scale(${scale})`, transformOrigin: "0 0" },
        onMouseDown: (event) => {
            if (event.target === screen) onSelect?.(null);
        },
    });
    const order = [];
    walkWidgets(root, (widget, parent, depth) => order.push({ widget, parent, depth }));
    for (const { widget, depth } of order) {
        const rect = rects.get(widget.id);
        if (!rect) continue;
        const selected = widget.id === selectedId;
        const node = h(
            "div",
            {
                class: `uiw ${selected ? "selected" : ""}`,
                dataset: { id: widget.id, type: widget.type },
                style: { position: "absolute", left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.width}px`, height: `${rect.height}px`, zIndex: String(10 + depth) },
                onMouseDown: (event) => {
                    if (event.button !== 0) return;
                    event.stopPropagation();
                    onSelect?.(widget.id);
                    onDragStart?.(widget.id, event);
                },
            },
            widgetBody(widget, rect, root),
            ...(widget.id === root.id ? rootDecorations(root, rect) : []),
            selected
                ? h("div", {
                      class: "uiw-resize",
                      title: "Потяните, чтобы изменить размер",
                      onMouseDown: (event) => {
                          event.stopPropagation();
                          onResizeStart?.(widget.id, event);
                      },
                  })
                : null,
        );
        screen.append(node);
    }
    return screen;
}
