// Дизайнер интерфейса аддона: холст с предпросмотром «как в клиенте», дерево
// виджетов, палитра и панель свойств. Правки идут прямо в draft.params.screen;
// приложение узнаёт о них через onChange({silent:true}) — полная перерисовка
// формы здесь не нужна, дизайнер обновляет свои части сам.

import { api } from "./api.mjs";
import { t } from "/shared/i18n.mjs";
import { pickIcon } from "./pickers.mjs";
import { confirmDialog, h, modal, mount, plain, remount, toast } from "./ui.mjs";
import { layoutRects, renderScreen, textureUrl } from "./uipreview.mjs";
import {
    ANCHOR_POINTS, ANCHOR_RU, BACKDROP_PRESETS, BUTTON_TEMPLATES, FONT_OBJECTS, LAYERS, POPULAR_TEXTURES, SCREEN, STRATA,
    SNIPPETS, WIDGET_ORDER, WIDGET_TYPES, BLIZZARD_FRAMES, anchorRect, defaultScreen, findWidget, flattenWidgets, newWidget, pascalCase,
    renameBranchIds,
} from "/shared/ui-model.mjs";
import { pickDatabaseEntry, pickSpell, refBadge } from "./pickers.mjs";
import { renderBlizzardEditor as renderBlizzardEditorImpl } from "./blizzard-editor.mjs";

const local = {
    draftKey: "",
    selectedId: "root",
    scale: 0,
    nodes: {},
    textures: { checked: false, extracted: 0, running: false },
    history: [],
    historyAt: -1,
    historyMerge: "",
    historyMergeAt: 0,
    clipboard: null,
    grid: 0,
    background: localStorage.getItem("studio.designer.bg") || "",
};

/** Каталог FrameXML (загружается один раз): события и штатные окна. */
const catalog = { loaded: false, events: [], frames: [] };
async function loadCatalog() {
    if (catalog.loaded) return catalog;
    catalog.loaded = true;
    try {
        const [events, frames] = await Promise.all([api.frameXmlEvents(), api.frameXmlFrames()]);
        catalog.events = events.items ?? [];
        catalog.frames = frames.items ?? [];
        // Уточняем дефолтные размеры/якоря штатных окон по XML клиента (только якоря к UIParent)
        for (const frame of BLIZZARD_FRAMES) {
            const known = catalog.frames.find((entry) => entry.name === frame.name);
            if (!known) continue;
            if (known.size?.x && known.size?.y) frame.size = [known.size.x, known.size.y];
            // Якорь переносим только если окно висит прямо на UIParent (у TotemFrame родитель PlayerFrame и т.п.)
            const parentIsScreen = !known.parent || known.parent.toLowerCase() === "uiparent";
            const anchor = parentIsScreen ? (known.anchors ?? []).find((entry) => !entry.relativeTo || entry.relativeTo === "UIParent" || entry.relativeTo === "$parent") : null;
            if (anchor && anchor.point) { frame.point = anchor.point; frame.x = Number(anchor.x) || 0; frame.y = Number(anchor.y) || 0; }
        }
    } catch {
        /* каталог не распакован — работаем по встроенным спискам */
    }
    return catalog;
}

const JUSTIFY_H = [{ value: "LEFT", label: "по левому краю" }, { value: "CENTER", label: "по центру" }, { value: "RIGHT", label: "по правому краю" }];
const JUSTIFY_V = [{ value: "TOP", label: "по верху" }, { value: "MIDDLE", label: "по середине" }, { value: "BOTTOM", label: "по низу" }];
const OUTLINES = [{ value: "", label: "без обводки" }, { value: "OUTLINE", label: "обводка" }, { value: "THICKOUTLINE", label: "толстая обводка" }];

/** Экран из черновика (создаёт по умолчанию, если пусто). */
export function ensureScreen(draft) {
    draft.params = draft.params ?? {};
    if (!draft.params.screen || !draft.params.screen.type) draft.params.screen = defaultScreen(draft.id || "my-window");
    if (!draft.params.packets) draft.params.packets = { enabled: false, opcodeIn: 0, opcodeOut: 0 };
    if (draft.params.slash === undefined) draft.params.slash = "";
    // Имя окна — это имя файла и глобального фрейма в игре. Пока запись не сохранена
    // и имя осталось заводским, оно идёт за идентификатором: иначе все экраны модуля
    // называются MyWindow, сборка нумерует их MyWindow2/MyWindow3 и в игре получается
    // несколько почти одинаковых окон.
    if (!draft.updated && draft.id && (!draft.params.screen.name || draft.params.screen.name === "MyWindow")) {
        draft.params.screen.name = pascalCase(draft.id);
    }
    return draft.params.screen;
}

/**
 * @param {object} options { draft, ctx, onChange, idInput, moduleName }
 */
export function renderDesigner({ draft, ctx, onChange, idInput, moduleName }) {
    loadCatalog();
    draft.params = draft.params ?? {};
    // Переключатель: своё окно или правки штатного интерфейса
    const modeBar = h(
        "div",
        { class: "chip-row", style: { marginBottom: "8px" } },
        h("span", { class: "small muted", style: { alignSelf: "center" } }, "Тип экрана: "),
        h("button", { class: `chip ${draft.params.mode !== "blizzard" ? "active" : ""}`, onClick: () => { if (draft.params.mode === "blizzard") { draft.params.mode = "screen"; onChange(); } } }, "🖼️ Своё окно"),
        h("button", { class: `chip ${draft.params.mode === "blizzard" ? "active" : ""}`, onClick: () => { if (draft.params.mode !== "blizzard") { draft.params.mode = "blizzard"; onChange(); } } }, "🧩 Изменить стандартный интерфейс"),
    );
    if (draft.params.mode === "blizzard") return h("div", {}, modeBar, renderBlizzardEditor({ draft, ctx, onChange, idInput }));
    const screen = ensureScreen(draft);
    const key = `${moduleName}:${draft.id}`;
    if (local.draftKey !== key) {
        local.draftKey = key;
        local.selectedId = "root";
    }
    if (!findWidget(screen, local.selectedId)) local.selectedId = "root";

    const changed = (options = { silent: true }) => {
        onChange(options);
        pushHistory(options.merge ?? "");
    };
    /**
     * История правок экрана (Ctrl+Z / Ctrl+Y). Снимки — JSON всего экрана.
     *
     * Правки одного поля подряд сливаются в один снимок: набранный заголовок — это
     * десятки нажатий, а история всего на 60 шагов, и без слияния она вымывала всю
     * работу над раскладкой ещё до того, как человек допишет слово.
     */
    function pushHistory(mergeKey = "") {
        const snapshot = JSON.stringify(screen);
        if (local.history[local.historyAt] === snapshot) return;
        const now = Date.now();
        const merges = Boolean(mergeKey) && local.historyMerge === mergeKey && now - local.historyMergeAt < 1500 && local.historyAt >= 0;
        local.historyMerge = mergeKey;
        local.historyMergeAt = now;
        if (merges) {
            local.history[local.historyAt] = snapshot;
            return;
        }
        local.history = local.history.slice(0, local.historyAt + 1);
        local.history.push(snapshot);
        if (local.history.length > 60) local.history.shift();
        local.historyAt = local.history.length - 1;
    }
    function restoreHistory(step) {
        const at = local.historyAt + step;
        if (at < 0 || at >= local.history.length) return;
        local.historyAt = at;
        local.historyMerge = "";
        const restored = JSON.parse(local.history[at]);
        for (const key of Object.keys(screen)) delete screen[key];
        Object.assign(screen, restored);
        if (!findWidget(screen, local.selectedId)) local.selectedId = "root";
        refreshAll();
        onChange({ silent: true });
    }
    if (local.historyKey !== key) {
        local.historyKey = key;
        local.history = [JSON.stringify(screen)];
        local.historyAt = 0;
    }

    // ── Узлы, которые обновляются точечно ──────────────────────────────────
    const canvasHost = h("div", { class: "designer-canvas-host", tabindex: "0" });
    const treeHost = h("div", { class: "designer-tree-host" });
    const propsHost = h("div", { class: "designer-props-host" });
    local.nodes = { canvasHost, treeHost, propsHost };

    // remount вместо mount: перерисовка не должна отматывать холст в угол, а список
    // свойств — в начало, иначе после каждого щелчка человек ищет, где он был.
    const refreshCanvas = () => remount(canvasHost, buildCanvas());
    const refreshTree = () => remount(treeHost, ...buildTree());
    const refreshProps = () => remount(propsHost, ...buildProps());
    const refreshAll = () => {
        refreshCanvas();
        refreshTree();
        refreshProps();
    };
    const select = (id) => {
        local.selectedId = id ?? "root";
        refreshAll();
        // Клавиши (Delete, стрелки, Ctrl+D) слушает холст, а выбирают виджет чаще в
        // дереве — без переноса фокуса выбранное там не удалялось и не двигалось.
        canvasHost.focus({ preventScroll: true });
    };

    // ── Холст ──────────────────────────────────────────────────────────────
    function currentScale() {
        if (local.scale > 0) return local.scale;
        const width = canvasHost.clientWidth || 700;
        return Math.max(0.3, Math.min(1, (width - 12) / SCREEN.width));
    }

    function buildCanvas() {
        const scale = currentScale();
        const node = renderScreen(screen, {
            scale,
            selectedId: local.selectedId,
            onSelect: (id) => {
                canvasHost.focus({ preventScroll: true });
                if ((id ?? "root") === local.selectedId) return;
                local.selectedId = id ?? "root";
                refreshCanvas();
                refreshTree();
                refreshProps();
            },
            onDragStart: (id, event) => startDrag(id, event, scale, "move"),
            onResizeStart: (id, event) => startDrag(id, event, scale, "resize"),
        });
        const frameStyle = { width: `${SCREEN.width * scale}px`, height: `${SCREEN.height * scale}px` };
        if (local.background) Object.assign(frameStyle, { backgroundImage: `url("${local.background}")`, backgroundSize: "100% 100%" });
        return h("div", { class: "designer-canvas-scroll", dataset: { scrollKey: "designer-canvas" } }, h("div", { class: "designer-canvas-frame", style: frameStyle }, node));
    }

    let dragging = null;
    function startDrag(id, event, scale, mode) {
        const found = findWidget(screen, id);
        if (!found) return;
        const widget = found.widget;
        event.preventDefault();
        dragging = { id, mode, startX: event.clientX, startY: event.clientY, anchorX: Number(widget.anchor?.x) || 0, anchorY: Number(widget.anchor?.y) || 0, width: Number(widget.width) || 0, height: Number(widget.height) || 0, scale, moved: false };
        const onMove = (move) => {
            if (!dragging) return;
            const dx = Math.round((move.clientX - dragging.startX) / dragging.scale);
            const dy = Math.round((move.clientY - dragging.startY) / dragging.scale);
            if (!dx && !dy) return;
            dragging.moved = true;
            const snap = (value) => (local.grid > 0 ? Math.round(value / local.grid) * local.grid : value);
            if (dragging.mode === "move") {
                widget.anchor.x = snap(dragging.anchorX + dx);
                widget.anchor.y = snap(dragging.anchorY - dy);
            } else {
                widget.width = Math.max(4, snap(dragging.width + dx));
                widget.height = Math.max(4, snap(dragging.height + dy));
            }
            scheduleCanvasRefresh();
        };
        const onUp = () => {
            document.removeEventListener("mousemove", onMove);
            document.removeEventListener("mouseup", onUp);
            const moved = dragging?.moved;
            dragging = null;
            if (moved) {
                refreshCanvas();
                refreshProps();
                changed();
            }
        };
        document.addEventListener("mousemove", onMove);
        document.addEventListener("mouseup", onUp);
    }
    let rafPending = false;
    function scheduleCanvasRefresh() {
        if (rafPending) return;
        rafPending = true;
        setTimeout(() => {
            rafPending = false;
            refreshCanvas();
        }, 16);
    }

    canvasHost.addEventListener("keydown", (event) => {
        const found = findWidget(screen, local.selectedId);
        if (!found) return;
        const step = event.shiftKey ? 10 : 1;
        const widget = found.widget;
        let handled = true;
        if (event.ctrlKey || event.metaKey) {
            const key = event.key.toLowerCase();
            if (key === "z") { event.preventDefault(); restoreHistory(event.shiftKey ? 1 : -1); return; }
            if (key === "y") { event.preventDefault(); restoreHistory(1); return; }
            if (key === "c") { event.preventDefault(); if (widget.id !== "root") local.clipboard = JSON.stringify(widget); return; }
            if (key === "v") { event.preventDefault(); pasteWidget(); return; }
            if (key === "d") { event.preventDefault(); if (widget.id !== "root") duplicateWidget(widget.id); return; }
            return;
        }
        switch (event.key) {
            case "ArrowLeft": widget.anchor.x -= step; break;
            case "ArrowRight": widget.anchor.x += step; break;
            case "ArrowUp": widget.anchor.y += step; break;
            case "ArrowDown": widget.anchor.y -= step; break;
            case "Delete": if (widget.id !== "root") removeWidget(widget.id); return;
            default: handled = false;
        }
        if (!handled) return;
        event.preventDefault();
        refreshCanvas();
        refreshProps();
        changed();
    });

    // ── Операции с деревом ─────────────────────────────────────────────────
    function containerFor(id) {
        const found = findWidget(screen, id) ?? findWidget(screen, "root");
        if (WIDGET_TYPES[found.widget.type]?.container) return found.widget;
        return found.parent ?? screen;
    }
    function uniqueId(base) {
        const ids = new Set(flattenWidgets(screen).map((entry) => entry.widget.id));
        let counter = 1;
        while (ids.has(`${base}-${counter}`)) counter++;
        return `${base}-${counter}`;
    }
    /** Свежие id для копии ветки: занятые берём из текущего экрана. */
    function renameBranch(widget) {
        renameBranchIds(widget, new Set(flattenWidgets(screen).map((entry) => entry.widget.id)));
    }
    function addWidget(type, patch = null) {
        const parent = containerFor(local.selectedId);
        const widget = newWidget(type, uniqueId(type.toLowerCase()));
        const count = parent.children.length;
        widget.anchor = { point: "TOPLEFT", relativeTo: "parent", relativePoint: "TOPLEFT", x: 16 + (count % 4) * 8, y: -(24 + count * 8) };
        // Вставка штатного элемента клиента: шаблон и его собственный размер
        if (patch) Object.assign(widget, patch);
        parent.children.push(widget);
        local.selectedId = widget.id;
        refreshAll();
        changed();
    }

    /** Какой наш тип виджета отвечает типу элемента из FrameXML. */
    const TEMPLATE_TYPES = {
        Button: "Button",
        CheckButton: "CheckButton",
        EditBox: "EditBox",
        Slider: "Slider",
        StatusBar: "StatusBar",
        ScrollFrame: "ScrollFrame",
        Frame: "Frame",
        Texture: "Texture",
        FontString: "Text",
    };

    /**
     * Разбор штатного окна клиента: дерево частей с размерами, шаблонами и
     * текстурами. Любую часть можно забрать к себе — как элемент по шаблону или
     * как картинку.
     */
    function exploreBlizzardFrame() {
        return modal({
            title: "Разбор штатного окна",
            width: "860px",
            body: (close) => {
                const picker = h("select", { style: { width: "auto", maxWidth: "320px" } }, h("option", { value: "" }, "— выберите окно —"));
                const details = h("div", { style: { marginTop: "8px", maxHeight: "60vh", overflowY: "auto" } });
                const frames = (catalog.frames.length ? catalog.frames.map((frame) => frame.name) : BLIZZARD_FRAMES.map((frame) => frame.name)).sort((a, b) => a.localeCompare(b));
                for (const name of frames) picker.append(h("option", { value: name }, name));

                /** Одна часть окна: заголовок, свойства и кнопки «забрать к себе». */
                const nodeView = (node, depth = 0) => {
                    if (!node) return null;
                    const template = node.inherits || node.templates?.[0] || "";
                    const size = node.size?.x && node.size?.y ? `${Math.round(node.size.x)}×${Math.round(node.size.y)}` : "";
                    const head = h(
                        "div",
                        { style: { display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap", padding: "3px 0", marginLeft: `${depth * 14}px` } },
                        plain("b", {}, node.name || node.type || "?"),
                        h("span", { class: "small muted" }, [node.type, template ? `← ${template}` : "", size].filter(Boolean).join(" · ")),
                        template
                            ? h(
                                  "button",
                                  {
                                      class: "btn small",
                                      title: "Добавить такой же элемент в свой экран",
                                      onClick: () => {
                                          addWidget(TEMPLATE_TYPES[node.type] ?? "Frame", {
                                              inherits: template,
                                              name: node.name || template,
                                              ...(node.size?.x > 0 && node.size?.y > 0 ? { width: Math.round(node.size.x), height: Math.round(node.size.y) } : {}),
                                          });
                                          close();
                                      },
                                  },
                                  "Взять элемент",
                              )
                            : null,
                    );
                    const textures = (node.regions ?? [])
                        .filter((region) => region.kind === "texture" && region.file)
                        .map((region) =>
                            h(
                                "div",
                                { style: { display: "flex", gap: "6px", alignItems: "center", marginLeft: `${depth * 14 + 14}px`, padding: "2px 0" }, title: region.file },
                                h("div", { class: "designer-texture-preview", style: { backgroundImage: `url("${textureUrl(region.file)}")` } }),
                                h("span", { class: "small muted grow" }, `${region.name || "картинка"} · ${region.file}`),
                                h(
                                    "button",
                                    {
                                        class: "btn small ghost",
                                        title: "Добавить эту картинку в свой экран",
                                        onClick: () => {
                                            addWidget("Texture", {
                                                texture: region.file,
                                                name: region.name || "",
                                                ...(region.size?.x > 0 && region.size?.y > 0 ? { width: Math.round(region.size.x), height: Math.round(region.size.y) } : {}),
                                            });
                                            close();
                                        },
                                    },
                                    "Взять картинку",
                                ),
                            ),
                        );
                    return h("div", {}, head, ...textures, ...(node.children ?? []).map((child) => nodeView(child, depth + 1)).filter(Boolean));
                };

                const show = async (name) => {
                    if (!name) {
                        mount(details, h("div", { class: "muted small" }, "Выберите окно: студия покажет, из чего оно собрано."));
                        return;
                    }
                    mount(details, h("div", { class: "muted" }, "Загрузка…"));
                    try {
                        const { tree } = await api.frameXmlTree(name);
                        if (!tree) {
                            mount(details, h("div", { class: "banner warn small" }, "Это окно в исходниках FrameXML не нашлось. Возможно, они ещё не распакованы: unpack.bat framexml."));
                            return;
                        }
                        mount(details, nodeView(tree));
                    } catch (error) {
                        mount(details, h("div", { class: "banner warn small" }, error.message));
                    }
                };

                picker.addEventListener("change", () => show(picker.value));
                show("");
                return h(
                    "div",
                    {},
                    h("div", { style: { display: "flex", gap: "8px", alignItems: "center" } }, picker),
                    details,
                    h("div", { class: "hint" }, "Дерево читается из исходников FrameXML клиента: видно шаблоны, размеры и все картинки окна. «Взять элемент» вставит такой же элемент в ваш экран, «Взять картинку» — её текстуру."),
                );
            },
        });
    }

    /** Вставить штатный элемент клиента: выбор шаблона из FrameXML и виджет с ним. */
    async function addBlizzardElement() {
        const picked = await pickTemplate("", { full: true });
        if (!picked) return;
        const type = TEMPLATE_TYPES[picked.type] ?? "Frame";
        const patch = { inherits: picked.name, name: picked.name };
        if (picked.size?.x > 0 && picked.size?.y > 0) {
            patch.width = Math.round(picked.size.x);
            patch.height = Math.round(picked.size.y);
        }
        addWidget(type, patch);
        toast(t("Вставлен штатный элемент {1}", { 1: picked.name }), "good");
    }
    function removeWidget(id) {
        const found = findWidget(screen, id);
        if (!found || !found.parent) return;
        found.parent.children = found.parent.children.filter((child) => child.id !== id);
        // Якоря на удалённого — на родителя
        for (const entry of flattenWidgets(screen)) if (entry.widget.anchor?.relativeTo === id) entry.widget.anchor.relativeTo = "parent";
        local.selectedId = found.parent.id;
        refreshAll();
        changed();
    }
    function moveWidget(id, delta) {
        const found = findWidget(screen, id);
        if (!found?.parent) return;
        const list = found.parent.children;
        const index = list.indexOf(found.widget);
        const target = index + delta;
        if (target < 0 || target >= list.length) return;
        list.splice(index, 1);
        list.splice(target, 0, found.widget);
        refreshAll();
        changed();
    }
    function reparent(id, newParentId) {
        const found = findWidget(screen, id);
        const target = findWidget(screen, newParentId);
        if (!found?.parent || !target || !WIDGET_TYPES[target.widget.type]?.container) return;
        // нельзя вложить в себя или своего потомка
        let cursor = target.widget;
        const isDescendant = flattenWidgets(found.widget).some((entry) => entry.widget.id === newParentId);
        if (isDescendant || cursor.id === id) return;
        found.parent.children = found.parent.children.filter((child) => child.id !== id);
        target.widget.children.push(found.widget);
        if (found.widget.anchor?.relativeTo !== "parent") found.widget.anchor.relativeTo = "parent";
        // Кто цеплялся за перенесённого и остался в прежнем контейнере, потерял опору:
        // якорь работает между соседями, и генератор молча откатит их на родителя.
        const siblings = new Set(target.widget.children.map((child) => child.id));
        for (const entry of flattenWidgets(screen)) {
            if (entry.widget.anchor?.relativeTo === id && !siblings.has(entry.widget.id)) entry.widget.anchor.relativeTo = "parent";
        }
        refreshAll();
        changed();
    }
    function pasteWidget() {
        if (!local.clipboard) return;
        const copy = JSON.parse(local.clipboard);
        const parent = containerFor(local.selectedId);
        renameBranch(copy);
        copy.anchor = { ...copy.anchor, relativeTo: "parent" };
        parent.children.push(copy);
        local.selectedId = copy.id;
        refreshAll();
        changed();
    }
    /** Выравнивание относительно родителя: якорь переводится в TOPLEFT-координаты. */
    function alignWidget(id, mode) {
        const found = findWidget(screen, id);
        if (!found?.parent) return;
        const rects = layoutRects(screen);
        const rect = rects.get(id);
        const parentRect = rects.get(found.parent.id);
        if (!rect || !parentRect) return;
        let x = rect.x - parentRect.x;
        let y = rect.y - parentRect.y;
        const pad = 8;
        switch (mode) {
            case "left": x = pad; break;
            case "hcenter": x = (parentRect.width - rect.width) / 2; break;
            case "right": x = parentRect.width - rect.width - pad; break;
            case "top": y = pad; break;
            case "vcenter": y = (parentRect.height - rect.height) / 2; break;
            case "bottom": y = parentRect.height - rect.height - pad; break;
            case "fillWidth": x = pad; found.widget.width = Math.max(4, parentRect.width - pad * 2); break;
            default: return;
        }
        found.widget.anchor = { point: "TOPLEFT", relativeTo: "parent", relativePoint: "TOPLEFT", x: Math.round(x), y: -Math.round(y) };
        refreshAll();
        changed();
    }
    function insertSnippet(snippetId) {
        const snippet = SNIPPETS.find((entry) => entry.id === snippetId);
        if (!snippet) return;
        const parent = containerFor(local.selectedId);
        const widget = snippet.build(uniqueId(snippet.id));
        // якоря детей внутри заготовки уже ссылаются на свои id — заготовка ставится TOPLEFT
        widget.anchor = { point: "TOPLEFT", relativeTo: "parent", relativePoint: "TOPLEFT", x: 16, y: -(24 + parent.children.length * 8) };
        parent.children.push(widget);
        local.selectedId = widget.id;
        refreshAll();
        changed();
    }

    function duplicateWidget(id) {
        const found = findWidget(screen, id);
        if (!found?.parent) return;
        const copy = JSON.parse(JSON.stringify(found.widget));
        renameBranch(copy);
        copy.anchor.x = (Number(copy.anchor.x) || 0) + 12;
        copy.anchor.y = (Number(copy.anchor.y) || 0) - 12;
        found.parent.children.push(copy);
        local.selectedId = copy.id;
        refreshAll();
        changed();
    }

    // ── Дерево ─────────────────────────────────────────────────────────────
    function buildTree() {
        const rows = [];
        for (const { widget, depth } of flattenWidgets(screen)) {
            const spec = WIDGET_TYPES[widget.type];
            rows.push(
                h(
                    "div",
                    {
                        class: `designer-tree-row ${widget.id === local.selectedId ? "active" : ""}`,
                        style: { paddingLeft: `${6 + depth * 14}px` },
                        onClick: () => select(widget.id),
                        title: `${spec?.label ?? widget.type} · ${widget.id}`,
                    },
                    h("span", { class: "designer-tree-icon" }, spec?.icon ?? "•"),
                    // Название виджета придумал пользователь — показываем как есть, без перевода.
                    widget.name
                        ? plain("span", { class: "grow" }, widget.name)
                        : h("span", { class: "grow" }, widget.id === "root" ? "Окно" : widget.id),
                    h("span", { class: "muted small" }, spec?.label ?? widget.type),
                ),
            );
        }
        return rows;
    }

    // ── Свойства ───────────────────────────────────────────────────────────
    const field = (label, control, hint) => h("div", { class: "field designer-field" }, h("label", { class: "title" }, label), control, hint ? h("div", { class: "hint" }, hint) : null);
    const numberInput = (object, key, { min, max, step = 1, after } = {}) => {
        const input = h("input", { type: "number", value: object[key] ?? 0, step: String(step), min: min !== undefined ? String(min) : undefined, max: max !== undefined ? String(max) : undefined });
        input.addEventListener("input", () => {
            object[key] = input.value === "" ? 0 : Number(input.value);
            after?.();
            refreshCanvas();
            changed({ silent: true, merge: `${object.id ?? "screen"}:${key}` });
        });
        return input;
    };
    const textInput = (object, key, { placeholder = "", after } = {}) => {
        const input = h("input", { type: "text", value: object[key] ?? "", placeholder });
        input.addEventListener("input", () => {
            object[key] = input.value;
            after?.();
            refreshCanvas();
            changed({ silent: true, merge: `${object.id ?? "screen"}:${key}` });
        });
        return input;
    };
    const locInput = (object, key) => {
        object[key] = object[key] && typeof object[key] === "object" ? object[key] : { ru: String(object[key] ?? ""), en: "" };
        const ru = h("input", { type: "text", value: object[key].ru ?? "", placeholder: "По-русски" });
        const en = h("input", { type: "text", value: object[key].en ?? "", placeholder: "English (необязательно)" });
        ru.addEventListener("input", () => { object[key].ru = ru.value; refreshCanvas(); refreshTreeSoft(); changed({ silent: true, merge: `${object.id ?? "screen"}:${key}:ru` }); });
        en.addEventListener("input", () => { object[key].en = en.value; changed({ silent: true, merge: `${object.id ?? "screen"}:${key}:en` }); });
        return h("div", { class: "field-row" }, ru, en);
    };
    const refreshTreeSoft = () => refreshTree();
    // Поля со списком и флажки перерисовывают панель свойств собой же — ключ фокуса
    // возвращает курсор в то поле, которое человек только что тронул.
    const selectInput = (object, key, options, { after, numeric = false } = {}) => {
        const select = h("select", { dataset: { focusKey: `prop:${key}` } }, ...options.map((option) => h("option", { value: String(option.value), selected: String(object[key] ?? "") === String(option.value) }, option.label)));
        select.addEventListener("change", () => {
            object[key] = numeric ? Number(select.value) : select.value;
            after?.();
            refreshCanvas();
            refreshProps();
            changed();
        });
        return select;
    };
    const boolInput = (object, key, label, { after } = {}) => {
        const input = h("input", { type: "checkbox", checked: Boolean(object[key]), dataset: { focusKey: `prop:${key}` } });
        input.addEventListener("change", () => {
            object[key] = input.checked;
            after?.();
            refreshCanvas();
            refreshProps();
            changed();
        });
        return h("label", { class: "designer-check" }, input, " ", label);
    };
    const colorInput = (object, key, fallback = [1, 1, 1, 1]) => {
        if (!Array.isArray(object[key]) || object[key].length < 3) object[key] = [...fallback];
        const value = object[key];
        const toHex = () => `#${[0, 1, 2].map((index) => Math.round(Math.min(1, Math.max(0, Number(value[index]) || 0)) * 255).toString(16).padStart(2, "0")).join("")}`;
        const swatch = h("input", { type: "color", value: toHex(), style: { width: "42px", padding: "0", height: "28px" } });
        const alpha = h("input", { type: "number", value: value[3] ?? 1, min: "0", max: "1", step: "0.05", style: { width: "70px" }, title: "Прозрачность 0..1" });
        swatch.addEventListener("input", () => {
            const hex = swatch.value.slice(1);
            value[0] = Math.round((parseInt(hex.slice(0, 2), 16) / 255) * 1000) / 1000;
            value[1] = Math.round((parseInt(hex.slice(2, 4), 16) / 255) * 1000) / 1000;
            value[2] = Math.round((parseInt(hex.slice(4, 6), 16) / 255) * 1000) / 1000;
            refreshCanvas();
            changed();
        });
        alpha.addEventListener("input", () => {
            value[3] = alpha.value === "" ? 1 : Math.min(1, Math.max(0, Number(alpha.value)));
            refreshCanvas();
            changed();
        });
        return h("div", { style: { display: "flex", gap: "6px", alignItems: "center" } }, swatch, h("span", { class: "small muted" }, "прозрачность"), alpha);
    };
    const textureInput = (object, key, { allowClear = true } = {}) => {
        const caption = h("div", { class: "grow small designer-texture-caption" });
        const preview = h("div", { class: "designer-texture-preview" });
        const update = () => {
            const path = object[key] || "";
            caption.textContent = path || t("не выбрана");
            const url = path ? textureUrl(path) : "";
            preview.style.backgroundImage = url ? `url("${url}")` : "none";
        };
        update();
        return h(
            "div",
            {},
            h("div", { class: "picker-value" }, preview, caption),
            h(
                "div",
                { style: { display: "flex", gap: "6px", marginTop: "4px", flexWrap: "wrap" } },
                h("button", { class: "btn small", onClick: async () => { const picked = await pickTexture(object[key], moduleName); if (picked === undefined) return; object[key] = picked; update(); refreshCanvas(); changed(); } }, "Текстура…"),
                h("button", { class: "btn small", onClick: async () => { const picked = await pickIcon(""); if (!picked) return; object[key] = `Interface\\Icons\\${picked}`; update(); refreshCanvas(); changed(); } }, "Иконка…"),
                allowClear ? h("button", { class: "btn small ghost", onClick: () => { object[key] = ""; update(); refreshCanvas(); changed(); } }, "Очистить") : null,
            ),
        );
    };
    const anchorEditor = (widget, parent) => {
        widget.anchor = widget.anchor ?? { point: "TOPLEFT", relativeTo: "parent", relativePoint: "TOPLEFT", x: 0, y: 0 };
        const anchor = widget.anchor;
        const siblings = (parent?.children ?? []).filter((child) => child.id !== widget.id);
        const relativeOptions = [{ value: "parent", label: widget.id === "root" ? "экран (UIParent)" : `родитель (${parent?.name || parent?.id || "окно"})` }, ...siblings.map((child) => ({ value: child.id, label: `сосед: ${child.name || child.id}` }))];
        const points = ANCHOR_POINTS.map((point) => ({ value: point, label: ANCHOR_RU[point] }));
        return h(
            "div",
            {},
            h("div", { class: "field-row" }, field("Точка виджета", selectInput(anchor, "point", points)), field("К точке опоры", selectInput(anchor, "relativePoint", points))),
            field("Опора", selectInput(anchor, "relativeTo", relativeOptions), "К чему крепится: к родителю или к соседнему виджету — тогда при его сдвиге сдвинется и этот."),
            h("div", { class: "field-row" }, field("Смещение X", numberInput(anchor, "x")), field("Смещение Y (вверх +)", numberInput(anchor, "y"))),
        );
    };

    /** Поле «шаблон Blizzard»: текст + выбор из каталога FrameXML. */
    const templateInput = (widget, type) => {
        const input = h("input", { type: "text", value: widget.inherits ?? "", placeholder: "например: PortraitFrameTemplate" });
        input.addEventListener("input", () => { widget.inherits = input.value.trim(); changed(); });
        return h("div", { class: "picker-value" }, input, h("button", { class: "btn small", onClick: async () => { const picked = await pickTemplate(type); if (picked === undefined) return; widget.inherits = picked; input.value = picked; changed(); } }, "…"));
    };
    function buildProps() {
        const found = findWidget(screen, local.selectedId) ?? { widget: screen, parent: null };
        const widget = found.widget;
        const parent = found.parent;
        const spec = WIDGET_TYPES[widget.type] ?? {};
        const isRoot = widget.id === "root";
        const rect = layoutRects(screen).get(widget.id);
        const blocks = [];

        blocks.push(
            h(
                "div",
                { class: "designer-props-head" },
                h("div", {}, h("b", {}, isRoot ? "Окно" : spec.label ?? widget.type), h("span", { class: "muted small" }, ` · ${widget.id}`)),
                rect ? h("div", { class: "muted small" }, `на экране: x ${Math.round(rect.x)}, y ${Math.round(rect.y)}, ${Math.round(rect.width)}×${Math.round(rect.height)}`) : null,
            ),
        );
        if (!isRoot) {
            blocks.push(
                h(
                    "div",
                    { style: { display: "flex", gap: "6px", flexWrap: "wrap", marginBottom: "8px" } },
                    h("button", { class: "btn small", onClick: () => moveWidget(widget.id, -1), title: "Выше в списке (рисуется раньше)" }, "↑"),
                    h("button", { class: "btn small", onClick: () => moveWidget(widget.id, 1), title: "Ниже в списке (рисуется позже, поверх)" }, "↓"),
                    h("button", { class: "btn small", onClick: () => duplicateWidget(widget.id) }, "Дублировать"),
                    h("button", { class: "btn small danger", onClick: () => removeWidget(widget.id) }, "Удалить"),
                ),
            );
            blocks.push(
                h(
                    "div",
                    { class: "chip-row", style: { marginBottom: "8px" }, title: "Выровнять относительно родителя" },
                    ...[["left", "⇤ влево"], ["hcenter", "↔ по центру"], ["right", "⇥ вправо"], ["top", "⤒ вверх"], ["vcenter", "↕ по середине"], ["bottom", "⤓ вниз"], ["fillWidth", "⟷ во всю ширину"]].map(([mode, label]) => h("button", { class: "chip", onClick: () => alignWidget(widget.id, mode) }, label)),
                ),
            );
            const containers = flattenWidgets(screen).filter((entry) => WIDGET_TYPES[entry.widget.type]?.container && entry.widget.id !== widget.id && !flattenWidgets(widget).some((own) => own.widget.id === entry.widget.id));
            const parentSelect = h("select", {}, ...containers.map((entry) => h("option", { value: entry.widget.id, selected: entry.widget.id === parent?.id }, `${"— ".repeat(entry.depth)}${entry.widget.name || (entry.widget.id === "root" ? "Окно" : entry.widget.id)}`)));
            parentSelect.addEventListener("change", () => reparent(widget.id, parentSelect.value));
            blocks.push(field("Внутри", parentSelect));
        }

        blocks.push(field("Название (для кода и дерева)", textInput(widget, "name", { placeholder: isRoot ? "MyWindow" : "например: кнопка ОК", after: () => { if (isRoot) widget.name = pascalCase(widget.name || draft.id); refreshTree(); } }), isRoot ? "Глобальное имя окна в клиенте и create<Имя> в файле логики (латиница). При смене студия правит файл логики сама." : "Подпись для себя; в коде виджет доступен как ui.<id>."));
        blocks.push(h("div", { class: "field-row" }, field("Ширина", numberInput(widget, "width", { min: 1 })), field("Высота", numberInput(widget, "height", { min: 1 }))));
        blocks.push(h("div", { class: "section-title" }, "Положение (якорь)"));
        blocks.push(anchorEditor(widget, parent ?? { id: "screen", children: [] }));

        blocks.push(h("div", { class: "section-title" }, "Свойства"));
        switch (widget.type) {
            case "Frame":
            case "ScrollFrame": {
                const presets = Object.entries(BACKDROP_PRESETS).map(([value, preset]) => ({ value, label: preset.label }));
                blocks.push(field("Фон и рамка", selectInput(widget, "backdrop", presets)));
                if (widget.backdrop === "custom") {
                    widget.backdropCustom = widget.backdropCustom ?? { ...BACKDROP_PRESETS.custom };
                    const custom = widget.backdropCustom;
                    custom.insets = custom.insets ?? { left: 8, right: 8, top: 8, bottom: 8 };
                    blocks.push(field("Файл фона", textureInput(custom, "bgFile")));
                    blocks.push(field("Файл рамки", textureInput(custom, "edgeFile")));
                    blocks.push(h("div", { class: "field-row" }, field("Толщина рамки", numberInput(custom, "edgeSize", { min: 0 })), field("Плитка фона", numberInput(custom, "tileSize", { min: 0 }))));
                    blocks.push(h("div", { class: "field-row" }, field("Отступ слева/справа", numberInput(custom.insets, "left", { after: () => (custom.insets.right = custom.insets.left) })), field("Отступ сверху/снизу", numberInput(custom.insets, "top", { after: () => (custom.insets.bottom = custom.insets.top) }))));
                }
                if (widget.backdrop && widget.backdrop !== "none") {
                    blocks.push(field("Оттенок фона", colorInput(widget, "backdropColor", [1, 1, 1, 1])));
                    blocks.push(field("Оттенок рамки", colorInput(widget, "borderColor", [1, 1, 1, 1])));
                }
                if (widget.type === "ScrollFrame") blocks.push(field("Высота содержимого", numberInput(widget, "contentHeight", { min: 1 }), "Насколько длинная область прокручивается внутри."));
                if (widget.type === "Frame" && !isRoot) blocks.push(field("Шаблон Blizzard (inherits)", templateInput(widget, "Frame"), "Наследовать штатный шаблон из FrameXML клиента: рамка, вкладка, портретная рамка… Предпросмотр покажет схему."));
                if (isRoot) {
                    blocks.push(field("Слой окна", selectInput(widget, "strata", STRATA.map((value) => ({ value, label: value })))));
                    blocks.push(boolInput(widget, "movable", "Можно таскать мышью"));
                    blocks.push(boolInput(widget, "hidden", "Скрыто при входе в игру (открывается командой или из кода)"));
                    blocks.push(boolInput(widget, "closeButton", "Крестик закрытия"));
                    blocks.push(boolInput(widget, "escClose", "Закрывать по Esc"));
                    blocks.push(boolInput(widget, "titleTexture", "Плашка заголовка сверху"));
                    blocks.push(field("Заголовок", locInput(widget, "title")));
                } else {
                    blocks.push(boolInput(widget, "mouse", "Перехватывает мышь (кликабельная область)"));
                }
                break;
            }
            case "Texture": {
                blocks.push(boolInput(widget, "solid", "Сплошной цвет вместо картинки"));
                if (!widget.solid) {
                    blocks.push(field("Текстура", textureInput(widget, "texture")));
                    widget.texCoords = Array.isArray(widget.texCoords) && widget.texCoords.length === 4 ? widget.texCoords : [0, 1, 0, 1];
                    const coords = widget.texCoords;
                    const coordInput = (index, label) => {
                        const holder = { value: coords[index] };
                        const input = numberInput(holder, "value", { min: 0, max: 1, step: 0.01, after: () => (coords[index] = holder.value) });
                        return field(label, input);
                    };
                    blocks.push(h("div", { class: "field-row" }, coordInput(0, "Обрезка: слева (0–1)"), coordInput(1, "справа")));
                    blocks.push(h("div", { class: "field-row" }, coordInput(2, "сверху"), coordInput(3, "снизу")));
                    blocks.push(field("Слой", selectInput(widget, "layer", LAYERS.map((value) => ({ value, label: value })))));
                }
                blocks.push(field(widget.solid ? "Цвет" : "Оттенок (белый — без изменений)", colorInput(widget, "color", [1, 1, 1, 1])));
                break;
            }
            case "Text": {
                blocks.push(field("Текст", locInput(widget, "text")));
                blocks.push(field("Шрифт", selectInput(widget, "font", FONT_OBJECTS.map((font) => ({ value: font.name, label: font.label })))));
                blocks.push(h("div", { class: "field-row" }, field("Размер (0 — как у шрифта)", numberInput(widget, "size", { min: 0 })), field("Обводка", selectInput(widget, "outline", OUTLINES))));
                blocks.push(h("div", { class: "field-row" }, field("По горизонтали", selectInput(widget, "justifyH", JUSTIFY_H)), field("По вертикали", selectInput(widget, "justifyV", JUSTIFY_V))));
                blocks.push(boolInput(widget, "wrap", "Переносить строки"));
                const useColor = h("input", { type: "checkbox", checked: Array.isArray(widget.color) });
                useColor.addEventListener("change", () => { widget.color = useColor.checked ? [1, 1, 1, 1] : null; refreshCanvas(); refreshProps(); changed(); });
                blocks.push(h("label", { class: "designer-check" }, useColor, " Свой цвет текста"));
                if (Array.isArray(widget.color)) blocks.push(field("Цвет", colorInput(widget, "color")));
                blocks.push(h("div", { class: "hint" }, t("Текст меняется из кода: ui.{1}.SetText(\"…\") в файле логики.", { 1: camel(widget.id) })));
                break;
            }
            case "Button": {
                blocks.push(field("Надпись", locInput(widget, "text")));
                blocks.push(field("Вид", selectInput(widget, "template", BUTTON_TEMPLATES)));
                if (widget.template === "custom") {
                    widget.textures = widget.textures ?? { normal: "", pushed: "", highlight: "", disabled: "" };
                    blocks.push(field("Текстура: обычная", textureInput(widget.textures, "normal")));
                    blocks.push(field("Текстура: нажатая", textureInput(widget.textures, "pushed")));
                    blocks.push(field("Текстура: подсветка", textureInput(widget.textures, "highlight")));
                }
                blocks.push(field("Подсказка при наведении", locInput(widget, "tooltip")));
                blocks.push(boolInput(widget, "enabled", "Включена"));
                blocks.push(field("Ещё шаблон Blizzard (inherits)", templateInput(widget, "Button"), "Дополнительно к виду выше — любой шаблон кнопки из FrameXML клиента."));
                blocks.push(h("div", { class: "hint" }, t("Что делает щелчок — в файле логики аддона: обработчик onClick_{1}(ui) студия уже завела.", { 1: camel(widget.id) })));
                break;
            }
            case "CheckButton": {
                blocks.push(field("Подпись", locInput(widget, "text")));
                blocks.push(boolInput(widget, "checked", "Отмечен по умолчанию"));
                blocks.push(field("Шрифт подписи", selectInput(widget, "font", FONT_OBJECTS.map((font) => ({ value: font.name, label: font.label })))));
                blocks.push(h("div", { class: "hint" }, t("Переключение обрабатывается в файле логики: onCheck_{1}(ui).", { 1: camel(widget.id) })));
                break;
            }
            case "EditBox": {
                blocks.push(field("Текст по умолчанию", locInput(widget, "text")));
                blocks.push(boolInput(widget, "numeric", "Только числа"));
                blocks.push(boolInput(widget, "multiline", "Многострочное"));
                blocks.push(boolInput(widget, "autoFocus", "Курсор в поле при показе"));
                blocks.push(field("Макс. символов (0 — без ограничения)", numberInput(widget, "maxLetters", { min: 0 })));
                blocks.push(field("Вид", selectInput(widget, "template", [{ value: "InputBoxTemplate", label: "Стандартная рамка ввода" }, { value: "none", label: "Без рамки" }])));
                break;
            }
            case "StatusBar": {
                blocks.push(field("Текстура полосы", textureInput(widget, "texture")));
                blocks.push(field("Цвет заполнения", colorInput(widget, "color", [0.2, 0.8, 0.2, 1])));
                blocks.push(field("Цвет подложки", colorInput(widget, "background", [0, 0, 0, 0.5])));
                blocks.push(h("div", { class: "field-row" }, field("Минимум", numberInput(widget, "min")), field("Максимум", numberInput(widget, "max"))));
                blocks.push(field("Значение (для предпросмотра)", numberInput(widget, "value")));
                blocks.push(boolInput(widget, "showText", "Показывать «значение / максимум»"));
                blocks.push(
                    h(
                        "div",
                        { class: "hint" },
                        // У заготовок бывает готовая привязка к живым данным: молчать о ней нельзя —
                        // человек не поймёт, почему полоса живёт своей жизнью.
                        widget.bind
                            ? t("Полоса привязана к живым данным ({1}) и обновляется сама. Привязка задаётся в записи экрана, в дизайнере её полей нет.", { 1: widget.bind })
                            : t("Значение полосы задаётся из кода: ui.{1}.SetValue(…) в файле логики.", { 1: camel(widget.id) }),
                    ),
                );
                break;
            }
            case "ItemButton": {
                blocks.push(field("Иконка (если предмет/заклинание не заданы)", textureInput(widget, "icon")));
                const refField = (kind, key, label) => {
                    const caption = h("div", { class: "grow small" }, refBadge(kind, widget[key], { empty: "не задан" }));
                    return field(label, h("div", { class: "picker-value" }, caption,
                        h("button", { class: "btn small", onClick: async () => { const picked = kind === "spell" ? await pickSpell(widget[key]) : await pickDatabaseEntry("item", widget[key]); if (!picked) return; widget[key] = picked.id; refreshProps(); refreshCanvas(); changed(); } }, "…"),
                        widget[key] ? h("button", { class: "btn small ghost", onClick: () => { widget[key] = 0; refreshProps(); refreshCanvas(); changed(); } }, "×") : null));
                };
                blocks.push(refField("item", "itemId", "Предмет (иконка и подсказка из игры)"));
                blocks.push(refField("spell", "spellId", "Заклинание (иконка и подсказка из игры)"));
                blocks.push(field("Число в углу (0 — нет)", numberInput(widget, "count", { min: 0 })));
                blocks.push(boolInput(widget, "tooltip", "Показывать подсказку предмета/заклинания"));
                blocks.push(h("div", { class: "hint" }, `Щелчок вызовет обработчик onClick_${camel(widget.id)}; иконка доступна как ui.${camel(widget.id)}Icon.`));
                break;
            }
            case "DropDown": {
                // Варианты списка ввёл пользователь: только value, иначе h() переведёт их.
                const area = h("textarea", { rows: "4", placeholder: "по одному варианту в строке", value: widget.options ?? "" });
                area.addEventListener("input", () => { widget.options = area.value; refreshCanvas(); changed(); });
                blocks.push(field("Варианты (по одному в строке)", area));
                blocks.push(field("Выбран по умолчанию (номер с 1)", numberInput(widget, "selected", { min: 1 })));
                blocks.push(field("Подпись над списком", locInput(widget, "label")));
                blocks.push(h("div", { class: "hint" }, `Выбор вызовет onSelect_${camel(widget.id)}(ui, номер, текст).`));
                break;
            }
            case "Model": {
                blocks.push(field("Кого показывать", selectInput(widget, "unit", [{ value: "player", label: "игрока (player)" }, { value: "target", label: "цель (target)" }, { value: "pet", label: "питомца (pet)" }, { value: "focus", label: "фокус (focus)" }])));
                blocks.push(field("Или существо по номеру (0 — по юниту выше)", numberInput(widget, "creature", { min: 0 })));
                blocks.push(field("Поворот, радианы", numberInput(widget, "rotation", { step: 0.1 })));
                break;
            }
            case "Slider": {
                blocks.push(field("Подпись", locInput(widget, "label")));
                blocks.push(h("div", { class: "field-row" }, field("Минимум", numberInput(widget, "min")), field("Максимум", numberInput(widget, "max"))));
                blocks.push(h("div", { class: "field-row" }, field("Шаг", numberInput(widget, "step", { min: 0, step: 0.1 })), field("Значение", numberInput(widget, "value"))));
                break;
            }
            default:
                break;
        }
        return blocks;
    }


    // ── Общие настройки экрана (команда открытия) ─────────────────────────
    const settings = draft.params;
    const slashInput = h("input", { type: "text", value: settings.slash ?? "", placeholder: "например: mywindow" });
    slashInput.addEventListener("input", () => { settings.slash = slashInput.value.replace(/^\/+/, ""); changed(); });


    // ── Панель текстур: распакованы ли ─────────────────────────────────────
    const texturesBanner = h("div", {});
    checkTextures(texturesBanner);

    // ── Сборка панели ──────────────────────────────────────────────────────
    const palette = h(
        "div",
        { class: "chip-row", style: { marginBottom: "8px" } },
        ...WIDGET_ORDER.map((type) => h("button", { class: "chip", title: `Добавить: ${WIDGET_TYPES[type].label}`, onClick: () => addWidget(type) }, WIDGET_TYPES[type].icon, " ", WIDGET_TYPES[type].label)),
    );
    const snippetPick = h("select", { style: { width: "auto", maxWidth: "100%" } }, h("option", { value: "" }, "+ Вставить заготовку…"), ...SNIPPETS.map((snippet) => h("option", { value: snippet.id }, snippet.label)));
    snippetPick.addEventListener("change", () => { if (snippetPick.value) insertSnippet(snippetPick.value); snippetPick.value = ""; });
    // Всё, что уже нарисовано в клиенте: элементы FrameXML вставляются как есть,
    // а штатные окна можно разобрать и посмотреть, из чего они собраны.
    const blizzardPick = h(
        "div",
        { style: { display: "flex", gap: "6px", marginTop: "6px", flexWrap: "wrap" } },
        h("button", { class: "btn small", title: "Кнопки, флажки, ползунки, вкладки, рамки — из FrameXML самого клиента", onClick: addBlizzardElement }, "🧩 Штатный элемент…"),
        h("button", { class: "btn small ghost", title: "Посмотреть, из чего собрано штатное окно игры", onClick: () => exploreBlizzardFrame() }, "🔍 Разобрать окно…"),
    );
    const gridPick = h("select", { style: { width: "auto" }, title: "Привязка к сетке при перетаскивании" }, ...[0, 4, 8, 16].map((step) => h("option", { value: String(step), selected: local.grid === step }, step ? `сетка ${step}` : "без сетки")));
    gridPick.addEventListener("change", () => { local.grid = Number(gridPick.value) || 0; });
    const bgInput = h("input", { type: "file", accept: "image/*", style: { display: "none" } });
    bgInput.addEventListener("change", () => {
        const file = bgInput.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
            local.background = String(reader.result);
            try { if (local.background.length < 4_000_000) localStorage.setItem("studio.designer.bg", local.background); } catch { /* большой файл — только в памяти */ }
            refreshCanvas();
        };
        reader.readAsDataURL(file);
    });
    const zoom = h(
        "div",
        { class: "designer-zoom small muted" },
        h("button", { class: "btn small ghost", title: "Отменить (Ctrl+Z)", onClick: () => restoreHistory(-1) }, "↶"),
        h("button", { class: "btn small ghost", title: "Повторить (Ctrl+Y)", onClick: () => restoreHistory(1) }, "↷"),
        gridPick,
        h("button", { class: "btn small ghost", title: "Подложить скриншот игры под макет, чтобы видеть окно в контексте", onClick: () => bgInput.click() }, local.background ? "Фон: сменить" : "Фон: скриншот…"),
        local.background ? h("button", { class: "btn small ghost", onClick: () => { local.background = ""; localStorage.removeItem("studio.designer.bg"); refreshCanvas(); } }, "убрать фон") : null,
        bgInput,
        "Масштаб: ",
        h("button", { class: "btn small ghost", onClick: () => { local.scale = Math.max(0.25, currentScale() - 0.1); refreshCanvas(); } }, "−"),
        h("button", { class: "btn small ghost", onClick: () => { local.scale = 0; refreshCanvas(); } }, "по ширине"),
        h("button", { class: "btn small ghost", onClick: () => { local.scale = Math.min(1.5, currentScale() + 0.1); refreshCanvas(); } }, "+"),
        h("span", { class: "muted small", style: { marginLeft: "10px" } }, "Мышь — перетаскивание, уголок — размер, стрелки — сдвиг на 1 (Shift — 10), Delete — удалить, Ctrl+C/V/D — копировать/вставить/дублировать, Ctrl+Z/Y — отмена/повтор."),
    );

    const root = h(
        "div",
        { class: "designer" },
        h(
            "div",
            { class: "card designer-head" },
            modeBar,
            h("h3", {}, "🖼️ Экран интерфейса"),
            h("div", { class: "field-row" },
                field("Название экрана", locInput(draft, "name")),
                h("div", { class: "field" }, h("label", { class: "title" }, "Идентификатор в модуле"), idInput, h("div", { class: "hint" }, "Имя записи на диске и файла логики. Правка переименовывает экран (запись переезжает), новый экран создаёт только кнопка «+ Новый экран».")),
            ),
            h("div", { class: "field-row" },
                field("Команда чата (без слэша)", slashInput, "Открывает/закрывает окно: /имя. Пусто — только из кода."),
                h(
                    "div",
                    { class: "field" },
                    h("label", { class: "title" }, "Поведение"),
                    h("div", { class: "hint" }, "Дизайнер отвечает только за вид окна. Щелчки, события игры и обмен пакетами с сервером живут в файле логики addon/<id>.logic.ts: студия заводит там по обработчику на каждый элемент, а события и пакеты дописываются в этом же файле руками."),
                ),
            ),
            texturesBanner,
        ),
        h(
            "div",
            { class: "designer-body" },
            h("div", { class: "card designer-side" }, h("div", { class: "section-title" }, "Добавить"), palette, snippetPick, blizzardPick, h("div", { class: "section-title" }, "Дерево"), treeHost),
            h("div", { class: "card designer-center" }, zoom, canvasHost),
            h("div", { class: "card designer-side designer-props" }, propsHost),
        ),
    );

    // Первый рендер после вставки в документ (нужна ширина холста). setTimeout, а не
    // requestAnimationFrame: в скрытой вкладке rAF не срабатывает вовсе.
    setTimeout(() => refreshAll(), 0);
    refreshTree();
    refreshProps();
    return root;
}

function camel(id) {
    const parts = String(id).split(/[^A-Za-z0-9]+/).filter(Boolean);
    return parts.map((part, index) => (index === 0 ? part : part[0].toUpperCase() + part.slice(1))).join("");
}

// ── Текстуры клиента: статус и распаковка ─────────────────────────────────

async function checkTextures(banner) {
    try {
        const status = await api.uiStatus();
        local.textures = { checked: true, extracted: status.extracted ?? 0, running: status.running };
        renderTexturesBanner(banner, status);
    } catch (error) {
        mount(banner, h("div", { class: "banner warn small" }, `Текстуры клиента: ${error.message}`));
    }
}

function renderTexturesBanner(banner, status) {
    if (status.running) {
        mount(banner, h("div", { class: "banner small" }, `Распаковка текстур клиента: ${status.done ?? 0} / ${status.total ?? "?"}… ${status.log?.slice(-1)[0] ?? ""}`));
        setTimeout(() => checkTextures(banner), 2000);
        return;
    }
    if ((status.extracted ?? 0) > 0) {
        mount(banner, h("div", { class: "small muted", style: { marginTop: "4px" } }, `Текстуры клиента распакованы: ${status.extracted} файлов, шрифтов: ${status.fonts ?? 0}. `, h("a", { href: "#", onClick: async (event) => { event.preventDefault(); await startExtract(banner); } }, "обновить")));
        return;
    }
    mount(
        banner,
        h(
            "div",
            { class: "banner warn small" },
            "Текстуры интерфейса ещё не распакованы из клиента — предпросмотр рисует схемы вместо картинок. ",
            h("button", { class: "btn small", style: { marginLeft: "8px" }, onClick: () => startExtract(banner) }, "Распаковать текстуры клиента"),
            status.error ? h("div", { class: "muted", style: { marginTop: "4px" } }, status.error) : null,
        ),
    );
}

async function startExtract(banner) {
    try {
        const status = await api.uiExtract();
        renderTexturesBanner(banner, status);
        toast("Распаковка текстур запущена — займёт минуту-другую", "good");
    } catch (error) {
        toast(error.message, "bad");
    }
}

// ── Выбор шаблона Blizzard из FrameXML ────────────────────────────────────

/** Модальный выбор шаблона (virtual="true") из каталога клиента; возвращает имя или undefined. */
export function pickTemplate(type = "", { full = false } = {}) {
    return modal({
        title: "Шаблон Blizzard (FrameXML клиента)",
        width: "720px",
        body: (close) => {
            const list = h("div", { class: "result-list" }, h("div", { class: "muted" }, "Загрузка…"));
            const search = h("input", { type: "text", placeholder: "Поиск по имени шаблона: Panel, Tab, Portrait, Scroll…" });
            const typeSelect = h("select", { style: { width: "auto" } }, ...["", "Frame", "Button", "CheckButton", "EditBox", "ScrollFrame", "Slider", "StatusBar", "Texture", "FontString"].map((entry) => h("option", { value: entry, selected: entry === type }, entry || "любой тип")));
            const load = async () => {
                try {
                    const status = await api.frameXmlStatus();
                    if (!status.ready && !status.running) {
                        mount(list, h("div", { class: "banner warn small" }, "Исходники FrameXML ещё не распакованы из клиента. ", h("button", { class: "btn small", onClick: async () => { await api.frameXmlExtract(); toast("Распаковка FrameXML запущена", "good"); setTimeout(load, 4000); } }, "Распаковать")));
                        return;
                    }
                    if (status.running) { mount(list, h("div", { class: "muted" }, "Идёт распаковка FrameXML…")); setTimeout(load, 3000); return; }
                    const { items } = await api.frameXmlTemplates(search.value.trim(), typeSelect.value, 200);
                    mount(list, items.length === 0 ? h("div", { class: "muted" }, "Ничего не найдено") : null, ...items.map((item) => h("div", { class: "result-row", onClick: () => close(full ? item : item.name) },
                        h("div", { class: "grow" }, h("div", {}, item.name), h("div", { class: "small muted" }, `${item.type}${item.inherits ? ` ← ${item.inherits}` : ""}${item.size ? ` · ${item.size.x}×${item.size.y}` : ""} · ${String(item.file ?? "").replace(/^.*[\\/]/, "")}`)))));
                } catch (error) {
                    mount(list, h("div", { class: "banner warn small" }, error.message));
                }
            };
            search.addEventListener("input", debounceLocal(load, 250));
            typeSelect.addEventListener("change", load);
            load();
            return h("div", {}, h("div", { style: { display: "flex", gap: "8px", marginBottom: "8px" } }, search, typeSelect), list, h("div", { class: "hint" }, "Имя подставится в inherits при создании фрейма. Дочерние элементы шаблона (например $parentTitle) доступны через _G по имени."));
        },
    });
}
function debounceLocal(callback, delay) { let timer; return (...args) => { clearTimeout(timer); timer = setTimeout(() => callback(...args), delay); }; }

// ── Выбор текстуры ────────────────────────────────────────────────────────

/** Модальный выбор текстуры клиента. Возвращает путь (Interface\...) или undefined. */
export function pickTexture(current, moduleName = "") {
    return modal({
        title: "Текстура",
        width: "820px",
        body: (close) => {
            const grid = h("div", { class: "designer-texture-grid" });
            const search = h("input", { type: "text", placeholder: "Поиск по имени: button, border, background, bar…" });
            const folderSelect = h("select", { style: { width: "auto", maxWidth: "260px" } }, h("option", { value: "" }, "Все папки"));
            const manual = h("input", { type: "text", value: current || "", placeholder: "или введите путь: Interface\\Buttons\\WHITE8X8" });
            const mine = h("div", {});
            let mode = "popular";

            const tile = (path, label, meta) =>
                h(
                    "div",
                    { class: "designer-texture-tile", title: `${path}${meta ? ` (${meta})` : ""}`, onClick: () => close(path) },
                    h("div", { class: "designer-texture-thumb", style: { backgroundImage: `url("${textureUrl(path)}")` } }),
                    h("div", { class: "small" }, label),
                );

            /** Свои картинки модуля: загрузка PNG (студия сделает BLP) и выбор. */
            const loadMine = async () => {
                if (!moduleName) {
                    mount(mine, h("div", { class: "muted small" }, "Свои картинки появляются у модуля — откройте экран внутри модуля."));
                    return;
                }
                const upload = h("input", { type: "file", accept: "image/png", style: { display: "none" } });
                upload.addEventListener("change", async () => {
                    const file = upload.files?.[0];
                    if (!file) return;
                    try {
                        const dataUrl = await new Promise((resolve, reject) => {
                            const reader = new FileReader();
                            reader.onload = () => resolve(String(reader.result));
                            reader.onerror = () => reject(new Error(t("Файл не читается.")));
                            reader.readAsDataURL(file);
                        });
                        const added = await api.addModuleTexture(moduleName, file.name, dataUrl);
                        for (const warning of added.warnings ?? []) toast(warning, "bad");
                        toast(t("Картинка добавлена: {1}", { 1: added.path }), "good");
                        await loadMine();
                    } catch (error) {
                        toast(error.message, "bad");
                    } finally {
                        upload.value = "";
                    }
                });

                let info = { items: [], folder: "", directory: "" };
                try {
                    info = await api.moduleTextures(moduleName);
                } catch (error) {
                    mount(mine, h("div", { class: "banner warn small" }, error.message));
                    return;
                }
                mount(
                    mine,
                    h(
                        "div",
                        { style: { display: "flex", gap: "8px", alignItems: "center", marginBottom: "8px", flexWrap: "wrap" } },
                        upload,
                        h("button", { class: "btn small primary", onClick: () => upload.click() }, "Загрузить PNG…"),
                        h("span", { class: "small muted" }, t("Студия сделает BLP и положит его в {1}", { 1: info.directory || "assets модуля" })),
                    ),
                    info.items.length === 0
                        ? h("div", { class: "muted small" }, "Пока пусто. Возьмите PNG со сторонами 64, 128, 256… — клиент понимает только такие размеры.")
                        : h(
                              "div",
                              { class: "designer-texture-grid" },
                              ...info.items.map((item) =>
                                  h(
                                      "div",
                                      { class: "designer-texture-tile", title: item.path },
                                      h("div", { class: "designer-texture-thumb", style: { backgroundImage: `url("${textureUrl(item.path)}")` }, onClick: () => close(item.path) }),
                                      h(
                                          "div",
                                          { style: { display: "flex", gap: "4px", alignItems: "center" } },
                                          h("div", { class: "small grow", onClick: () => close(item.path) }, item.name),
                                          h(
                                              "button",
                                              {
                                                  class: "btn small ghost",
                                                  title: "Удалить картинку из модуля",
                                                  onClick: async () => {
                                                      // Путь картинки лежит в экранах обычной строкой: удалить молча —
                                                      // значит оставить ссылку в никуда, а в игре зелёный квадрат.
                                                      const used = item.usedBy ?? [];
                                                      const ok = await confirmDialog(
                                                          t("Удалить картинку «{1}»?", { 1: item.name }),
                                                          used.length
                                                              ? t("Её используют экраны: {1}. Там останется ссылка на несуществующую текстуру.", { 1: used.join(", ") })
                                                              : "Файл BLP уйдёт из модуля вместе с исходным PNG. Отменить это нельзя.",
                                                          "Удалить",
                                                      );
                                                      if (!ok) return;
                                                      try {
                                                          await api.removeModuleTexture(moduleName, item.name);
                                                          await loadMine();
                                                      } catch (error) {
                                                          toast(error.message, "bad");
                                                      }
                                                  },
                                              },
                                              "×",
                                          ),
                                      ),
                                  ),
                              ),
                          ),
                );
            };

            const load = async () => {
                if (mode === "mine") {
                    mount(grid);
                    await loadMine();
                    return;
                }
                mount(mine);
                if (mode === "popular" && !search.value.trim() && !folderSelect.value) {
                    mount(grid, ...POPULAR_TEXTURES.map((entry) => tile(entry.path, entry.label)));
                    return;
                }
                try {
                    const result = await api.uiTextures(search.value.trim(), folderSelect.value, 300);
                    const items = result.items ?? [];
                    mount(grid, items.length === 0 ? h("div", { class: "muted" }, "Ничего не найдено. Текстуры распакованы? (см. панель дизайнера)") : null, ...items.map((item) => tile(item.path, item.name, `${item.width}×${item.height}`)));
                } catch (error) {
                    mount(grid, h("div", { class: "banner warn small" }, error.message));
                }
            };
            search.addEventListener("input", () => { mode = "all"; load(); });
            folderSelect.addEventListener("change", () => { mode = "all"; load(); });
            // Папки из разных архивов различаются регистром (Buttons/BUTTONS) — сливаем
            api.uiTextures("", "", 1).then((result) => {
                const merged = new Map();
                for (const folder of result.folders ?? []) {
                    const key = folder.folder.toLowerCase();
                    const known = merged.get(key);
                    if (known) known.count += folder.count;
                    else merged.set(key, { folder: folder.folder, count: folder.count });
                }
                for (const folder of [...merged.values()].sort((a, b) => a.folder.localeCompare(b.folder))) folderSelect.append(h("option", { value: folder.folder }, `${folder.folder} (${folder.count})`));
            }).catch(() => {});
            load();
            const tabs = h("div", { class: "chip-row", style: { marginBottom: "8px" } });
            const drawTabs = () => {
                const chip = (value, label) =>
                    h("button", { class: `chip ${mode === value ? "active" : ""}`, onClick: () => { mode = value; search.value = ""; folderSelect.value = ""; drawTabs(); load(); } }, label);
                mount(tabs, chip("popular", "Популярные"), chip("all", "Все текстуры клиента"), chip("mine", "Мои картинки"));
            };
            drawTabs();

            return h(
                "div",
                {},
                tabs,
                h("div", { style: { display: "flex", gap: "8px", marginBottom: "8px" } }, search, folderSelect),
                grid,
                mine,
                h("div", { style: { display: "flex", gap: "8px", marginTop: "10px" } }, manual, h("button", { class: "btn", onClick: () => close(manual.value.trim()) }, "Взять путь")),
                h("div", { class: "hint" }, "Пути — как в клиенте, без расширения. Свою картинку студия сама переведёт в BLP и положит в assets модуля: в игре она появится после build data (папку assets к клиенту подключает именно она, а не build addon) и перезапуска клиента."),
            );
        },
    });
}

// ── Режим «Изменить стандартный интерфейс» — web/blizzard-editor.mjs ────────

/** Проксирует новый редактор, передавая ему общее состояние и выборщики. */
export function renderBlizzardEditor({ draft, ctx, onChange, idInput }) {
    // ctx нужен для действия «открыть моё окно»: в нём список экранов модуля
    return renderBlizzardEditorImpl({ draft, ctx, onChange, idInput, local, loadCatalog, pickTexture, checkTextures });
}
