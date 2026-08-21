// Режим «Изменить стандартный интерфейс»: схема экрана с настоящим видом штатных
// окон (дерево FrameXML + текстуры клиента), список окон слева, элементы выбранного
// окна и их свойства справа. Правки — в draft.params.tweaks:
//   { name, hide, move, point, x, y, width, height, scale, alpha, barTexture,
//     elements: { [имя элемента]: { type, hide, dx, dy, width, height, alpha, scale,
//                  texture, texCoordsReset, color, desaturate, fontObject, fontSize, outline,
//                  textColor, barTexture, barColor, normal, pushed, anchors } },
//     additions: [ { id, type, label, name, parent, anchor, width, height, … } ] }
// Свои элементы (additions) — то, чего в клиенте нет: своя кнопка в микроменю, свой
// кусок задника, надпись. Выбор такого элемента обозначается как "own:<id>".
// Всё это превращается в TypeScript аддона в server/codegen/addon.mjs (emitBlizzardTweaks).

import { api } from "./api.mjs";
import { pickIcon } from "./pickers.mjs";
import { confirmDialog, debounce, h, modal, mount, plain, remount, toast } from "./ui.mjs";
import { entityLabel } from "./locale.mjs";
import {
    ANCHOR_POINTS, ANCHOR_RU, BLIZZARD_ADDITION_ACTIONS, BLIZZARD_ADDITION_PRESETS, BLIZZARD_ADDITION_TYPES,
    BLIZZARD_BUILTIN_ACTIONS, BLIZZARD_FRAMES, BLIZZARD_FRAME_BLOCK, FONT_FILES, FONT_OBJECTS, LAYERS, MICRO_BUTTON_HIGHLIGHT,
    MICRO_BUTTON_TEXTURES, SCREEN, anchorRect, blizzardElementLabel, blizzardFramesOf, newAddition, newAdditionId, pascalCase, pointOffset,
} from "/shared/ui-model.mjs";
import { injectFonts } from "./uipreview.mjs";
import { listTreeElements, renderBlizzardTree, solveRect, textStyle, textureDom } from "./blizzard-preview.mjs";
import { hintVisible } from "./blizzard-hints.mjs";
import { t } from "/shared/i18n.mjs";

const SCREEN_RECT = { x: 0, y: 0, width: SCREEN.width, height: SCREEN.height };
const TEMPLATE_NAMES = ["BuffButtonTemplate"];
/** Вспомогательные фреймы: не рисуются, но нужны как опора якорей (TemporaryEnchantFrame висит на ConsolidatedBuffs). */
const AUX_FRAMES = ["ConsolidatedBuffs"];

/** Деревья штатных окон из /api/framexml/trees (грузятся один раз на сессию). */
const trees = { state: "idle", byName: new Map(), templates: {}, error: "", missing: new Set() };
let treesPromise = null;

/**
 * Догрузка деревьев для окон, добавленных человеком.
 *
 * Имена, которых в клиенте не нашлось, запоминаем в missing — иначе каждая перерисовка
 * снова просила бы сервер их поискать. Спрашиваем только при готовом каталоге: пока
 * FrameXML не распакован, «не нашлось» означало бы всего лишь «ещё не распаковано».
 */
async function ensureTrees(names) {
    const wanted = [...new Set(names)].filter((name) => name && !trees.byName.has(name) && !trees.missing.has(name));
    if (wanted.length === 0) return;
    try {
        const { trees: loaded } = await api.frameXmlTrees(wanted);
        for (const name of wanted) {
            const tree = loaded?.[name];
            if (tree) trees.byName.set(name, tree);
            else trees.missing.add(name);
        }
    } catch {
        /* сеть отвалилась — покажем окно боксом, в следующий раз попробуем снова */
    }
}

/**
 * Деревья штатных окон. Базовый набор грузится один раз на сессию, а имена из
 * аргумента догружаются поверх: список окон в редакторе больше не фиксирован.
 */
export async function loadTrees(names = []) {
    if (!treesPromise) treesPromise = loadBaseTrees();
    await treesPromise;
    if (trees.state === "ready") await ensureTrees(names);
    return trees;
}

function loadBaseTrees() {
    return (async () => {
        trees.state = "loading";
        try {
            const status = await api.frameXmlStatus();
            if (!status.ready) {
                trees.state = status.running ? "extracting" : "missing";
                treesPromise = null;
                return trees;
            }
            const names = [...BLIZZARD_FRAMES.map((frame) => frame.name), ...AUX_FRAMES, ...TEMPLATE_NAMES];
            const { trees: loaded } = await api.frameXmlTrees(names);
            for (const [name, tree] of Object.entries(loaded ?? {})) {
                if (!tree) continue;
                if (TEMPLATE_NAMES.includes(name)) trees.templates[name] = tree;
                else trees.byName.set(name, tree);
            }
            trees.state = "ready";
        } catch (error) {
            trees.state = "error";
            trees.error = error.message;
            treesPromise = null;
        }
        return trees;
    })();
}

const numberOr = (value, fallback) => (value === undefined || value === null || value === "" || Number.isNaN(Number(value)) ? fallback : Number(value));

/** Есть ли в правке элемента что-то, что попадёт в код. */
export function isElementActive(element) {
    if (!element) return false;
    if (element.hide || element.texture || element.desaturate || element.fontObject || element.outline || element.barTexture || element.normal || element.pushed) return true;
    if (numberOr(element.dx, 0) || numberOr(element.dy, 0) || numberOr(element.width, 0) > 0 || numberOr(element.height, 0) > 0 || numberOr(element.fontSize, 0) > 0) return true;
    if (element.alpha !== undefined && element.alpha !== "" && numberOr(element.alpha, 1) !== 1) return true;
    if (numberOr(element.scale, 1) !== 1 && numberOr(element.scale, 0) > 0) return true;
    return [element.color, element.textColor, element.barColor].some((color) => Array.isArray(color) && color.length >= 3);
}
/** Свои элементы правки окна (их отсутствие — обычное дело, поэтому всегда список). */
export const additionsOf = (tweak) => (Array.isArray(tweak?.additions) ? tweak.additions : []);

export function isTweakActive(tweak) {
    if (!tweak) return false;
    if (tweak.hide || tweak.move || numberOr(tweak.scale, 1) !== 1 || numberOr(tweak.alpha, 1) !== 1 || tweak.barTexture) return true;
    if (numberOr(tweak.width, 0) > 0 || numberOr(tweak.height, 0) > 0) return true;
    if (additionsOf(tweak).length) return true;
    return Object.values(tweak.elements ?? {}).some(isElementActive);
}

/** Шрифт-объект студии в виде данных FrameXML — для предпросмотра своей надписи. */
function fontPreview(name) {
    const font = FONT_OBJECTS.find((entry) => entry.name === name) ?? FONT_OBJECTS[0];
    return { file: FONT_FILES[font.font]?.[0] ?? "Fonts\\FRIZQT__.TTF", height: font.size, color: [...font.color, 1] };
}

/** Поиск узла дерева по имени: {node, kind: "frame"|"texture"|"text"|"button-normal", owner}. */
function findTreeNode(tree, name) {
    if (!tree || !name) return null;
    const key = name.toLowerCase();
    let found = null;
    const walk = (node, parent) => {
        if (found) return;
        if (node.name && node.name.toLowerCase() === key) { found = { node, kind: "frame", parent }; return; }
        for (const region of node.regions ?? []) {
            if (region.name && region.name.toLowerCase() === key) { found = { node: region, kind: region.kind, parent: node }; return; }
        }
        const normalName = node.button?.normal?.name || (node.name ? `${node.name}NormalTexture` : "");
        if (normalName && normalName.toLowerCase() === key) { found = { node: node.button?.normal ?? { name: normalName, anchors: [], setAllPoints: true }, kind: "button-normal", owner: node, parent: node }; return; }
        for (const child of node.frames ?? []) walk(child, node);
    };
    walk(tree, null);
    return found;
}

/** Снимок якорей элемента для кодогена сдвига (без якорей = растянут на родителя). */
function anchorsSnapshot(node) {
    const anchors = Array.isArray(node?.anchors) ? node.anchors : [];
    if (node?.setAllPoints || anchors.length === 0) {
        return [
            { point: "TOPLEFT", relativeTo: "", relativePoint: "TOPLEFT", x: 0, y: 0 },
            { point: "BOTTOMRIGHT", relativeTo: "", relativePoint: "BOTTOMRIGHT", x: 0, y: 0 },
        ];
    }
    return anchors.map((anchor) => ({ point: anchor.point || "TOPLEFT", relativeTo: anchor.relativeTo || "", relativePoint: anchor.relativePoint || anchor.point || "TOPLEFT", x: Number(anchor.x) || 0, y: Number(anchor.y) || 0 }));
}

const TYPE_ICON = { Texture: "🖼", FontString: "🔤", StatusBar: "▬", Button: "🔘", CheckButton: "🔘", Frame: "▭", Minimap: "🧭", ScrollingMessageFrame: "💬", MessageFrame: "💬", Slider: "🎚", EditBox: "✏️", Cooldown: "⏱", Model: "🧍", PlayerModel: "🧍" };
const TYPE_RU = { Texture: "текстура", FontString: "надпись", StatusBar: "полоса", Button: "кнопка", CheckButton: "кнопка", Frame: "фрейм", Minimap: "миникарта", ScrollingMessageFrame: "окно сообщений", MessageFrame: "сообщения", Slider: "ползунок", EditBox: "поле ввода", Cooldown: "перезарядка", Model: "3D-модель", PlayerModel: "3D-модель" };

/**
 * Редактор правок штатного интерфейса.
 * @param {object} options { draft, ctx, onChange, idInput, local, loadCatalog, pickTexture, checkTextures }
 */
export function renderBlizzardEditor({ draft, ctx, onChange, idInput, local, loadCatalog, pickTexture, checkTextures }) {
    injectFonts();
    draft.params.tweaks = Array.isArray(draft.params.tweaks) ? draft.params.tweaks : [];
    draft.params.frames = Array.isArray(draft.params.frames) ? draft.params.frames : [];
    const tweaks = draft.params.tweaks;

    /**
     * Окна, доступные для правки: три десятка привычных плюс добавленные человеком.
     * Пересобирается после каждого добавления и удаления — сам список хранится
     * в черновике, поэтому переживает и перезапуск студии, и передачу модуля.
     */
    let frames = blizzardFramesOf(draft.params);
    const rebuildFrames = () => { frames = blizzardFramesOf(draft.params); };
    const frameFor = (name) => frames.find((entry) => entry.name === name) ?? frames[0];

    // Правка окна, которого нет в списке: так выглядят черновики, сделанные до появления
    // добавленных окон, и записи, пришедшие из чужого модуля. Без усыновления такая правка
    // не видна в редакторе, но продолжает попадать в собранный аддон.
    const orphans = draft.params.tweaks.filter((tweak) => tweak?.name && !frames.some((frame) => frame.name === tweak.name));
    if (orphans.length > 0) {
        for (const tweak of orphans) {
            draft.params.frames.push({ name: tweak.name, label: tweak.label || tweak.name, size: [200, 100], unknownSize: true, point: tweak.point || "CENTER", x: 0, y: 0, onDemand: true });
        }
        rebuildFrames();
        onChange({ silent: true });
    }

    /** Пустая правка окна: живёт в памяти, в черновик попадает только через syncTweak. */
    const blankTweak = (name) => {
        const frame = frames.find((entry) => entry.name === name);
        return { name, hide: false, move: false, scale: 1, alpha: 1, point: frame?.point ?? "TOPLEFT", x: frame?.x ?? 0, y: frame?.y ?? 0, barTexture: "", elements: {} };
    };
    const tweakFor = (name) => tweaks.find((entry) => entry.name === name);
    /** Заготовки, ещё не попавшие в черновик: по одной на окно, чтобы снятая
     *  галка «переместить» не теряла уже выставленные координаты. */
    const tweakDrafts = new Map();
    /** Убрать пустые правки элементов, чтобы JSON не засорялся. */
    const pruneElements = (tweak) => {
        if (!tweak?.elements) return;
        for (const [name, element] of Object.entries(tweak.elements)) if (!isElementActive(element)) delete tweak.elements[name];
    };
    /**
     * Черновик держим чистым: заполненная правка окна попадает в него один раз,
     * а опустевшая — уходит. Просмотр свойств сам по себе ничего не создаёт.
     */
    const syncTweak = (tweak) => {
        if (!tweak) return;
        pruneElements(tweak);
        const index = tweaks.indexOf(tweak);
        if (isTweakActive(tweak)) {
            if (index < 0) tweaks.push(tweak);
        } else if (index >= 0) {
            tweaks.splice(index, 1);
        }
    };
    /**
     * Правка элемента для полей формы: объект существует всегда, но в черновик
     * уходит только после commit() — то есть после первого настоящего изменения.
     */
    const elementDraft = (tweak, elementName, type) => {
        tweak.elements = tweak.elements ?? {};
        const element = tweak.elements[elementName] ?? { type };
        if (type && !element.type) element.type = type;
        const commit = () => {
            tweak.elements[elementName] = element;
            syncTweak(tweak);
        };
        return { element, commit };
    };
    /** Правка окна для полей формы: та, что уже в черновике, или её заготовка. */
    const tweakDraft = (name) => {
        const tweak = tweakFor(name) ?? tweakDrafts.get(name) ?? blankTweak(name);
        tweakDrafts.set(name, tweak);
        return tweak;
    };

    // Выбор помним между перерисовками одного черновика; при переходе к другому — сбрасываем
    const draftKey = draft.kind + ":" + (draft.id ?? "") + ":" + (draft.params.mode ?? "");
    if (local.blizzardDraftKey !== draftKey) { local.blizzardDraftKey = draftKey; local.blizzardSelected = ""; local.blizzardElement = ""; }
    let selected = local.blizzardSelected || frames[0].name;
    let selectedElement = local.blizzardElement || "";
    const changed = () => onChange({ silent: true });

    const canvasHost = h("div", { class: "designer-canvas-host", tabindex: "0" });
    const listHost = h("div", {});
    const elementsHost = h("div", {});
    const propsHost = h("div", {});
    const banner = h("div", {});
    // remount вместо mount: щелчок по строке списка частей сам же его и перерисовывает,
    // и без сохранения прокрутки список уезжает в начало прямо под рукой.
    const refreshCanvas = () => remount(canvasHost, buildCanvas());
    const refreshList = () => remount(listHost, ...buildList());
    const refreshElements = () => remount(elementsHost, ...buildElements());
    const refreshProps = () => remount(propsHost, ...buildProps());
    const refreshAll = () => { refreshCanvas(); refreshList(); refreshElements(); refreshProps(); };
    const select = (name, element = "") => { selected = name; selectedElement = element; local.blizzardSelected = name; local.blizzardElement = element; refreshAll(); };
    const selectElement = (element) => { selectedElement = element; local.blizzardElement = element; refreshCanvas(); refreshElements(); refreshProps(); };
    // Перерисовка схемы не чаще раза в кадр — при перетаскивании частей окна.
    let canvasRefreshPending = false;
    const scheduleCanvasRefresh = () => {
        if (canvasRefreshPending) return;
        canvasRefreshPending = true;
        setTimeout(() => { canvasRefreshPending = false; refreshCanvas(); }, 16);
    };

    function currentScale() {
        if (local.scale > 0) return local.scale;
        const width = canvasHost.clientWidth || 700;
        return Math.max(0.3, Math.min(1, (width - 12) / SCREEN.width));
    }
    const treeOf = (name) => trees.byName.get(name) ?? null;
    // Раньше это была константа, и добавленное окно попадало в неё только после
    // перезахода в редактор: до тех пор оно рисовалось дважды — само и внутри родителя.
    const skipNamesNow = () => new Set(frames.map((frame) => frame.name));
    /** Прямоугольники последней отрисовки (корни и все именованные части) — для перетаскивания. */
    let lastRects = null;

    /**
     * Прямоугольник корня штатного окна (без учёта масштаба): по правке «переместить»,
     * иначе по якорям из XML (к экрану или к родительскому окну), иначе по встроенным данным.
     */
    function rootRect(frame, tweak, rects) {
        const tree = treeOf(frame.name);
        const size = tree?.size?.x && tree?.size?.y ? [tree.size.x, tree.size.y] : frame.size ?? [100, 50];
        const [width, height] = size;
        if (tweak?.move) {
            const point = tweak.point || "TOPLEFT";
            return { rect: anchorRect({ width, height, anchor: { point, relativeTo: "parent", relativePoint: point, x: Number(tweak.x) || 0, y: Number(tweak.y) || 0 } }, SCREEN_RECT, {}), point, tree };
        }
        if (tree && Array.isArray(tree.anchors) && tree.anchors.length) {
            const parentName = String(tree.parentName || "UIParent");
            const parentRect = parentName.toLowerCase() === "uiparent" ? SCREEN_RECT : rects.get(parentName.toLowerCase()) ?? null;
            const anchorsKnown = tree.anchors.every((anchor) => !anchor.relativeTo || /^(uiparent|\$parent)$/i.test(anchor.relativeTo) || rects.has(String(anchor.relativeTo).toLowerCase()));
            if (parentRect && anchorsKnown) {
                const rect = solveRect({ ...tree, size: { x: width, y: height } }, parentRect, rects, { size: { x: width, y: height }, allowUnanchored: true });
                if (rect && rect.width > 0 && rect.height > 0) return { rect, point: tree.anchors[0]?.point ?? "TOPLEFT", tree };
            }
        }
        const point = frame.point || "TOPLEFT";
        return { rect: anchorRect({ width, height, anchor: { point, relativeTo: "parent", relativePoint: point, x: frame.x, y: frame.y } }, SCREEN_RECT, {}), point, tree };
    }

    function buildCanvas() {
        const scale = currentScale();
        const screen = h("div", { class: "ui-screen blz-screen", style: { position: "relative", width: `${SCREEN.width}px`, height: `${SCREEN.height}px`, transform: `scale(${scale})`, transformOrigin: "0 0" }, onMouseDown: (event) => { if (event.target === screen) selectElement(""); } });
        const rects = new Map();
        for (const aux of AUX_FRAMES) {
            const tree = treeOf(aux);
            if (!tree?.anchors?.length) continue;
            const rect = solveRect(tree, SCREEN_RECT, rects, { size: tree.size ?? { x: 1, y: 1 }, allowUnanchored: true });
            if (rect) rects.set(aux.toLowerCase(), rect);
        }
        for (const frame of frames) {
            const tweak = tweakFor(frame.name);
            const { rect, point, tree } = rootRect(frame, tweak, rects);
            rects.set(frame.name.toLowerCase(), rect);
            // Окна по требованию (меню Esc, окно персонажа) на схеме показываем только
            // выбранными: иначе они закрыли бы собой весь HUD.
            if (frame.onDemand && frame.name !== selected) continue;
            const active = isTweakActive(tweak);
            const frameScale = numberOr(tweak?.scale, 1) > 0 ? numberOr(tweak?.scale, 1) : 1;
            const origin = pointOffset(point, rect.width, rect.height);
            const parentTweak = tree?.parentName ? tweakFor(frames.find((entry) => entry.name.toLowerCase() === String(tree.parentName).toLowerCase())?.name ?? "") : null;
            const hidden = Boolean(tweak?.hide || parentTweak?.hide);
            const style = { position: "absolute", left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.width}px`, height: `${rect.height}px`, opacity: hidden ? 0.3 : Math.max(0.25, numberOr(tweak?.alpha, 1)) };
            if (frameScale !== 1) { style.transform = `scale(${frameScale})`; style.transformOrigin = `${origin.x}px ${origin.y}px`; }
            const node = h("div", {
                class: `uiw blz ${tree ? "blz-real" : "blz-box"} ${frame.name === selected ? "selected" : ""} ${hidden ? "blz-hidden" : ""} ${active ? "blz-active" : ""}`,
                dataset: { id: frame.name },
                title: `${frame.label} (${frame.name})`,
                style,
                onMouseDown: (event) => {
                    if (event.button !== 0) return;
                    event.stopPropagation();
                    canvasHost.focus({ preventScroll: true });
                    // Свои элементы тащатся обычным перетаскиванием: они наши, двигать их
                    // естественнее, чем всё окно под ними.
                    const ownNode = event.target.closest("[data-own]");
                    if (ownNode && node.contains(ownNode)) {
                        const addition = additionsOf(tweakFor(frame.name)).find((item) => item.id === ownNode.dataset.own);
                        if (addition) {
                            if (selected !== frame.name) select(frame.name, `own:${addition.id}`);
                            else selectElement(`own:${addition.id}`);
                            startAdditionDrag(frame, addition, event, scale * frameScale);
                            return;
                        }
                    }
                    const elementNode = event.target.closest("[data-el]");
                    const elementName = elementNode && node.contains(elementNode) ? elementNode.dataset.el : "";
                    const elementType = elementNode?.dataset.elType || "";
                    if (selected !== frame.name) select(frame.name);
                    if (event.altKey && elementName) startElementDrag(frame, elementName, elementType, event, scale * frameScale);
                    else startDrag(frame, event, scale, elementName);
                },
            });
            if (tree) {
                node.append(renderBlizzardTree(tree, { rect, rects, elements: tweak?.elements ?? null, selectedElement: frame.name === selected ? selectedElement : "", barTexture: tweak?.barTexture ?? "", barNames: frame.bars ?? [], templates: trees.templates, skipNames: new Set([...skipNamesNow()].filter((name) => name !== frame.name)) }));
            }
            // Свои элементы рисуем поверх дерева: их якоря могут ссылаться на любую его часть,
            // а прямоугольники частей renderBlizzardTree уже сложил в rects.
            for (const addition of additionsOf(tweak)) {
                const dom = additionDom(addition, rect, rects, frame.name === selected);
                if (dom) node.append(dom);
            }
            node.append(h("div", { class: "blz-label" }, frame.label));
            screen.append(node);
        }
        lastRects = rects;
        const frameStyle = { width: `${SCREEN.width * scale}px`, height: `${SCREEN.height * scale}px` };
        if (local.background) Object.assign(frameStyle, { backgroundImage: `url("${local.background}")`, backgroundSize: "100% 100%" });
        return h("div", { class: "designer-canvas-scroll", dataset: { scrollKey: "blizzard-canvas" } }, h("div", { class: "designer-canvas-frame", style: frameStyle }, screen));
    }

    function startDrag(frame, event, scale, elementName) {
        event.preventDefault();
        const rectAtStart = rootRect(frame, tweakFor(frame.name), lastRects ?? collectRects()).rect;
        const start = { x: event.clientX, y: event.clientY };
        // Пока тащим — двигаем только сам узел окна: полная перерисовка схемы
        // (деревья FrameXML всех окон) на каждом mousemove заметно тормозит.
        const node = canvasHost.querySelector(`.uiw.blz[data-id="${frame.name}"]`);
        let moved = false;
        const onMove = (move) => {
            const dx = Math.round((move.clientX - start.x) / scale);
            const dy = Math.round((move.clientY - start.y) / scale);
            if (!moved && Math.abs(dx) < 2 && Math.abs(dy) < 2) return;
            moved = true;
            const tweak = tweakDraft(frame.name);
            // Перетаскивание переводит якорь в TOPLEFT относительно экрана
            tweak.move = true;
            tweak.point = "TOPLEFT";
            tweak.x = Math.round(rectAtStart.x + dx);
            tweak.y = -Math.round(rectAtStart.y + dy);
            syncTweak(tweak);
            if (node) {
                node.style.left = `${tweak.x}px`;
                node.style.top = `${-tweak.y}px`;
            } else {
                scheduleCanvasRefresh();
            }
        };
        const onUp = () => {
            document.removeEventListener("mousemove", onMove);
            document.removeEventListener("mouseup", onUp);
            // Окна, привязанные к этому, пересчитываются одной перерисовкой в конце.
            if (moved) { refreshCanvas(); refreshList(); refreshProps(); changed(); }
            else if ((elementName || "") !== selectedElement) selectElement(elementName || "");
        };
        document.addEventListener("mousemove", onMove);
        document.addEventListener("mouseup", onUp);
    }

    /** Alt+перетаскивание элемента: сдвиг dx/dy (в единицах интерфейса, y вверх). */
    function startElementDrag(frame, elementName, elementType, event, scale) {
        event.preventDefault();
        const tree = treeOf(frame.name);
        const found = findTreeNode(tree, elementName);
        const type = found?.kind === "texture" ? "Texture" : found?.kind === "text" ? "FontString" : found?.kind === "button-normal" ? found.owner?.type ?? "Button" : found?.node?.type ?? elementType;
        const targetName = found?.kind === "button-normal" ? found.owner?.name ?? elementName : elementName;
        const start = { x: event.clientX, y: event.clientY };
        // Правку заводим заранее, но в черновик она уходит только с первым сдвигом.
        const { element, commit } = elementDraft(tweakDraft(frame.name), targetName, type);
        if (!Array.isArray(element.anchors) || !element.anchors.length) element.anchors = anchorsSnapshot(found?.kind === "button-normal" ? found.owner : found?.node);
        const base = { dx: numberOr(element.dx, 0), dy: numberOr(element.dy, 0) };
        let moved = false;
        const onMove = (move) => {
            const dx = Math.round((move.clientX - start.x) / scale);
            const dy = Math.round((move.clientY - start.y) / scale);
            if (!moved && Math.abs(dx) < 2 && Math.abs(dy) < 2) return;
            moved = true;
            element.dx = base.dx + dx;
            element.dy = base.dy - dy;
            commit();
            scheduleCanvasRefresh();
        };
        const onUp = () => {
            document.removeEventListener("mousemove", onMove);
            document.removeEventListener("mouseup", onUp);
            if (moved) { selectedElement = targetName; local.blizzardElement = targetName; refreshAll(); changed(); }
        };
        document.addEventListener("mousemove", onMove);
        document.addEventListener("mouseup", onUp);
    }

    /** Прямоугольник своего элемента: якорь к части окна (по её имени) или к самому окну. */
    function additionRect(addition, frameRect, rects) {
        const anchor = addition.anchor ?? {};
        const targetName = String(anchor.relativeTo || "").toLowerCase();
        const target = (targetName && rects.get(targetName)) || frameRect;
        return anchorRect({
            width: Math.max(1, numberOr(addition.width, 0)),
            height: Math.max(1, numberOr(addition.height, 0)),
            anchor: { point: anchor.point || "CENTER", relativeTo: "parent", relativePoint: anchor.relativePoint || anchor.point || "CENTER", x: numberOr(anchor.x, 0), y: numberOr(anchor.y, 0) },
        }, target, {});
    }

    /** Свой элемент на схеме: та же текстура/надпись, что получится в игре. */
    function additionDom(addition, frameRect, rects, frameSelected) {
        const rect = additionRect(addition, frameRect, rects);
        const chosen = frameSelected && selectedElement === `own:${addition.id}`;
        const fill = { position: "absolute", left: "0", top: "0", width: `${rect.width}px`, height: `${rect.height}px`, display: "flex", alignItems: "center", justifyContent: "center", pointerEvents: "none" };
        const node = h("div", {
            class: `blz-own ${chosen ? "blz-el-selected" : ""}`,
            dataset: { own: addition.id },
            title: `${addition.label || addition.id} — свой элемент (перетащите, чтобы сдвинуть)`,
            style: { position: "absolute", left: `${rect.x - frameRect.x}px`, top: `${rect.y - frameRect.y}px`, width: `${rect.width}px`, height: `${rect.height}px`, opacity: String(numberOr(addition.alpha, 1)) },
        });
        const texture = addition.type === "Texture" ? addition.texture : addition.textures?.normal;
        const coords = addition.type === "Texture" && Array.isArray(addition.texCoords) && addition.texCoords.length === 4 ? addition.texCoords : null;
        if (addition.type === "FontString") {
            node.append(h("div", { style: { ...textStyle(fontPreview(addition.font), null), ...fill } }, addition.text?.ru || "надпись"));
            return node;
        }
        const dom = texture ? textureDom(texture, coords, rect.width, rect.height, { color: addition.color }) : null;
        if (dom) node.append(dom);
        else node.append(h("div", { class: "blz-own-empty", style: fill }, BLIZZARD_ADDITION_TYPES[addition.type]?.icon ?? "🔘"));
        if (addition.type === "Button" && addition.text?.ru) node.append(h("div", { style: { ...textStyle(fontPreview("GameFontNormal"), null), ...fill } }, addition.text.ru));
        return node;
    }

    /** Перетаскивание своего элемента: меняет смещение якоря (y вверх, как в клиенте). */
    function startAdditionDrag(frame, addition, event, scale) {
        event.preventDefault();
        if (!addition.anchor) addition.anchor = { point: "CENTER", relativeTo: "", relativePoint: "CENTER", x: 0, y: 0 };
        const anchor = addition.anchor;
        const tweak = tweakDraft(frame.name);
        const start = { x: event.clientX, y: event.clientY, ax: numberOr(anchor.x, 0), ay: numberOr(anchor.y, 0) };
        let moved = false;
        const onMove = (move) => {
            const dx = Math.round((move.clientX - start.x) / scale);
            const dy = Math.round((move.clientY - start.y) / scale);
            if (!moved && Math.abs(dx) < 2 && Math.abs(dy) < 2) return;
            moved = true;
            anchor.x = start.ax + dx;
            anchor.y = start.ay - dy;
            syncTweak(tweak);
            scheduleCanvasRefresh();
        };
        const onUp = () => {
            document.removeEventListener("mousemove", onMove);
            document.removeEventListener("mouseup", onUp);
            if (moved) { refreshAll(); changed(); }
        };
        document.addEventListener("mousemove", onMove);
        document.addEventListener("mouseup", onUp);
    }

    /** Прямоугольники всех корней (для расчёта относительных якорей при перетаскивании). */
    function collectRects() {
        const rects = new Map();
        for (const frame of frames) {
            const { rect } = rootRect(frame, tweakFor(frame.name), rects);
            rects.set(frame.name.toLowerCase(), rect);
        }
        return rects;
    }

    /** Каталог всех окон клиента: грузится один раз за сессию, по первому «Добавить окно». */
    const frameCatalog = { loaded: false, items: [] };

    /**
     * Выбор любого окна клиента.
     *
     * Имена окон приходят из клиента, поэтому в разметке идут через plain(): h() прогоняет
     * строки через словарь, и окно с именем вроде «Все» подменилось бы переводом.
     */
    const pickFrame = async () => {
        if (!frameCatalog.loaded) {
            try {
                const answer = await api.frameXmlFrames();
                frameCatalog.items = (answer.items ?? []).filter((entry) => entry.name && !BLIZZARD_FRAME_BLOCK.has(entry.name));
                frameCatalog.loaded = true;
            } catch (error) {
                toast(error.message, "bad");
                return;
            }
        }
        const chosen = await modal({
            title: "Окно клиента",
            width: "min(720px, 96vw)",
            body: (close) => {
                const search = h("input", { type: "text", placeholder: "Поиск: merchant, bank, quest…" });
                const list = h("div", { class: "result-list", style: { maxHeight: "56vh", overflowY: "auto", marginTop: "8px" } });
                const draw = () => {
                    const query = search.value.trim().toLowerCase();
                    const taken = new Set(frames.map((frame) => frame.name.toLowerCase()));
                    const found = frameCatalog.items.filter(
                        (entry) => !query || entry.name.toLowerCase().includes(query) || String(entry.addon || "").toLowerCase().includes(query),
                    );
                    if (found.length === 0) {
                        mount(list, h("div", { class: "muted small" }, "Ничего не найдено"));
                        return;
                    }
                    mount(
                        list,
                        ...found.slice(0, 200).map((entry) => {
                            const already = taken.has(entry.name.toLowerCase());
                            const size = entry.size?.x && entry.size?.y
                                ? `${Math.round(entry.size.x)}×${Math.round(entry.size.y)}`
                                : entry.setAllPoints
                                  ? "во весь экран"
                                  : "размер не указан";
                            return h(
                                "div",
                                {
                                    class: "result-row",
                                    onClick: () => {
                                        if (already) {
                                            select(entry.name);
                                            close(null);
                                            return;
                                        }
                                        close(entry);
                                    },
                                },
                                plain("div", { class: "grow" }, entry.name),
                                h("div", { class: "muted small" }, already ? "уже в списке" : `${size}${entry.addon ? " · подгружаемое" : ""}`),
                            );
                        }),
                        found.length > 200 ? h("div", { class: "muted small" }, t("Показано 200 из {1} — уточните запрос.", { 1: found.length })) : null,
                    );
                };
                search.addEventListener("input", debounce(draw, 160));
                draw();
                return h(
                    "div",
                    {},
                    h("div", { class: "hint" }, "Любое верхнеуровневое окно клиента: торговец, банк, почта, журнал заданий. Добавленное окно рисуется на схеме только когда выбрано."),
                    search,
                    list,
                );
            },
            footer: (close) => [h("button", { class: "btn", onClick: () => close(null) }, "Отмена")],
        });
        if (chosen) addFrame(chosen);
    };

    /** Добавляет окно клиента в список редактора и в черновик — чтобы выбор не потерялся. */
    const addFrame = (entry) => {
        // Размер и якорь берём из XML клиента тем же правилом, каким уточняются зашитые окна.
        const size = entry.size?.x > 0 && entry.size?.y > 0 ? [Math.round(entry.size.x), Math.round(entry.size.y)] : entry.setAllPoints ? [SCREEN.width, SCREEN.height] : null;
        const parentIsScreen = !entry.parent || entry.parent.toLowerCase() === "uiparent";
        const anchor = parentIsScreen
            ? (entry.anchors ?? []).find((item) => item.point && (!item.relativeTo || item.relativeTo === "UIParent" || item.relativeTo === "$parent"))
            : null;
        draft.params.frames.push({
            name: entry.name,
            label: entry.name,
            size: size ?? [200, 100],
            unknownSize: !size,
            point: anchor?.point ?? "CENTER",
            x: Number(anchor?.x) || 0,
            y: Number(anchor?.y) || 0,
            onDemand: true,
            addon: entry.addon || "",
        });
        rebuildFrames();
        changed();
        select(entry.name);
        // Вид окна приезжает отдельным запросом: до него окно рисуется простым боксом.
        loadTrees([entry.name]).then(() => refreshAll());
    };

    /** Убирает добавленное окно вместе с его правками. */
    const removeFrame = async (frame) => {
        const ok = await confirmDialog(t("Убрать окно «{1}» из списка?", { 1: frame.name }), "Правки этого окна тоже уйдут из черновика.", "Убрать");
        if (!ok) return;
        draft.params.frames = draft.params.frames.filter((raw) => String(raw.name) !== frame.name);
        const at = tweaks.findIndex((tweak) => tweak.name === frame.name);
        if (at >= 0) tweaks.splice(at, 1);
        // Заготовка правки живёт отдельно от черновика: без этого повторное добавление
        // окна воскресило бы старые значения, которых уже нигде не видно.
        tweakDrafts.delete(frame.name);
        rebuildFrames();
        changed();
        select(selected === frame.name ? frames[0].name : selected);
    };

    function buildList() {
        const groups = [...new Set(frames.map((frame) => frame.group))];
        return [
            ...groups.map((group) =>
                h("div", {},
                    h("div", { class: "section-title" }, group),
                    ...frames.filter((frame) => frame.group === group).map((frame) => {
                        const tweak = tweakFor(frame.name);
                        return h("div", { class: `designer-tree-row ${frame.name === selected ? "active" : ""}`, onClick: () => select(frame.name), title: frame.name },
                            h("span", { class: "designer-tree-icon" }, tweak?.hide ? "🚫" : isTweakActive(tweak) ? "✎" : "•"),
                            // Подписи зашитых окон переводятся, имена клиента — нет.
                            frame.custom ? plain("span", { class: "grow" }, frame.label) : h("span", { class: "grow" }, frame.label),
                            frame.custom
                                ? h("button", {
                                      class: "btn small ghost",
                                      title: "Убрать окно из списка",
                                      onClick: (event) => { event.stopPropagation(); removeFrame(frame); },
                                  }, "🗑")
                                : null);
                    }),
                ),
            ),
            h("button", { class: "btn small", style: { marginTop: "8px", width: "100%" }, onClick: () => pickFrame() }, "✚ Добавить окно клиента…"),
        ];
    }

    /** Добавить свой элемент по рецепту и сразу выбрать его. */
    function addAddition(frame, presetValue) {
        const tweak = tweakDraft(frame.name);
        tweak.additions = additionsOf(tweak);
        const addition = newAddition(tweak.additions, presetValue);
        // Рецепт ссылается на части окна из FrameXML: если их в этой сборке клиента нет,
        // молча получилась бы кнопка в никуда — цепляем к самому окну.
        const tree = treeOf(frame.name);
        if (tree) {
            if (addition.anchor?.relativeTo && !findTreeNode(tree, addition.anchor.relativeTo)) addition.anchor.relativeTo = "";
            if (addition.parent && !findTreeNode(tree, addition.parent)) addition.parent = "";
        }
        tweak.additions.push(addition);
        syncTweak(tweak);
        select(frame.name, `own:${addition.id}`);
        changed();
    }

    function removeAddition(frame, addition) {
        const tweak = tweakFor(frame.name) ?? tweakDraft(frame.name);
        const list = additionsOf(tweak);
        const index = list.indexOf(addition);
        if (index >= 0) list.splice(index, 1);
        if (selectedElement === `own:${addition.id}`) { selectedElement = ""; local.blizzardElement = ""; }
        syncTweak(tweak);
        refreshAll();
        changed();
    }

    /** Кнопки-рецепты: подходящие этому окну идут первыми. */
    function additionButtons(frame) {
        const presets = [...BLIZZARD_ADDITION_PRESETS].sort((a, b) => Number(b.frames?.includes(frame.name) ?? false) - Number(a.frames?.includes(frame.name) ?? false));
        return h("div", { class: "chip-row" }, ...presets.map((preset) => h("button", {
            class: "chip",
            title: preset.hint,
            onClick: () => addAddition(frame, preset.value),
        }, "✚ ", preset.label)));
    }

    /** Список своих элементов окна — он есть даже там, где дерева FrameXML нет. */
    function buildOwnList(frame) {
        const additions = additionsOf(tweakFor(frame.name));
        return [
            h("div", { class: "section-title" }, `Свои элементы (${additions.length})`),
            ...additions.map((addition) => h("div", {
                class: `designer-tree-row ${selectedElement === `own:${addition.id}` ? "active" : ""}`,
                title: `${addition.label || addition.id} · ${BLIZZARD_ADDITION_TYPES[addition.type]?.label ?? addition.type}`,
                onClick: () => selectElement(`own:${addition.id}`),
            },
                h("span", { class: "designer-tree-icon" }, BLIZZARD_ADDITION_TYPES[addition.type]?.icon ?? "✚"),
                h("span", { class: "grow blz-row-active" }, addition.label || addition.id),
                h("button", { class: "btn small ghost blz-eye", title: "Удалить", onClick: (event) => { event.stopPropagation(); removeAddition(frame, addition); } }, "🗑"))),
            additionButtons(frame),
        ];
    }

    /** Список элементов выбранного окна: имя, тип, правки; клик — выбрать. */
    function buildElements() {
        const frame = frameFor(selected);
        const tree = treeOf(frame.name);
        const own = buildOwnList(frame);
        const head = h("div", { class: "section-title" }, `Части окна: ${frame.label}`);
        if (!tree) {
            if (trees.state === "missing") return [...own, head, h("div", { class: "small muted" }, "Исходники FrameXML не распакованы — состав окна неизвестен. Распакуйте их кнопкой над схемой.")];
            if (trees.state === "loading" || trees.state === "extracting") return [...own, head, h("div", { class: "small muted" }, "Загружаем дерево окна…")];
            return [...own, head, h("div", { class: "small muted" }, "Для этого окна нет данных FrameXML.")];
        }
        const tweak = tweakFor(frame.name);
        const filter = h("input", { type: "text", placeholder: "фильтр: имя или «сумк», «микро»…", value: local.blizzardFilter ?? "", class: "small" });
        const onlyChanged = h("input", { type: "checkbox", checked: Boolean(local.blizzardOnlyChanged) });
        const rows = h("div", { class: "blz-elements", dataset: { scrollKey: "blz-elements" } });
        const draw = () => {
            const query = filter.value.trim().toLowerCase();
            const items = listTreeElements(tree).filter((item) => {
                const element = tweak?.elements?.[item.kind === "button-normal" ? item.owner : item.name];
                if (local.blizzardOnlyChanged && !isElementActive(element)) return false;
                if (!query) return true;
                // Ищем и по английскому имени из FrameXML, и по русской подписи студии
                return item.name.toLowerCase().includes(query) || blizzardElementLabel(item.name).toLowerCase().includes(query);
            });
            mount(rows,
                h("div", { class: `designer-tree-row ${!selectedElement ? "active" : ""}`, onClick: () => selectElement("") }, h("span", { class: "designer-tree-icon" }, "🧩"), h("span", { class: "grow" }, h("b", {}, "Само окно"), h("span", { class: "small muted" }, ` ${frame.name}`))),
                ...items.map((item) => {
                    const element = tweak?.elements?.[item.kind === "button-normal" ? item.owner : item.name];
                    const active = isElementActive(element);
                    const hiddenByXml = item.hidden && !hintVisible({ name: item.name, hidden: item.hidden });
                    const short = item.name.startsWith(frame.name) && item.name.length > frame.name.length ? `…${item.name.slice(frame.name.length)}` : item.name;
                    const label = blizzardElementLabel(item.name);
                    const eye = h("button", { class: "btn small ghost blz-eye", title: element?.hide ? "Показать" : "Скрыть в игре", onClick: (event) => { event.stopPropagation(); const target = elementDraft(tweakDraft(frame.name), item.kind === "button-normal" ? item.owner : item.name, item.type); target.element.hide = !target.element.hide; target.commit(); refreshCanvas(); refreshElements(); refreshProps(); changed(); } }, element?.hide ? "🚫" : "👁");
                    return h("div", {
                        class: `designer-tree-row ${selectedElement === item.name ? "active" : ""} ${hiddenByXml ? "blz-xml-hidden" : ""}`,
                        style: { paddingLeft: `${6 + item.depth * 10}px` },
                        title: `${item.name} · ${item.type}${item.file ? ` · ${item.file}` : ""}${hiddenByXml ? " · " + t("скрыт в XML (показывает Lua)") : ""}`,
                        onClick: () => selectElement(item.name),
                    }, h("span", { class: "designer-tree-icon" }, TYPE_ICON[item.type] ?? "▫"),
                        h("span", { class: `grow ${active ? "blz-row-active" : ""}` }, label || short, label ? h("span", { class: "small muted" }, ` ${short}`) : null),
                        eye);
                }));
        };
        filter.addEventListener("input", () => { local.blizzardFilter = filter.value; draw(); });
        onlyChanged.addEventListener("change", () => { local.blizzardOnlyChanged = onlyChanged.checked; draw(); });
        draw();
        return [...own, head, filter, h("label", { class: "designer-check small" }, onlyChanged, " только изменённые"), rows,
            h("div", { class: "hint" }, "Клик по части окна на схеме тоже выбирает её. Свои элементы тащатся мышью, штатные — Alt+перетаскивание, всё окно — обычное перетаскивание.")];
    }

    const field = (label, control, hint) => h("div", { class: "field designer-field" }, h("label", { class: "title" }, label), control, hint ? h("div", { class: "hint" }, hint) : null);

    /** Цвет [r,g,b,a] с возможностью «как есть» (undefined). */
    function colorField(object, key, { after } = {}) {
        const holder = h("div", { style: { display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" } });
        const draw = () => {
            const value = Array.isArray(object[key]) && object[key].length >= 3 ? object[key] : null;
            if (!value) {
                mount(holder, h("span", { class: "small muted" }, "как в игре"), h("button", { class: "btn small", onClick: () => { object[key] = [1, 1, 1, 1]; draw(); after?.(); } }, "Задать цвет"));
                return;
            }
            const toHex = () => `#${[0, 1, 2].map((index) => Math.round(Math.min(1, Math.max(0, Number(value[index]) || 0)) * 255).toString(16).padStart(2, "0")).join("")}`;
            const swatch = h("input", { type: "color", value: toHex(), style: { width: "42px", padding: "0", height: "28px" } });
            const alpha = h("input", { type: "number", value: value[3] ?? 1, min: "0", max: "1", step: "0.05", style: { width: "70px" }, title: "Прозрачность 0..1" });
            swatch.addEventListener("input", () => {
                const hex = swatch.value.slice(1);
                value[0] = Math.round((parseInt(hex.slice(0, 2), 16) / 255) * 1000) / 1000;
                value[1] = Math.round((parseInt(hex.slice(2, 4), 16) / 255) * 1000) / 1000;
                value[2] = Math.round((parseInt(hex.slice(4, 6), 16) / 255) * 1000) / 1000;
                after?.();
            });
            alpha.addEventListener("input", () => { value[3] = alpha.value === "" ? 1 : Math.min(1, Math.max(0, Number(alpha.value))); after?.(); });
            mount(holder, swatch, h("span", { class: "small muted" }, "прозр."), alpha, h("button", { class: "btn small ghost", title: "Как в игре", onClick: () => { delete object[key]; draw(); after?.(); } }, "×"));
        };
        draw();
        return holder;
    }

    /** Текстура: из клиента / иконка / путь вручную / очистить. */
    function textureField(object, key, { after, allowIcons = true } = {}) {
        const caption = h("input", { type: "text", value: object[key] ?? "", placeholder: "как в игре", class: "grow", style: { minWidth: "120px" } });
        caption.addEventListener("change", () => { object[key] = caption.value.trim(); after?.(); });
        return h("div", { class: "picker-value", style: { flexWrap: "wrap" } }, caption,
            h("button", { class: "btn small", onClick: async () => { const picked = await pickTexture(object[key]); if (picked === undefined) return; object[key] = picked; caption.value = picked; after?.(); } }, "Из клиента…"),
            allowIcons ? h("button", { class: "btn small", onClick: async () => { const picked = await pickIcon(String(object[key] ?? "").replace(/^.*\\/, "")); if (!picked) return; object[key] = `Interface\\Icons\\${picked}`; caption.value = object[key]; after?.(); } }, "Иконка…") : null,
            object[key] ? h("button", { class: "btn small ghost", title: "Как в игре", onClick: () => { object[key] = ""; caption.value = ""; after?.(); } }, "×") : null);
    }

    function numberField(object, key, { min, max, step = 1, placeholder = "как есть", after } = {}) {
        const input = h("input", { type: "number", value: object[key] ?? "", step: String(step), min: min !== undefined ? String(min) : undefined, max: max !== undefined ? String(max) : undefined, placeholder });
        input.addEventListener("input", () => { object[key] = input.value === "" ? undefined : Number(input.value); if (object[key] === undefined) delete object[key]; after?.(); });
        return input;
    }

    function textField(object, key, { placeholder = "", after } = {}) {
        const input = h("input", { type: "text", value: object[key] ?? "", placeholder });
        input.addEventListener("input", () => { object[key] = input.value; after?.(); });
        return input;
    }

    /** Двуязычная подпись {ru, en}: без английского везде показывается русский. */
    function locFields(object, key, { after } = {}) {
        object[key] = object[key] && typeof object[key] === "object" ? object[key] : { ru: String(object[key] ?? ""), en: "" };
        const value = object[key];
        const ru = h("input", { type: "text", value: value.ru ?? "", placeholder: "по-русски" });
        const en = h("input", { type: "text", value: value.en ?? "", placeholder: "English (необязательно)" });
        ru.addEventListener("input", () => { value.ru = ru.value; after?.(); });
        en.addEventListener("input", () => { value.en = en.value; after?.(); });
        return h("div", { class: "field-row" }, ru, en);
    }

    function selectField(object, key, options, { after } = {}) {
        const select = h("select", {}, ...options.map((option) => h("option", { value: option.value, selected: String(object[key] ?? "") === String(option.value) }, option.label)));
        select.addEventListener("change", () => { object[key] = select.value; after?.(); });
        return select;
    }

    const anchorOptions = () => ANCHOR_POINTS.map((point) => ({ value: point, label: ANCHOR_RU[point] }));

    /** Части окна для выбора опоры/родителя: с русской подписью, где она есть. */
    function elementOptions(frame, { framesOnly = false } = {}) {
        const tree = treeOf(frame.name);
        const items = (tree ? listTreeElements(tree) : []).filter((item) => (framesOnly ? item.kind === "frame" : item.kind !== "button-normal"));
        return [
            { value: "", label: `Само окно (${frame.name})` },
            ...items.map((item) => {
                const label = blizzardElementLabel(item.name);
                return { value: item.name, label: label ? `${label} · ${item.name}` : item.name };
            }),
        ];
    }

    function buildProps() {
        const frame = frameFor(selected);
        // Просмотр свойств ничего не создаёт: правка уходит в черновик из syncTweak
        // после первого настоящего изменения.
        const tweak = tweakDraft(frame.name);
        const tree = treeOf(frame.name);
        if (String(selectedElement).startsWith("own:")) {
            const addition = additionsOf(tweakFor(frame.name)).find((item) => `own:${item.id}` === selectedElement);
            if (addition) return additionProps(frame, tweak, addition);
        }
        const found = selectedElement ? findTreeNode(tree, selectedElement) : null;
        if (selectedElement && found) return elementProps(frame, tweak, found);
        const blocks = [
            h(
                "div",
                { class: "designer-props-head" },
                // Подпись добавленного окна — имя из клиента: переводить его нельзя.
                frame.custom ? plain("b", {}, frame.label) : h("b", {}, frame.label),
                h("div", { class: "muted small" }, `${frame.name} · по умолчанию ${frame.point} ${frame.x}, ${frame.y}, ${frame.size[0]}×${frame.size[1]}`),
            ),
        ];
        if (frame.custom) {
            // Название нужно только человеку: в списке слева сотня окон, и «MerchantFrame»
            // среди них ищется хуже, чем «Торговец».
            const label = h("input", { type: "text", value: frame.raw?.label ?? frame.name, placeholder: frame.name });
            label.addEventListener("change", () => {
                if (!frame.raw) return;
                frame.raw.label = label.value.trim() || frame.name;
                rebuildFrames();
                refreshList();
                refreshProps();
                changed();
            });
            blocks.push(h("div", { class: "field" }, h("label", { class: "title" }, "Название в списке (только в студии)"), label));
            if (frame.unknownSize) {
                blocks.push(h("div", { class: "hint" }, "У этого окна в XML клиента нет размера — на схеме оно показано условным прямоугольником. Правки положения и видимости работают, а размер уточните в игре."));
            }
            if (frame.addon) {
                blocks.push(h("div", { class: "hint" }, t("Окно живёт в аддоне {1}, который клиент грузит по требованию: студия применит правки после его загрузки, а не при входе в мир.", { 1: frame.addon })));
            }
        }
        if (frame.onDemand) blocks.push(h("div", { class: "hint" }, "Окно открывается по действию игрока, поэтому на схеме оно видно только пока выбрано. Правки и свои элементы для него делаются так же, как для остальных."));
        // Флажок перерисовывает всю панель, поэтому помечаем его ключом фокуса —
        // иначе после щелчка курсор уезжает, и следующий пробел уходит в пустоту.
        const check = (key, label, after) => {
            const input = h("input", { type: "checkbox", checked: Boolean(tweak[key]), dataset: { focusKey: `tweak:${key}` } });
            input.addEventListener("change", () => { tweak[key] = input.checked; after?.(); syncTweak(tweak); refreshAll(); changed(); });
            return h("label", { class: "designer-check" }, input, " ", label);
        };
        const numberInput = (key, { min, max, step = 1 } = {}) => {
            const input = h("input", { type: "number", value: tweak[key] ?? 0, step: String(step), min: min !== undefined ? String(min) : undefined, max: max !== undefined ? String(max) : undefined });
            input.addEventListener("input", () => { tweak[key] = input.value === "" ? 0 : Number(input.value); syncTweak(tweak); refreshCanvas(); refreshList(); changed(); });
            return input;
        };
        blocks.push(check("hide", "Скрыть совсем"));
        if (!tweak.hide) {
            blocks.push(check("move", "Переместить (перетащите на схеме или задайте ниже)"));
            if (tweak.move) {
                const pointSelect = h("select", {}, ...ANCHOR_POINTS.map((point) => h("option", { value: point, selected: (tweak.point || "TOPLEFT") === point }, ANCHOR_RU[point])));
                pointSelect.addEventListener("change", () => { tweak.point = pointSelect.value; syncTweak(tweak); refreshCanvas(); changed(); });
                blocks.push(field("Точка привязки к экрану", pointSelect));
                blocks.push(h("div", { class: "field-row" }, field("Смещение X", numberInput("x")), field("Смещение Y (вверх +)", numberInput("y"))));
            }
            blocks.push(h("div", { class: "field-row" }, field("Масштаб", numberInput("scale", { min: 0.3, max: 3, step: 0.05 })), field("Прозрачность (0–1)", numberInput("alpha", { min: 0, max: 1, step: 0.05 }))));
            const sizeNumber = (key) => {
                const input = h("input", { type: "number", value: tweak[key] ?? "", min: "0", placeholder: `как в игре (${key === "width" ? frame.size[0] : frame.size[1]})` });
                input.addEventListener("input", () => { tweak[key] = input.value === "" ? undefined : Number(input.value); if (tweak[key] === undefined) delete tweak[key]; syncTweak(tweak); refreshCanvas(); refreshList(); changed(); });
                return input;
            };
            blocks.push(h("div", { class: "section-title" }, "Размер окна"));
            blocks.push(h("div", { class: "field-row" }, field("Ширина", sizeNumber("width")), field("Высота", sizeNumber("height"))));
            blocks.push(h("div", { class: "hint" }, "SetWidth/SetHeight самого окна. Заднику это размера не добавит: фон — отдельная текстура внутри окна, её тянут в «частях окна» или добавляют своим куском (✚ «Кусок задника панели»). Панели, которые клиент перекладывает сам (главная панель действий), могут вернуть свой размер — тогда надёжнее свои элементы."));
            if (frame.bars?.length) {
                const caption = h("div", { class: "grow small" }, tweak.barTexture || "стандартная");
                blocks.push(field("Текстура полос здоровья/маны", h("div", { class: "picker-value" }, caption,
                    h("button", { class: "btn small", onClick: async () => { const picked = await pickTexture(tweak.barTexture); if (picked === undefined) return; tweak.barTexture = picked; syncTweak(tweak); refreshAll(); changed(); } }, "Из клиента…"),
                    tweak.barTexture ? h("button", { class: "btn small ghost", onClick: () => { tweak.barTexture = ""; syncTweak(tweak); refreshAll(); changed(); } }, "×") : null),
                    `Полосы: ${frame.bars.join(", ")}. Например Interface\\TargetingFrame\\UI-StatusBar или своя из assets.`));
            }
        }
        const additions = additionsOf(tweakFor(frame.name));
        blocks.push(h("div", { class: "section-title" }, `Свои элементы (${additions.length})`));
        blocks.push(h("div", { class: "hint" }, "То, чего в клиенте нет: своя кнопка в микроменю, свой кусок задника, надпись. Студия создаст их кодом внутри этого окна — они не пропадут после того, как Blizzard перерисует своё."));
        if (additions.length) {
            blocks.push(h("div", { class: "chip-row" }, ...additions.map((addition) => h("button", { class: "chip", onClick: () => selectElement(`own:${addition.id}`) }, `${BLIZZARD_ADDITION_TYPES[addition.type]?.icon ?? "✚"} ${addition.label || addition.id}`))));
        }
        blocks.push(additionButtons(frame));
        const activeElements = Object.entries(tweak.elements ?? {}).filter(([, element]) => isElementActive(element));
        if (activeElements.length) {
            blocks.push(h("div", { class: "section-title" }, `Изменённые элементы (${activeElements.length})`));
            blocks.push(h("div", { class: "chip-row" }, ...activeElements.map(([name]) => h("button", { class: "chip", onClick: () => selectElement(name) }, name.startsWith(frame.name) && name.length > frame.name.length ? `…${name.slice(frame.name.length)}` : name))));
        }
        if (tree) blocks.push(h("div", { class: "hint" }, "Чтобы поменять текстуру, иконку, цвет или шрифт отдельной части окна — кликните её на схеме или выберите в списке «Элементы» слева."));
        blocks.push(h("button", { class: "btn small ghost", style: { marginTop: "6px" }, onClick: () => { const index = tweaks.indexOf(tweak); if (index >= 0) tweaks.splice(index, 1); tweakDrafts.delete(frame.name); selectedElement = ""; local.blizzardElement = ""; refreshAll(); changed(); } }, "Сбросить правки этого фрейма"));
        return blocks;
    }

    /** Шаблоны кнопок клиента, которые чаще всего нужны на штатных окнах. */
    const OWN_TEMPLATES = [
        { value: "MainMenuBarMicroButton", label: "микрокнопка (28×58)" },
        { value: "UIPanelButtonTemplate", label: "кнопка с подписью" },
        { value: "GameMenuButtonTemplate", label: "кнопка главного меню" },
        { value: "ActionButtonTemplate", label: "ячейка панели действий" },
        { value: "UIPanelCloseButton", label: "крестик закрытия" },
    ];

    /** Свойства своего элемента: где стоит, как выглядит и что делает щелчок. */
    function additionProps(frame, tweak, addition) {
        const type = BLIZZARD_ADDITION_TYPES[addition.type] ?? BLIZZARD_ADDITION_TYPES.Button;
        addition.anchor = addition.anchor ?? { point: "CENTER", relativeTo: "", relativePoint: "CENTER", x: 0, y: 0 };
        const after = () => { syncTweak(tweak); refreshCanvas(); changed(); };
        const afterList = () => { after(); refreshElements(); };
        const redraw = () => { afterList(); refreshProps(); };
        const blocks = [
            h("div", { class: "designer-props-head" },
                h("button", { class: "btn small ghost", onClick: () => selectElement("") }, "← к окну"),
                h("b", { style: { marginLeft: "6px" } }, `${type.icon} ${addition.label || addition.id}`),
                h("div", { class: "muted small" }, `свой элемент · ${type.label} · окно ${frame.label}`)),
            field("Название (только в студии)", textField(addition, "label", { after: afterList })),
        ];

        blocks.push(h("div", { class: "section-title" }, "Где стоит"));
        blocks.push(field("Внутри чего живёт", selectField(addition, "parent", elementOptions(frame, { framesOnly: true }), { after: redraw }),
            "Микроменю и сумки лежат в «Арт главной панели» — своей кнопке там же самое место: она будет прятаться и двигаться вместе с панелью."));
        blocks.push(field("Крепится к части окна", selectField(addition.anchor, "relativeTo", elementOptions(frame), { after: redraw }),
            "Кнопка встанет относительно этой части и поедет вместе с ней. Пусто — относительно самого окна."));
        blocks.push(h("div", { class: "field-row" },
            field("Своей точкой", selectField(addition.anchor, "point", anchorOptions(), { after: redraw })),
            field("К точке опоры", selectField(addition.anchor, "relativePoint", anchorOptions(), { after: redraw }))));
        blocks.push(h("div", { class: "field-row" },
            field("Смещение X", numberField(addition.anchor, "x", { placeholder: "0", after })),
            field("Смещение Y (вверх +)", numberField(addition.anchor, "y", { placeholder: "0", after }))));
        blocks.push(h("div", { class: "field-row" },
            field("Ширина", numberField(addition, "width", { min: 1, after })),
            field("Высота", numberField(addition, "height", { min: 1, after }))));

        if (addition.type === "Button") {
            blocks.push(h("div", { class: "section-title" }, "Вид"));
            blocks.push(field("Шаблон клиента", textField(addition, "template", { placeholder: "без шаблона", after: redraw }),
                "Шаблон даёт готовые размеры, подсветку и звук. Для кнопки в микроменю — MainMenuBarMicroButton."));
            blocks.push(h("div", { class: "chip-row" }, ...OWN_TEMPLATES.map((item) => h("button", { class: `chip ${addition.template === item.value ? "active" : ""}`, onClick: () => { addition.template = item.value; if (item.value === "MainMenuBarMicroButton") { addition.width = 28; addition.height = 58; } redraw(); } }, item.label)),
                h("button", { class: `chip ${!addition.template ? "active" : ""}`, onClick: () => { addition.template = ""; redraw(); } }, "без шаблона")));
            addition.textures = addition.textures ?? { normal: "", pushed: "", highlight: "" };
            blocks.push(field("Текстура: обычная", textureField(addition.textures, "normal", { after })));
            blocks.push(field("Текстура: нажатая", textureField(addition.textures, "pushed", { after })));
            blocks.push(field("Текстура: подсветка", textureField(addition.textures, "highlight", { after })));
            blocks.push(h("div", { class: "hint" }, "Готовые виды микрокнопки:"));
            blocks.push(h("div", { class: "chip-row" }, ...MICRO_BUTTON_TEXTURES.map((name) => h("button", {
                class: "chip",
                title: `Interface\\Buttons\\UI-MicroButton-${name}-Up`,
                onClick: () => { addition.textures = { normal: `Interface\\Buttons\\UI-MicroButton-${name}-Up`, pushed: `Interface\\Buttons\\UI-MicroButton-${name}-Down`, highlight: MICRO_BUTTON_HIGHLIGHT }; redraw(); },
            }, name))));
            blocks.push(field("Подпись на кнопке", locFields(addition, "text", { after }), "Нужна кнопке с шаблоном-панелью; у микрокнопки подписи не бывает."));
            blocks.push(field("Подсказка при наведении", locFields(addition, "tooltip", { after })));
        } else if (addition.type === "Texture") {
            blocks.push(h("div", { class: "section-title" }, "Картинка"));
            blocks.push(field("Файл текстуры", textureField(addition, "texture", { after })));
            blocks.push(field("Слой", selectField(addition, "layer", LAYERS.map((layer) => ({ value: layer, label: layer })), { after }), "BORDER — под кнопками, ARTWORK — над фоном, OVERLAY — поверх всего."));
            const coords = Array.isArray(addition.texCoords) && addition.texCoords.length === 4 ? addition.texCoords : null;
            const coordInput = (index, title) => {
                const input = h("input", { type: "number", step: "0.01", min: "0", max: "1", value: coords ? coords[index] : "", title, placeholder: index === 1 || index === 3 ? "1" : "0" });
                input.addEventListener("input", () => {
                    const list = Array.isArray(addition.texCoords) && addition.texCoords.length === 4 ? addition.texCoords : [0, 1, 0, 1];
                    list[index] = input.value === "" ? (index === 1 || index === 3 ? 1 : 0) : Number(input.value);
                    addition.texCoords = list;
                    after();
                });
                return input;
            };
            blocks.push(field("Обрезка (texcoords: лево, право, верх, низ)", h("div", { class: "field-row" }, coordInput(0, "лево"), coordInput(1, "право"), coordInput(2, "верх"), coordInput(3, "низ")),
                "Часть файла, которую показываем: доли от 0 до 1. Куски арта главной панели лежат в одном файле — им обрезка обязательна."));
            blocks.push(field("Цвет (умножение)", colorField(addition, "color", { after })));
        } else {
            blocks.push(h("div", { class: "section-title" }, "Надпись"));
            blocks.push(field("Текст", locFields(addition, "text", { after })));
            blocks.push(field("Шрифт", selectField(addition, "font", FONT_OBJECTS.map((font) => ({ value: font.name, label: font.label })), { after })));
            blocks.push(field("Цвет текста", colorField(addition, "color", { after })));
        }

        if (addition.type === "Button") {
            blocks.push(h("div", { class: "section-title" }, "Что делает щелчок"));
            addition.action = addition.action ?? { type: "none" };
            blocks.push(field("Действие", selectField(addition.action, "type", BLIZZARD_ADDITION_ACTIONS, { after: redraw })));
            const action = addition.action;
            if (action.type === "builtin") {
                blocks.push(field("Окно клиента", selectField(action, "builtin", [{ value: "", label: "— выберите —" }, ...BLIZZARD_BUILTIN_ACTIONS], { after })));
            } else if (action.type === "openScreen") {
                const screens = (ctx?.localEntities?.addon ?? []).filter((entity) => entity.id !== draft.id && entity.params?.mode !== "blizzard").map((entity) => ({ value: entity.id, label: entityLabel(entity) }));
                blocks.push(field("Мой экран", selectField(action, "screen", [{ value: "", label: "— выберите экран —" }, ...screens], {
                    after: () => {
                        const target = (ctx?.localEntities?.addon ?? []).find((entity) => entity.id === action.screen);
                        action.screenName = target ? pascalCase(target.params?.screen?.name || target.id) : "";
                        after();
                    },
                }), screens.length ? "Экран этого модуля: щелчок открывает и закрывает его." : "Своих окон в модуле пока нет — создайте экран «Своё окно» и сохраните."));
            } else if (action.type === "toggleFrame") {
                blocks.push(field("Имя фрейма", textField(action, "frame", { placeholder: "WorldMapFrame", after }), "Любой фрейм клиента или другого аддона — по имени в _G."));
            } else if (action.type === "macro") {
                blocks.push(field("Текст макроса", textField(action, "macro", { placeholder: "/say привет", after }), "Кнопка станет защищённой (SecureActionButtonTemplate) — так макрос работает и в бою."));
            } else if (action.type === "packet") {
                blocks.push(h("div", { class: "field-row" }, field("Опкод", numberField(action, "opcode", { min: 0, after })), field("Число", numberField(action, "value", { after }))));
                blocks.push(h("div", { class: "hint" }, "Тот же опкод должен слушать livescript модуля."));
            } else {
                blocks.push(h("div", { class: "hint" }, "Кнопка просто появится. Обработчик повесите сами: _G[\"имя\"].SetScript(\"OnClick\", …) — имя видно ниже."));
            }
        }

        blocks.push(h("div", { class: "section-title" }, "Подробности"));
        blocks.push(field("Имя в игре", textField(addition, "name", { placeholder: "сгенерируется само", after }), "Глобальное имя фрейма: по нему элемент находят другие аддоны и ваш код. Пусто — студия соберёт его из названия экрана."));
        blocks.push(field("Прозрачность", numberField(addition, "alpha", { min: 0, max: 1, step: 0.05, after })));
        blocks.push(h("div", { class: "chip-row", style: { marginTop: "8px" } },
            h("button", { class: "btn small", onClick: () => { const list = additionsOf(tweak); const copy = JSON.parse(JSON.stringify(addition)); copy.id = newAdditionId(list); copy.name = ""; copy.label = `${addition.label || addition.id} (копия)`; list.push(copy); syncTweak(tweak); select(frame.name, `own:${copy.id}`); changed(); } }, "Дублировать"),
            h("button", { class: "btn small danger", onClick: () => removeAddition(frame, addition) }, "Удалить")));
        return blocks;
    }

    /** Свойства выбранного элемента окна. */
    function elementProps(frame, tweak, found) {
        const kind = found.kind;
        const node = found.node;
        const ownerName = kind === "button-normal" ? found.owner?.name ?? selectedElement : selectedElement;
        const type = kind === "texture" ? "Texture" : kind === "text" ? "FontString" : kind === "button-normal" ? found.owner?.type ?? "Button" : node.type;
        // Правку элемента заводим лениво: пока в ней ничего нет, в черновике её тоже нет,
        // а поля формы всё равно правят один и тот же объект.
        const { element, commit } = elementDraft(tweak, ownerName, type);
        const after = () => { commit(); refreshCanvas(); refreshElements(); refreshList(); changed(); };
        const info = [];
        if (kind === "texture" && node.file) info.push(`файл: ${node.file}`);
        if (kind === "texture" && node.layer) info.push(`слой ${node.layer}`);
        if (kind === "text") info.push(`шрифт: ${node.font?.object || node.font?.file || "—"} ${node.font?.height || ""}`.trim());
        if (kind === "button-normal") info.push(`normal-текстура кнопки ${ownerName}${node.file ? `: ${node.file}` : ""}`);
        if (node.size?.x) info.push(`${node.size.x}×${node.size.y}`);
        if (kind === "frame" && node.templates?.length) info.push(`шаблон: ${node.templates[node.templates.length - 1]}`);
        const blocks = [
            h("div", { class: "designer-props-head" },
                h("button", { class: "btn small ghost", onClick: () => selectElement("") }, "← к окну"),
                h("b", { style: { marginLeft: "6px" } }, selectedElement),
                h("div", { class: "muted small" }, `${TYPE_RU[type] ?? type} · окно ${frame.label}${info.length ? ` · ${info.join(" · ")}` : ""}`)),
        ];
        const hide = h("input", { type: "checkbox", checked: Boolean(element.hide), dataset: { focusKey: "element:hide" } });
        hide.addEventListener("change", () => { element.hide = hide.checked; after(); refreshProps(); });
        blocks.push(h("label", { class: "designer-check" }, hide, " Скрыть в игре"));
        if (element.hide) {
            blocks.push(h("div", { class: "hint" }, kind === "frame" ? "Фрейм переедет в скрытого родителя." : "Текстура/надпись прячется, а её Show() перехватывается — код Blizzard не вернёт её."));
        } else {
            const ensureAnchors = () => { if (!Array.isArray(element.anchors) || !element.anchors.length) element.anchors = anchorsSnapshot(kind === "button-normal" ? found.owner : node); };
            blocks.push(h("div", { class: "field-row" },
                field("Сдвиг X", numberField(element, "dx", { placeholder: "0", after: () => { ensureAnchors(); after(); } })),
                field("Сдвиг Y (вверх +)", numberField(element, "dy", { placeholder: "0", after: () => { ensureAnchors(); after(); } }))));
            if (kind !== "text") {
                // Размер, заданный якорями, клиент считает главнее SetWidth/SetHeight: пока
                // студия не снимет лишний якорь, поля ширины/высоты не дают ничего.
                const sizeNode = kind === "button-normal" ? found.node : node;
                const stretched = Boolean(sizeNode?.setAllPoints) || (Array.isArray(sizeNode?.anchors) ? sizeNode.anchors.length : 0) > 1;
                blocks.push(h("div", { class: "field-row" },
                    field("Ширина", numberField(element, "width", { min: 0, after: () => { ensureAnchors(); after(); } })),
                    field("Высота", numberField(element, "height", { min: 0, after: () => { ensureAnchors(); after(); } }))));
                if (stretched) {
                    blocks.push(h("div", { class: "hint" }, "Размер этой части задают её якоря (растянута на родителя или прибита двумя углами) — сама по себе новая ширина клиенту безразлична. Студия оставит один якорь, тогда размер заработает, а положение будет считаться от него."));
                }
            }
            blocks.push(h("div", { class: "field-row" },
                field("Прозрачность", numberField(element, "alpha", { min: 0, max: 1, step: 0.05, after })),
                kind === "frame" ? field("Масштаб", numberField(element, "scale", { min: 0.2, max: 4, step: 0.05, after })) : null));
            if (kind === "texture") {
                blocks.push(h("div", { class: "section-title" }, "Картинка"));
                blocks.push(field("Текстура", textureField(element, "texture", { after: () => { if (element.texture && element.texCoordsReset === undefined) element.texCoordsReset = true; after(); refreshProps(); } }), "Любая текстура клиента, иконка или свой BLP из assets модуля (путь как в клиенте, без расширения)."));
                if (element.texture) {
                    const reset = h("input", { type: "checkbox", checked: element.texCoordsReset !== false });
                    reset.addEventListener("change", () => { element.texCoordsReset = reset.checked; after(); });
                    blocks.push(h("label", { class: "designer-check" }, reset, " Показывать картинку целиком (сбросить texcoords)"));
                }
                blocks.push(field("Цвет (умножение)", colorField(element, "color", { after }), "SetVertexColor: белый = без изменений."));
                const desat = h("input", { type: "checkbox", checked: Boolean(element.desaturate) });
                desat.addEventListener("change", () => { element.desaturate = desat.checked; after(); });
                blocks.push(h("label", { class: "designer-check" }, desat, " Обесцветить"));
            }
            if (kind === "text") {
                blocks.push(h("div", { class: "section-title" }, "Шрифт"));
                const fontSelect = h("select", {}, h("option", { value: "" }, "как в игре"), ...FONT_OBJECTS.map((font) => h("option", { value: font.name, selected: element.fontObject === font.name }, `${font.name} (${font.size}px)`)));
                fontSelect.addEventListener("change", () => { element.fontObject = fontSelect.value; after(); });
                blocks.push(field("Объект шрифта", fontSelect, "SetFontObject — готовые стили клиента."));
                blocks.push(h("div", { class: "field-row" },
                    field("Размер (пт)", numberField(element, "fontSize", { min: 6, max: 64, after })),
                    field("Обводка", (() => { const select = h("select", {}, ...[["", "как в игре"], ["NONE", "нет"], ["OUTLINE", "обводка"], ["THICKOUTLINE", "толстая обводка"]].map(([value, label]) => h("option", { value, selected: (element.outline ?? "") === value }, label))); select.addEventListener("change", () => { element.outline = select.value; after(); }); return select; })())));
                blocks.push(field("Цвет текста", colorField(element, "textColor", { after })));
            }
            if (kind === "frame" && node.type === "StatusBar") {
                blocks.push(h("div", { class: "section-title" }, "Полоса"));
                blocks.push(field("Текстура полосы", textureField(element, "barTexture", { after, allowIcons: false })));
                blocks.push(field("Цвет полосы", colorField(element, "barColor", { after }), "SetStatusBarColor; код Blizzard, меняющий цвет, перехватывается."));
            }
            if ((kind === "frame" && /Button$/.test(node.type)) || kind === "button-normal") {
                blocks.push(h("div", { class: "section-title" }, "Текстуры кнопки"));
                blocks.push(field("Обычная (normal)", textureField(element, "normal", { after: () => { if (element.normal && element.texCoordsReset === undefined) element.texCoordsReset = true; after(); refreshProps(); } })));
                blocks.push(field("Нажатая (pushed)", textureField(element, "pushed", { after })));
                if (element.normal || element.pushed) {
                    const reset = h("input", { type: "checkbox", checked: element.texCoordsReset !== false });
                    reset.addEventListener("change", () => { element.texCoordsReset = reset.checked; after(); });
                    blocks.push(h("label", { class: "designer-check" }, reset, " Показывать картинку целиком (сбросить texcoords)"));
                }
            }
        }
        blocks.push(h("button", { class: "btn small ghost", style: { marginTop: "8px" }, onClick: () => { delete tweak.elements?.[ownerName]; syncTweak(tweak); refreshAll(); changed(); } }, "Сбросить правки элемента"));
        return blocks;
    }

    // ── Панель над схемой ────────────────────────────────────────────────────
    const bgInput = h("input", { type: "file", accept: "image/*", style: { display: "none" } });
    bgInput.addEventListener("change", () => {
        const file = bgInput.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => { local.background = String(reader.result); try { if (local.background.length < 4_000_000) localStorage.setItem("studio.designer.bg", local.background); } catch { /* только в памяти */ } refreshCanvas(); };
        reader.readAsDataURL(file);
    });
    const treesNote = h("span", { class: "muted small", style: { marginLeft: "10px" } });
    const zoom = h("div", { class: "designer-zoom small muted" },
        h("button", { class: "btn small ghost", onClick: () => bgInput.click() }, local.background ? "Фон: сменить" : "Фон: скриншот…"),
        local.background ? h("button", { class: "btn small ghost", onClick: () => { local.background = ""; localStorage.removeItem("studio.designer.bg"); refreshCanvas(); } }, "убрать фон") : null,
        bgInput,
        "Масштаб: ",
        h("button", { class: "btn small ghost", onClick: () => { local.scale = Math.max(0.25, currentScale() - 0.1); refreshCanvas(); } }, "−"),
        h("button", { class: "btn small ghost", onClick: () => { local.scale = 0; refreshCanvas(); } }, "по ширине"),
        h("button", { class: "btn small ghost", onClick: () => { local.scale = Math.min(1.5, currentScale() + 0.1); refreshCanvas(); } }, "+"),
        treesNote);
    const updateTreesNote = () => {
        if (trees.state === "ready") mount(treesNote, `Окна нарисованы по FrameXML клиента (${frames.filter((frame) => trees.byName.has(frame.name)).length} из ${frames.length}). Клик — выбрать часть окна, перетаскивание — переместить окно, Alt+перетаскивание — сдвинуть часть.`);
        else if (trees.state === "missing") mount(treesNote, "Исходники FrameXML не распакованы — вместо окон боксы. ", h("button", { class: "btn small", onClick: async () => { try { await api.frameXmlExtract(); toast("Распаковка FrameXML запущена", "good"); trees.state = "extracting"; updateTreesNote(); setTimeout(waitTrees, 4000); } catch (error) { toast(error.message, "bad"); } } }, "Распаковать FrameXML"));
        else if (trees.state === "extracting") mount(treesNote, "Идёт распаковка FrameXML…");
        else if (trees.state === "error") mount(treesNote, `Дерево окон не загрузилось: ${trees.error}`);
        else mount(treesNote, "Загружаем вид окон…");
    };
    const waitTrees = async () => {
        await loadTrees(frames.map((frame) => frame.name));
        updateTreesNote();
        if (trees.state === "extracting") setTimeout(waitTrees, 4000);
        else refreshAll();
    };

    const root = h("div", { class: "designer" },
        h("div", { class: "card designer-head" },
            h("h3", {}, "🧩 Изменение стандартного интерфейса"),
            h("div", { class: "field-row" },
                (() => { draft.name = draft.name && typeof draft.name === "object" ? draft.name : { ru: "", en: "" }; const ru = h("input", { type: "text", value: draft.name.ru ?? "", placeholder: "например: мой HUD-раскладка" }); ru.addEventListener("input", () => { draft.name.ru = ru.value; onChange({ silent: true }); }); return field("Название набора правок", ru); })(),
                h("div", { class: "field" }, h("label", { class: "title" }, "Идентификатор в модуле"), idInput, h("div", { class: "hint" }, "Имя записи на диске. Правка этого поля переименовывает набор правок, а новый создаёт только «+ Новый экран»."))),
            h("div", { class: "hint" }, "Окна нарисованы как в клиенте: сдвигайте, масштабируйте, прячьте их целиком, а у отдельных частей меняйте текстуры и иконки, цвета, шрифты, положение и размер. Чего в клиенте нет — добавьте своим элементом (✚ кнопка в микроменю, кусок задника, надпись): студия создаст его кодом внутри штатного окна. Правки применяются при входе в мир; код Blizzard, возвращающий своё, перехватывается (hooksecurefunc)."),
            banner),
        h("div", { class: "designer-body" },
            h("div", { class: "card designer-side" }, h("div", { class: "section-title" }, "Штатные окна"), listHost, h("div", { style: { marginTop: "10px" } }, elementsHost)),
            h("div", { class: "card designer-center" }, zoom, canvasHost),
            h("div", { class: "card designer-side designer-props" }, propsHost)));
    setTimeout(() => refreshAll(), 0);
    updateTreesNote();
    // Каталог FrameXML уточняет размеры/якоря штатных окон, деревья — их вид
    loadCatalog().then(() => refreshAll());
    waitTrees();
    checkTextures?.(banner);
    refreshList();
    refreshElements();
    refreshProps();
    return root;
}
