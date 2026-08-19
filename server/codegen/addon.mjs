// Печать tswow-аддона (TypeScript → Lua) из экрана дизайнера интерфейса.
//
// Экран превращается в файл addon/generated/ui/<Имя>.ts с функцией
// create<Имя>(handlers): она строит все виджеты штатным WoW API и отдаёт их
// по именам, а поведение (обработчики кнопок, данные с сервера) человек пишет
// в своём файле рядом — его студия не перезаписывает.

import { BACKDROP_PRESETS, BLIZZARD_BUILTIN_ACTIONS, FONT_OBJECTS, pascalCase, walkWidgets } from "../../shared/ui-model.mjs";
import { quote } from "../../shared/model.mjs";
import { commentText, fileHeader, Writer } from "./emit.mjs";

const num = (value, fallback = 0) => (Number.isFinite(Number(value)) ? Number(value) : fallback);
const color = (value, fallback = [1, 1, 1, 1]) => {
    const list = Array.isArray(value) && value.length >= 3 ? value : fallback;
    return [0, 1, 2, 3].map((index) => Math.round(num(list[index], index === 3 ? 1 : 1) * 1000) / 1000).join(", ");
};
const texturePath = (value) => String(value ?? "").replace(/\//g, "\\").replace(/\.blp$/i, "");
const tsPath = (value) => quote(texturePath(value)); // quote() экранирует обратные слэши

/**
 * Слова, которыми переменную не назвать: `const class = ...` не компилируется.
 * Список — только настоящие зарезервированные слова (включая строгий режим).
 */
const RESERVED = new Set([
    "await", "break", "case", "catch", "class", "const", "continue", "debugger", "default", "delete", "do", "else",
    "enum", "export", "extends", "false", "finally", "for", "function", "if", "implements", "import", "in",
    "instanceof", "interface", "let", "new", "null", "package", "private", "protected", "public", "return", "static",
    "super", "switch", "this", "throw", "true", "try", "typeof", "var", "void", "while", "with", "yield", "eval", "arguments",
]);

/** Идентификатор TypeScript из id виджета. */
export function variableName(id) {
    const camel = String(id || "widget")
        .split(/[^A-Za-z0-9А-Яа-яЁё]+/)
        .filter(Boolean)
        .map((part, index) => (index === 0 ? part : part.replace(/^./, (char) => char.toUpperCase())))
        .join("");
    const clean = pascalCase(camel).replace(/^./, (char) => char.toLowerCase());
    if (/^[0-9]/.test(clean)) return `w${clean}`;
    if (RESERVED.has(clean)) return `${clean}Widget`;
    return clean || "widget";
}

/** Локализованный текст: tr(ru, en) — если английского нет, везде русский. */
function locCall(value) {
    const ru = String(value?.ru ?? "");
    const en = String(value?.en ?? "");
    if (!en || en === ru) return quote(ru);
    return `tr(${quote(ru)}, ${quote(en)})`;
}

function fontObjectFor(name) {
    return FONT_OBJECTS.find((font) => font.name === name) ?? FONT_OBJECTS[0];
}

/** Дети в порядке, где виджет-опора якоря создаётся раньше ссылающегося. */
function orderedChildren(children) {
    const list = Array.isArray(children) ? children : [];
    const ids = new Set(list.map((child) => child.id));
    // Готовность считаем по самим виджетам, а не по id: у двух детей id может совпасть,
    // и тогда второй просто не попадал в код — виджет исчезал из экрана молча.
    const done = new Set();
    const readyIds = new Set();
    const result = [];
    let guard = 0;
    while (result.length < list.length && guard++ < 100) {
        for (const child of list) {
            if (done.has(child)) continue;
            const relative = child.anchor?.relativeTo;
            if (relative && relative !== "parent" && ids.has(relative) && !readyIds.has(relative)) continue;
            done.add(child);
            readyIds.add(child.id);
            result.push(child);
        }
        // цикл ссылок — добираем что осталось как есть
        if (result.length < list.length && ![...list].some((child) => !done.has(child) && (!child.anchor?.relativeTo || child.anchor.relativeTo === "parent" || readyIds.has(child.anchor.relativeTo)))) {
            for (const child of list) if (!done.has(child)) { done.add(child); readyIds.add(child.id); result.push(child); }
        }
    }
    return result;
}

/**
 * Печать экрана.
 * @param {object} ir  { id, screen: rootWidget, name, slash, packets }
 */
export function emitAddonScreen(ir, moduleName, warnings = []) {
    const root = ir.screen;
    const screenName = pascalCase(ir.screenName || root.name || ir.id);
    const writer = new Writer();
    const widgets = []; // { id, variable, type, tsType }
    const handlers = []; // { name, signature, comment }
    const usedVariables = new Set();

    const uniqueVariable = (id) => {
        let base = variableName(id);
        let candidate = base;
        let counter = 2;
        while (usedVariables.has(candidate)) candidate = `${base}${counter++}`;
        usedVariables.add(candidate);
        return candidate;
    };
    usedVariables.add("root");
    // Глобальное имя фрейма тоже должно быть своим у каждого виджета: по нему клиент
    // находит части шаблонов (_G[имя + "IconTexture"] и подобные).
    const usedGlobals = new Set();
    const uniqueGlobal = (base) => {
        let candidate = base;
        let counter = 2;
        while (usedGlobals.has(candidate)) candidate = `${base}${counter++}`;
        usedGlobals.add(candidate);
        return candidate;
    };
    // Имена: якоря и действия ищут виджет по id (берём первый одноимённый), а объявляется
    // каждый виджет отдельно — иначе два виджета с одним id дали бы два `const` с одним именем.
    const varOf = new Map();
    const varOfWidget = new Map();
    walkWidgets(root, (widget) => {
        const variable = widget === root ? "root" : uniqueVariable(widget.id);
        varOfWidget.set(widget, variable);
        if (varOf.has(widget.id)) warnings.push(`Идентификатор «${widget.id}» в экране повторяется — второму виджету дано имя ${variable}.`);
        else varOf.set(widget.id, variable);
    });

    const tsTypeOf = (widget) => ({
        Frame: "WoWAPI.Frame", Texture: "WoWAPI.Texture", Text: "WoWAPI.FontString", Button: "WoWAPI.Button",
        CheckButton: "WoWAPI.CheckButton", EditBox: "WoWAPI.EditBox", StatusBar: "WoWAPI.StatusBar", Slider: "WoWAPI.Slider", ScrollFrame: "WoWAPI.ScrollFrame",
        ItemButton: "WoWAPI.Button", DropDown: "WoWAPI.Frame", Model: "WoWAPI.PlayerModel",
    })[widget.type] ?? "WoWAPI.Frame";

    const anchorLine = (variable, widget, parentVariable, siblingVars) => {
        const anchor = widget.anchor ?? { point: "CENTER", relativeTo: "parent", relativePoint: "CENTER", x: 0, y: 0 };
        const relative = anchor.relativeTo && anchor.relativeTo !== "parent" && siblingVars.has(anchor.relativeTo) ? siblingVars.get(anchor.relativeTo) : parentVariable;
        return `${variable}.SetPoint(${quote(anchor.point || "CENTER")}, ${relative}, ${quote(anchor.relativePoint || anchor.point || "CENTER")}, ${num(anchor.x)}, ${num(anchor.y)});`;
    };

    const backdropLines = (variable, widget) => {
        const key = widget.backdrop ?? "none";
        const preset = key === "custom" ? { ...BACKDROP_PRESETS.custom, ...(widget.backdropCustom ?? {}) } : BACKDROP_PRESETS[key];
        if (!preset || (!preset.bgFile && !preset.edgeFile)) return [];
        const insets = preset.insets ?? { left: 0, right: 0, top: 0, bottom: 0 };
        const lines = [
            `${variable}.SetBackdrop({`,
            `    bgFile: ${tsPath(preset.bgFile)},`,
            `    edgeFile: ${tsPath(preset.edgeFile)},`,
            `    tile: ${preset.tile ? "true" : "false"},`,
            `    tileSize: ${num(preset.tileSize)},`,
            `    edgeSize: ${num(preset.edgeSize)},`,
            `    insets: { left: ${num(insets.left)}, right: ${num(insets.right)}, top: ${num(insets.top)}, bottom: ${num(insets.bottom)} },`,
            "});",
        ];
        if (widget.backdropColor) lines.push(`${variable}.SetBackdropColor(${color(widget.backdropColor)});`);
        if (widget.borderColor && preset.edgeFile) lines.push(`(${variable} as any).SetBackdropBorderColor(${color(widget.borderColor)}); // метода нет в типах, в клиенте есть`);
        return lines;
    };

    const fontLines = (variable, widget, defaultFont) => {
        const lines = [];
        const fontName = widget.font || defaultFont;
        if (num(widget.size) > 0) lines.push(`${variable}.SetFont(fontFile(${quote(fontName)}), ${num(widget.size)}${widget.outline ? `, ${quote(widget.outline)}` : ""});`);
        else if (widget.outline) lines.push(`${variable}.SetFont(fontFile(${quote(fontName)}), ${fontObjectFor(fontName).size}, ${quote(widget.outline)});`);
        if (Array.isArray(widget.color) && widget.color.length >= 3) lines.push(`${variable}.SetTextColor(${color(widget.color)});`);
        return lines;
    };

    const bindings = []; // { widget, variable, kind }
    const conditioned = []; // { widget, variable } — виджеты с условиями показа/оформления
    let usesScreensRegistry = false;

    /** Строки кода действия кнопки (внутри OnClick). Ссылки на другие виджеты — через ui.*, они заполняются позже. */
    const actionCode = (action, widget, label) => {
        switch (action?.type) {
            case "close":
                return ["root.Hide();"];
            case "toggleWidget": {
                if (!action.target || !varOf.has(action.target)) { warnings.push(`«${label}»: у действия «показать/скрыть» не выбран виджет.`); return []; }
                const target = varOf.get(action.target);
                return [`if (ui.${target}.IsShown()) ui.${target}.Hide(); else ui.${target}.Show();`];
            }
            case "showScreen": {
                if (!action.screen) { warnings.push(`«${label}»: у действия «открыть экран» не выбран экран.`); return []; }
                usesScreensRegistry = true;
                const target = `${pascalCase(action.screenName || action.screen)}Screen`;
                return [`const target = _G[${quote(target)}] as { toggle: () => void } | undefined; // экран регистрируется в _G при создании`, "if (target) target.toggle();"];
            }
            case "chat":
                return [`print(${locCall(action.text)});`];
            case "sendPacket": {
                const opcode = num(action.opcode) > 0 ? num(action.opcode) : num(ir.packets?.opcodeOut);
                const lines = [`const packet = CreateCustomPacket(${opcode}, 0);`];
                if (action.valueFrom && varOf.has(action.valueFrom)) lines.push(`packet.WriteDouble(Number(ui.${varOf.get(action.valueFrom)}.GetText()) || 0);`);
                else lines.push(`packet.WriteDouble(${num(action.value)});`);
                lines.push("packet.Send();");
                if (!opcode) warnings.push(`«${label}»: у действия «отправить пакет» опкод 0 — задайте его в настройках экрана или действия.`);
                return lines;
            }
            default:
                return [];
        }
    };

    // ── Печать одного виджета (рекурсивно) ─────────────────────────────────
    const emitWidget = (widget, parentVariable, containerVariable, siblingVars, indent) => {
        const variable = varOfWidget.get(widget) ?? varOf.get(widget.id);
        const pad = " ".repeat(indent);
        const line = (text) => writer.line(`${pad}${text}`);
        const globalName = widget === root ? screenName : uniqueGlobal(`${screenName}${pascalCase(widget.id)}`);
        const width = num(widget.width, 100);
        const height = num(widget.height, 20);
        widgets.push({ id: widget.id, variable, type: widget.type, tsType: tsTypeOf(widget) });
        const label = widget.name || widget.id;
        if (Array.isArray(widget.conditions) && widget.conditions.length && widget.id !== root.id) conditioned.push({ widget, variable });
        writer.blank();
        line(`// ${commentText(label)} (${widget.type})`);

        switch (widget.type) {
            case "Frame": {
                line(`const ${variable} = CreateFrame("Frame", ${quote(globalName)}, ${containerVariable}${widget.inherits ? `, ${quote(String(widget.inherits))}` : ""});`);
                line(`${variable}.SetSize(${width}, ${height});`);
                if (widget.id !== root.id) line(anchorLine(variable, widget, parentVariable, siblingVars));
                for (const text of backdropLines(variable, widget)) line(text);
                if (widget.mouse || widget.movable) line(`${variable}.EnableMouse(true);`);
                if (widget.movable) {
                    line(`${variable}.SetMovable(true);`);
                    line(`${variable}.RegisterForDrag("LeftButton");`);
                    line(`${variable}.SetScript("OnDragStart", () => ${variable}.StartMoving());`);
                    line(`${variable}.SetScript("OnDragStop", () => ${variable}.StopMovingOrSizing());`);
                }
                if (widget.strata) line(`${variable}.SetFrameStrata(${quote(widget.strata)});`);
                if (num(widget.alpha, 1) !== 1) line(`${variable}.SetAlpha(${num(widget.alpha, 1)});`);
                break;
            }
            case "ScrollFrame": {
                line(`const ${variable} = CreateFrame("ScrollFrame", ${quote(globalName)}, ${containerVariable}, "UIPanelScrollFrameTemplate");`);
                line(`${variable}.SetSize(${width}, ${height});`);
                line(anchorLine(variable, widget, parentVariable, siblingVars));
                line(`const ${variable}Content = CreateFrame("Frame", ${quote(`${globalName}Content`)}, ${variable});`);
                line(`${variable}Content.SetSize(${Math.max(1, width - 24)}, ${num(widget.contentHeight, height)});`);
                line(`${variable}.SetScrollChild(${variable}Content);`);
                break;
            }
            case "Texture": {
                line(`const ${variable} = ${containerVariable}.CreateTexture(${quote(globalName)}, ${quote(widget.layer || "ARTWORK")});`);
                line(`${variable}.SetSize(${width}, ${height});`);
                line(anchorLine(variable, widget, parentVariable, siblingVars));
                if (widget.solid) line(`${variable}.SetTexture(${color(widget.color)});`);
                else {
                    if (widget.texture) line(`${variable}.SetTexture(${tsPath(widget.texture)});`);
                    else warnings.push(`«${label}»: у картинки не выбран файл текстуры.`);
                    const coords = Array.isArray(widget.texCoords) && widget.texCoords.length === 4 ? widget.texCoords.map((value) => num(value)) : [0, 1, 0, 1];
                    if (coords.join(",") !== "0,1,0,1") line(`${variable}.SetTexCoord(${coords.join(", ")});`);
                    if (Array.isArray(widget.color) && widget.color.join(",") !== "1,1,1,1") line(`${variable}.SetVertexColor(${color(widget.color)});`);
                }
                break;
            }
            case "Text": {
                if (widget.bind && widget.bind !== "none") bindings.push({ widget, variable, kind: "text" });
                const font = widget.font || "GameFontNormal";
                line(`const ${variable} = ${containerVariable}.CreateFontString(${quote(globalName)}, "OVERLAY", ${quote(font)});`);
                line(`${variable}.SetSize(${width}, ${height});`);
                line(anchorLine(variable, widget, parentVariable, siblingVars));
                if (widget.justifyH && widget.justifyH !== "CENTER") line(`${variable}.SetJustifyH(${quote(widget.justifyH)});`);
                if (widget.justifyV && widget.justifyV !== "MIDDLE") line(`${variable}.SetJustifyV(${quote(widget.justifyV)});`);
                for (const text of fontLines(variable, widget, font)) line(text);
                if (widget.wrap === false) line(`${variable}.SetWordWrap(false);`);
                line(`${variable}.SetText(${locCall(widget.text)});`);
                break;
            }
            case "Button": {
                const template = widget.template && widget.template !== "custom" ? widget.template : "";
                const action = widget.action ?? { type: "custom" };
                const secure = ["castSpell", "useItem", "macro"].includes(action.type);
                // Заклинания/предметы/макросы из аддона можно применять только через защищённый шаблон
                const templates = [secure ? "SecureActionButtonTemplate" : "", template, widget.inherits ? String(widget.inherits) : ""].filter(Boolean).join(", ");
                line(`const ${variable} = CreateFrame("Button", ${quote(globalName)}, ${containerVariable}${templates ? `, ${quote(templates)}` : ""});`);
                if (secure) {
                    const attr = { castSpell: ["spell", "spell", action.spell], useItem: ["item", "item", action.item], macro: ["macro", "macrotext", action.macro] }[action.type];
                    line(`// Защищённое действие: клиент выполняет его сам по атрибутам (работает и в бою, если задано вне боя)`);
                    line(`${variable}.SetAttribute("type", ${quote(attr[0])});`);
                    line(`${variable}.SetAttribute(${quote(attr[1])}, ${quote(String(attr[2] ?? ""))});`);
                    if (!attr[2]) warnings.push(`«${label}»: у действия кнопки не задано, что применять.`);
                }
                if (template !== "UIPanelCloseButton") line(`${variable}.SetSize(${width}, ${height});`);
                line(anchorLine(variable, widget, parentVariable, siblingVars));
                if (!template) {
                    const textures = widget.textures ?? {};
                    if (textures.normal) line(`${variable}.SetNormalTexture(${tsPath(textures.normal)});`);
                    if (textures.pushed) line(`${variable}.SetPushedTexture(${tsPath(textures.pushed)});`);
                    if (textures.highlight) line(`${variable}.SetHighlightTexture(${tsPath(textures.highlight)});`);
                    if (textures.disabled) line(`${variable}.SetDisabledTexture(${tsPath(textures.disabled)});`);
                    line(`${variable}.SetNormalFontObject("GameFontNormal");`);
                    line(`${variable}.SetHighlightFontObject("GameFontHighlight");`);
                    line(`${variable}.SetDisabledFontObject("GameFontDisable");`);
                }
                if (widget.text?.ru && template !== "UIPanelCloseButton") line(`${variable}.SetText(${locCall(widget.text)});`);
                if (widget.enabled === false) line(`${variable}.Disable();`);
                if (widget.tooltip?.ru) {
                    line(`${variable}.SetScript("OnEnter", () => { GameTooltip.SetOwner(${variable}, "ANCHOR_RIGHT"); GameTooltip.SetText(${locCall(widget.tooltip)}); GameTooltip.Show(); });`);
                    line(`${variable}.SetScript("OnLeave", () => GameTooltip.Hide());`);
                }
                const handler = `onClick_${variable}`;
                handlers.push({ name: handler, signature: `(ui: ${screenName}Widgets, button: WoWAPI.Button) => void`, comment: `щелчок по «${widget.text?.ru || label}»` });
                const inline = actionCode(action, widget, label);
                if (secure) {
                    // OnClick у секьюрной кнопки занят шаблоном — свой код вешаем через PostClick
                    line(`${variable}.SetScript("PostClick" as any, () => { if (handlers.${handler}) handlers.${handler}(ui, ${variable}); });`);
                } else {
                    line(`${variable}.SetScript("OnClick", () => {`);
                    for (const text of inline) line(`    ${text}`);
                    line(`    if (handlers.${handler}) handlers.${handler}(ui, ${variable});`);
                    line("});");
                }
                break;
            }
            case "CheckButton": {
                line(`const ${variable} = CreateFrame("CheckButton", ${quote(globalName)}, ${containerVariable}, "UICheckButtonTemplate");`);
                line(`${variable}.SetSize(${width}, ${height});`);
                line(anchorLine(variable, widget, parentVariable, siblingVars));
                if (widget.checked) line(`${variable}.SetChecked(true);`);
                if (widget.text?.ru) {
                    line(`const ${variable}Label = ${containerVariable}.CreateFontString(${quote(`${globalName}Label`)}, "OVERLAY", ${quote(widget.font || "GameFontNormalSmall")});`);
                    line(`${variable}Label.SetPoint("LEFT", ${variable}, "RIGHT", 2, 0);`);
                    line(`${variable}Label.SetText(${locCall(widget.text)});`);
                }
                const handler = `onCheck_${variable}`;
                handlers.push({ name: handler, signature: `(ui: ${screenName}Widgets, checked: boolean) => void`, comment: `переключение «${widget.text?.ru || label}»` });
                line(`${variable}.SetScript("OnClick", () => {`);
                if (widget.action?.type === "toggleWidget" && widget.action.target && varOf.has(widget.action.target)) {
                    line(`    // Флажок показывает/прячет виджет «${commentText(widget.action.target)}»`);
                    line(`    if (${variable}.GetChecked()) ui.${varOf.get(widget.action.target)}.Show(); else ui.${varOf.get(widget.action.target)}.Hide();`);
                }
                line(`    if (handlers.${handler}) handlers.${handler}(ui, ${variable}.GetChecked() ? true : false);`);
                line("});");
                break;
            }
            case "EditBox": {
                const template = widget.template === "none" ? "" : widget.template || "InputBoxTemplate";
                line(`const ${variable} = CreateFrame("EditBox", ${quote(globalName)}, ${containerVariable}${template ? `, ${quote(template)}` : ""});`);
                line(`${variable}.SetSize(${width}, ${height});`);
                line(anchorLine(variable, widget, parentVariable, siblingVars));
                line(`${variable}.SetAutoFocus(${widget.autoFocus ? "true" : "false"});`);
                if (widget.font) line(`${variable}.SetFontObject(${quote(widget.font)});`);
                if (widget.numeric) line(`${variable}.SetNumeric();`);
                if (num(widget.maxLetters) > 0) line(`${variable}.SetMaxLetters(${num(widget.maxLetters)});`);
                if (widget.multiline) line(`${variable}.SetMultiLine(true);`);
                if (widget.text?.ru) line(`${variable}.SetText(${locCall(widget.text)});`);
                const enter = `onEnter_${variable}`;
                const change = `onChange_${variable}`;
                handlers.push({ name: enter, signature: `(ui: ${screenName}Widgets, text: string) => void`, comment: `Enter в поле «${label}»` });
                handlers.push({ name: change, signature: `(ui: ${screenName}Widgets, text: string) => void`, comment: `изменение текста в поле «${label}»` });
                line(`${variable}.SetScript("OnEnterPressed", () => { if (handlers.${enter}) handlers.${enter}(ui, ${variable}.GetText()); ${variable}.ClearFocus(); });`);
                line(`${variable}.SetScript("OnEscapePressed", () => ${variable}.ClearFocus());`);
                line(`${variable}.SetScript("OnTextChanged", () => { if (handlers.${change}) handlers.${change}(ui, ${variable}.GetText()); });`);
                break;
            }
            case "StatusBar": {
                if (widget.bind && widget.bind !== "none") bindings.push({ widget, variable, kind: "bar" });
                line(`const ${variable} = CreateFrame("StatusBar", ${quote(globalName)}, ${containerVariable});`);
                line(`${variable}.SetSize(${width}, ${height});`);
                line(anchorLine(variable, widget, parentVariable, siblingVars));
                line(`${variable}.SetStatusBarTexture(${tsPath(widget.texture || "Interface\\TargetingFrame\\UI-StatusBar")});`);
                line(`${variable}.SetStatusBarColor(${color(widget.color, [0.2, 0.8, 0.2, 1])});`);
                line(`${variable}.SetMinMaxValues(${num(widget.min)}, ${num(widget.max, 100)});`);
                line(`${variable}.SetValue(${num(widget.value)});`);
                if (widget.background) {
                    line(`const ${variable}Bg = ${variable}.CreateTexture(${quote(`${globalName}Bg`)}, "BACKGROUND");`);
                    line(`${variable}Bg.SetAllPoints(${variable});`);
                    line(`${variable}Bg.SetTexture(${color(widget.background, [0, 0, 0, 0.5])});`);
                }
                if (widget.showText) {
                    line(`const ${variable}Text = ${variable}.CreateFontString(${quote(`${globalName}Text`)}, "OVERLAY", ${quote(widget.font || "GameFontHighlightSmall")});`);
                    line(`${variable}Text.SetPoint("CENTER", ${variable}, "CENTER", 0, 0);`);
                    line(`${variable}Text.SetText(${quote(`${num(widget.value)} / ${num(widget.max, 100)}`)});`);
                    widgets.push({ id: `${widget.id}-text`, variable: `${variable}Text`, type: "Text", tsType: "WoWAPI.FontString" });
                }
                break;
            }
            case "Slider": {
                line(`const ${variable} = CreateFrame("Slider", ${quote(globalName)}, ${containerVariable}, "OptionsSliderTemplate");`);
                line(`${variable}.SetSize(${width}, ${height});`);
                line(anchorLine(variable, widget, parentVariable, siblingVars));
                line(`${variable}.SetMinMaxValues(${num(widget.min)}, ${num(widget.max, 100)});`);
                line(`${variable}.SetValueStep(${num(widget.step, 1) || 1});`);
                line(`${variable}.SetValue(${num(widget.value)});`);
                line(`(_G[${quote(`${globalName}Low`)}] as WoWAPI.FontString).SetText(${quote(String(num(widget.min)))});`);
                line(`(_G[${quote(`${globalName}High`)}] as WoWAPI.FontString).SetText(${quote(String(num(widget.max, 100)))});`);
                line(`(_G[${quote(`${globalName}Text`)}] as WoWAPI.FontString).SetText(${locCall(widget.label)});`);
                const handler = `onValue_${variable}`;
                handlers.push({ name: handler, signature: `(ui: ${screenName}Widgets, value: number) => void`, comment: `движение ползунка «${widget.label?.ru || label}»` });
                line(`${variable}.SetScript("OnValueChanged", () => { if (handlers.${handler}) handlers.${handler}(ui, ${variable}.GetValue()); });`);
                break;
            }
            case "ItemButton": {
                line(`const ${variable} = CreateFrame("Button", ${quote(globalName)}, ${containerVariable}, "ItemButtonTemplate");`);
                line(`${variable}.SetSize(${width}, ${height});`);
                line(anchorLine(variable, widget, parentVariable, siblingVars));
                line(`const ${variable}Icon = _G[${quote(`${globalName}IconTexture`)}] as WoWAPI.Texture;`);
                if (num(widget.itemId) > 0) line(`${variable}Icon.SetTexture(GetItemIcon(${num(widget.itemId)}));`);
                else if (num(widget.spellId) > 0) {
                    line(`const [, , ${variable}SpellIcon] = GetSpellInfo(${num(widget.spellId)});`);
                    line(`${variable}Icon.SetTexture(${variable}SpellIcon);`);
                } else if (widget.icon) line(`${variable}Icon.SetTexture(${tsPath(widget.icon)});`);
                if (num(widget.count) > 0) line(`(_G[${quote(`${globalName}Count`)}] as WoWAPI.FontString).SetText(${quote(String(num(widget.count)))});`);
                if (widget.tooltip !== false && (num(widget.itemId) > 0 || num(widget.spellId) > 0)) {
                    line(`${variable}.SetScript("OnEnter", () => { GameTooltip.SetOwner(${variable}, "ANCHOR_RIGHT"); ${num(widget.itemId) > 0 ? `GameTooltip.SetHyperlink("item:${num(widget.itemId)}");` : `GameTooltip.SetSpellByID(${num(widget.spellId)});`} GameTooltip.Show(); });`);
                    line(`${variable}.SetScript("OnLeave", () => GameTooltip.Hide());`);
                }
                const handler = `onClick_${variable}`;
                handlers.push({ name: handler, signature: `(ui: ${screenName}Widgets, button: WoWAPI.Button) => void`, comment: `щелчок по ячейке «${label}»` });
                line(`${variable}.SetScript("OnClick", () => { if (handlers.${handler}) handlers.${handler}(ui, ${variable}); });`);
                widgets.push({ id: `${widget.id}-icon`, variable: `${variable}Icon`, type: "Texture", tsType: "WoWAPI.Texture" });
                break;
            }
            case "DropDown": {
                const options = String(widget.options ?? "").split(/\r?\n/).map((text) => text.trim()).filter(Boolean);
                line(`const ${variable} = CreateFrame("Frame", ${quote(globalName)}, ${containerVariable}, "UIDropDownMenuTemplate");`);
                line(anchorLine(variable, widget, parentVariable, siblingVars));
                line(`UIDropDownMenu_SetWidth(${variable}, ${Math.max(40, width - 40)});`);
                line(`const ${variable}Options = [${options.map((text) => quote(text)).join(", ")}];`);
                const handler = `onSelect_${variable}`;
                handlers.push({ name: handler, signature: `(ui: ${screenName}Widgets, index: number, text: string) => void`, comment: `выбор в списке «${label}» (index с 1)` });
                line(`UIDropDownMenu_Initialize(${variable}, () => {`);
                line(`    ${variable}Options.forEach((text, index) => {`);
                line("        const info = UIDropDownMenu_CreateInfo();");
                line("        info.text = text;");
                line(`        info.func = () => { UIDropDownMenu_SetSelectedID(${variable}, index + 1); if (handlers.${handler}) handlers.${handler}(ui, index + 1, text); };`);
                line("        UIDropDownMenu_AddButton(info);");
                line("    });");
                line("});");
                line(`UIDropDownMenu_SetSelectedID(${variable}, ${Math.max(1, num(widget.selected, 1))});`);
                if (widget.label?.ru) {
                    line(`const ${variable}Label = ${containerVariable}.CreateFontString(${quote(`${globalName}Label`)}, "OVERLAY", "GameFontNormalSmall");`);
                    line(`${variable}Label.SetPoint("BOTTOMLEFT", ${variable}, "TOPLEFT", 16, 2);`);
                    line(`${variable}Label.SetText(${locCall(widget.label)});`);
                }
                if (options.length === 0) warnings.push(`«${label}»: у выпадающего списка нет вариантов.`);
                break;
            }
            case "Model": {
                line(`const ${variable} = CreateFrame("PlayerModel", ${quote(globalName)}, ${containerVariable});`);
                line(`${variable}.SetSize(${width}, ${height});`);
                line(anchorLine(variable, widget, parentVariable, siblingVars));
                if (num(widget.creature) > 0) line(`${variable}.SetCreature(${num(widget.creature)});`);
                else line(`${variable}.SetUnit(${quote(widget.unit || "player")});`);
                if (num(widget.rotation)) line(`${variable}.SetRotation(${num(widget.rotation)});`);
                if (!num(widget.creature)) line(`root.HookScript("OnShow", () => ${variable}.SetUnit(${quote(widget.unit || "player")})); // модель обновляется при показе`);
                break;
            }
            default:
                warnings.push(`«${label}»: тип виджета «${widget.type}» пока не поддерживается генератором — пропущен.`);
                return;
        }

        // Дети: контейнер для них — сам виджет (у ScrollFrame — его содержимое)
        const children = orderedChildren(widget.children);
        if (children.length) {
            const childContainer = widget.type === "ScrollFrame" ? `${variable}Content` : variable;
            const vars = new Map(children.map((child) => [child.id, varOf.get(child.id)]));
            for (const child of children) emitWidget(child, childContainer, childContainer, vars, indent);
        }
    };

    // ── Заголовок файла и служебные функции ────────────────────────────────
    writer.line(fileHeader(`Интерфейс «${ir.name?.ru || screenName}» — макет из дизайнера студии.`, moduleName).trimEnd());
    writer.blank();
    writer.line("/** Русский или английский текст по локали клиента (без английского — всегда русский). */");
    writer.line('const RU = GetLocale() == "ruRU";');
    writer.line("function tr(ru: string, en: string): string { return RU || en == \"\" ? ru : en; }");
    writer.line("/** Файл шрифта стандартного шрифт-объекта (для SetFont с другим размером). */");
    writer.line("function fontFile(fontObject: string): string { return (_G[fontObject] as WoWAPI.FontInstance).GetFont()[0]; }");
    writer.line("// Функции клиента, которых нет в типах tswow (объявляем — вызываем напрямую, без _G: см. гочи tstl)");
    writer.line("declare function GetZoneText(): string;");
    writer.line("declare function GetSubZoneText(): string;");
    writer.line("declare function UnitXP(unit: string): number;");
    writer.line("declare function UnitXPMax(unit: string): number;");
    writer.line("declare function date(format: string): string;");
    writer.line("declare function UIDropDownMenu_SetSelectedID(dropdown: WoWAPI.Frame, id: number): void;");
    writer.line("declare function UnitAffectingCombat(unit: string): boolean;");
    writer.line("declare function UnitCanAttack(unit: string, other: string): boolean;");
    writer.line("declare function IsMounted(): boolean;");
    writer.line("declare function IsResting(): boolean;");
    writer.line("declare function UnitIsDeadOrGhost(unit: string): boolean;");
    writer.line("declare function GetNumPartyMembers(): number;");
    writer.line("declare function GetNumRaidMembers(): number;");
    writer.line("declare function IsInInstance(): LuaMultiReturn<[boolean, string]>;");
    writer.line("declare function UnitBuff(unit: string, name: string): LuaMultiReturn<[string | undefined]>;");
    writer.line("declare function UnitDebuff(unit: string, name: string): LuaMultiReturn<[string | undefined]>;");
    writer.line("/** Есть ли аура с таким названием (для условий). Несколько значений Lua разбираем деструктуризацией. */");
    writer.line("function hasAura(unit: string, name: string, debuff: boolean): boolean { const [found] = debuff ? UnitDebuff(unit, name) : UnitBuff(unit, name); return found !== undefined; }");
    writer.line("function insideInstance(): boolean { const [inside] = IsInInstance(); return inside ? true : false; }");
    writer.blank();

    // Интерфейсы: виджеты и обработчики (собираем после печати тела, поэтому тело — в отдельный writer)
    const body = new Writer();
    const saved = writer.lines;
    writer.lines = body.lines;
    emitWidget(root, "UIParent", "UIParent", new Map(), 4);
    writer.lines = saved;

    writer.line(`/** Все виджеты экрана по именам из дизайнера. */`);
    writer.line(`export interface ${screenName}Widgets {`);
    for (const widget of widgets) writer.line(`    ${widget.variable}: ${widget.tsType};`);
    writer.line("}");
    writer.blank();
    const rootEvents = Array.isArray(root.events) ? root.events.filter((event) => /^[A-Z0-9_]+$/.test(String(event))) : [];
    if (rootEvents.length) handlers.push({ name: "onEvent", signature: `(ui: ${screenName}Widgets, event: string, ...args: any[]) => void`, comment: `событие игры из списка окна: ${rootEvents.join(", ")}` });
    writer.line(`/** Обработчики: заполните те, что нужны, в своём файле логики. */`);
    writer.line(`export interface ${screenName}Handlers {`);
    writer.line(`    /** окно показано */`);
    writer.line(`    onShow?: (ui: ${screenName}Widgets) => void;`);
    writer.line(`    /** окно скрыто */`);
    writer.line(`    onHide?: (ui: ${screenName}Widgets) => void;`);
    for (const handler of handlers) {
        writer.line(`    /** ${commentText(handler.comment)} */`);
        writer.line(`    ${handler.name}?: ${handler.signature};`);
    }
    writer.line("}");
    writer.blank();
    writer.line(`export interface ${screenName}Screen extends ${screenName}Widgets {`);
    writer.line("    show(): void;");
    writer.line("    hide(): void;");
    writer.line("    toggle(): void;");
    writer.line("}");
    writer.blank();
    writer.line(`/** Создаёт экран. Вызывать один раз при загрузке аддона. */`);
    writer.line(`export function create${screenName}(handlers: ${screenName}Handlers = {}): ${screenName}Screen {`);
    writer.line(`    const ui = {} as ${screenName}Widgets;`);
    for (const text of body.lines) writer.line(text);
    writer.blank();
    // Служебные элементы корня: заголовок, крестик, ESC, скрытие
    if (root.titleTexture || root.title?.ru) {
        writer.line("    // Шапка окна: стандартная плашка заголовка и текст");
        if (root.titleTexture) {
            writer.line(`    const rootHeader = root.CreateTexture(${quote(`${screenName}Header`)}, "ARTWORK");`);
            writer.line(`    rootHeader.SetTexture("Interface\\\\DialogFrame\\\\UI-DialogBox-Header");`);
            writer.line("    rootHeader.SetSize(256, 64);");
            writer.line('    rootHeader.SetPoint("TOP", root, "TOP", 0, 12);');
        }
        if (root.title?.ru) {
            writer.line(`    const rootTitle = root.CreateFontString(${quote(`${screenName}Title`)}, "OVERLAY", "GameFontNormal");`);
            writer.line(root.titleTexture ? '    rootTitle.SetPoint("TOP", rootHeader, "TOP", 0, -14);' : '    rootTitle.SetPoint("TOP", root, "TOP", 0, -8);');
            writer.line(`    rootTitle.SetText(${locCall(root.title)});`);
        }
    }
    if (root.closeButton) {
        writer.line("    // Крестик закрытия в правом верхнем углу");
        writer.line(`    const rootClose = CreateFrame("Button", ${quote(`${screenName}Close`)}, root, "UIPanelCloseButton");`);
        writer.line('    rootClose.SetPoint("TOPRIGHT", root, "TOPRIGHT", -5, -5);');
    }
    if (root.escClose) {
        writer.line("    // Закрывается по Esc, как штатные окна");
        writer.line(`    UISpecialFrames.push(${quote(screenName)});`);
    }
    if (root.movable) writer.line("    root.SetClampedToScreen(true);");
    writer.line('    root.SetScript("OnShow", () => { if (handlers.onShow) handlers.onShow(ui); });');
    writer.line('    root.SetScript("OnHide", () => { if (handlers.onHide) handlers.onHide(ui); });');
    for (const widget of widgets) writer.line(`    ui.${widget.variable} = ${widget.variable};`);
    // Живые данные и события игры
    const events = rootEvents;
    const bindEvents = new Set();
    let needsTicker = false;
    for (const binding of bindings) for (const event of BINDINGS[binding.widget.bind]?.events ?? []) bindEvents.add(event);
    if (bindings.some((binding) => BINDINGS[binding.widget.bind]?.ticker)) needsTicker = true;
    for (const entry of conditioned) for (const condition of entry.widget.conditions) for (const event of CONDITION_EVENTS[condition.when] ?? []) bindEvents.add(event);
    if (bindings.length || events.length || conditioned.length) {
        writer.blank();
        writer.line("    // Данные из игры: пересчёт по событиям (и раз в секунду, если есть время)");
        writer.line("    const refresh = () => {");
        for (const entry of conditioned) {
            const { widget, variable } = entry;
            writer.line(`        // ${commentText(widget.name || widget.id)}: условия показа/оформления`);
            writer.line(`        {`);
            writer.line(`            let visible = ${widget.hidden ? "false" : "true"};`);
            writer.line(`            let alpha = 1;`);
            writer.line(`            let color: [number, number, number, number] | undefined;`);
            for (const condition of widget.conditions) {
                const test = CONDITION_TESTS[condition.when]?.(condition) ?? "false";
                let effect = "";
                switch (condition.then) {
                    case "show": effect = "visible = true; } else { visible = false;"; break;
                    case "hide": effect = "visible = false; } else { visible = true;"; break;
                    case "color": effect = `color = [${color(condition.color, [1, 0.2, 0.2, 1])}];`; break;
                    case "alpha": effect = `alpha = ${num(condition.alpha, 0.5)};`; break;
                    default: continue;
                }
                writer.line(`            if (${test}) { ${effect} }`);
            }
            writer.line(`            if (visible) ${variable}.Show(); else ${variable}.Hide();`);
            writer.line(`            ${variable}.SetAlpha(alpha);`);
            const colorCall = { Texture: "SetVertexColor", StatusBar: "SetStatusBarColor", Text: "SetTextColor" }[widget.type];
            if (colorCall) {
                const base = widget.type === "Text" ? color(Array.isArray(widget.color) ? widget.color : [...fontObjectFor(widget.font || "GameFontNormal").color, 1]) : color(widget.color, widget.type === "StatusBar" ? [0.2, 0.8, 0.2, 1] : [1, 1, 1, 1]);
                writer.line(`            if (color) ${variable}.${colorCall}(color[0], color[1], color[2], color[3]);${base ? ` else ${variable}.${colorCall}(${base});` : ""}`);
            } else if (widget.type === "Frame" || widget.type === "ScrollFrame") {
                writer.line(`            if (color) ${variable}.SetBackdropColor(color[0], color[1], color[2], color[3]);${widget.backdropColor ? ` else ${variable}.SetBackdropColor(${color(widget.backdropColor)});` : ""}`);
            }
            writer.line("        }");
        }
        for (const binding of bindings) {
            const spec = BINDINGS[binding.widget.bind];
            if (!spec) continue;
            writer.line(`        // ${commentText(binding.widget.name || binding.widget.id)} ← ${spec.label}`);
            for (const text of (binding.kind === "bar" ? spec.bar : spec.text)(binding.variable, binding.widget)) writer.line(`        ${text}`);
        }
        writer.line("    };");
        writer.line(`    const eventFrame = CreateFrame("Frame", ${quote(`${screenName}Events`)}, root);`);
        for (const event of [...bindEvents, ...events]) writer.line(`    eventFrame.RegisterEvent(${quote(event)} as any); // список событий в типах неполный`);
        writer.line("    eventFrame.SetScript(\"OnEvent\", (_, event, ...args) => {");
        if (bindings.length || conditioned.length) writer.line("        refresh();");
        if (events.length) {
            writer.line(`        if ([${events.map((event) => quote(event)).join(", ")}].includes(event) && handlers.onEvent) handlers.onEvent(ui, event, ...args);`);
        }
        writer.line("    });");
        if (needsTicker) {
            writer.line("    let sinceTick = 0;");
            writer.line('    eventFrame.SetScript("OnUpdate", (_, elapsed) => { sinceTick += elapsed; if (sinceTick >= 1) { sinceTick = 0; refresh(); } });');
        }
        if (bindings.length || conditioned.length) writer.line("    root.HookScript(\"OnShow\", () => refresh());");
    }
    if (root.hidden !== false) writer.line("    root.Hide();");
    writer.line(`    const screen: ${screenName}Screen = {`);
    writer.line("        ...ui,");
    writer.line("        show: () => root.Show(),");
    writer.line("        hide: () => root.Hide(),");
    writer.line("        toggle: () => { if (root.IsShown()) root.Hide(); else root.Show(); },");
    writer.line("    };");
    writer.line("    // Экран доступен другим экранам и коду по имени (действие «открыть экран»)");
    writer.line(`    _G[${quote(`${screenName}Screen`)}] = screen;`);
    if (bindings.length || conditioned.length) writer.line("    refresh();");
    writer.line("    return screen;");
    writer.line("}");
    void usesScreensRegistry;

    return { screenName, code: writer.text(), handlers, widgets };
}

/** Привязки данных: события, по которым обновляться, и код для полосы/текста. */
const barLines = (v, hasText, unit, value, max, guarded) => {
    const set = [`${v}.SetMinMaxValues(0, ${max}); ${v}.SetValue(${value});`];
    if (hasText) set.push(`${v}Text.SetText(\`\${${value}} / \${${max}}\`);`);
    if (!guarded) return set;
    const empty = [`${v}.SetMinMaxValues(0, 1); ${v}.SetValue(0);`];
    if (hasText) empty.push(`${v}Text.SetText("—");`);
    return [`if (UnitExists("${unit}")) {`, ...set.map((line) => `    ${line}`), "} else {", ...empty.map((line) => `    ${line}`), "}"];
};
const POWER_EVENTS = ["UNIT_MANA", "UNIT_RAGE", "UNIT_ENERGY", "UNIT_RUNIC_POWER", "UNIT_MAXMANA", "UNIT_MAXRAGE", "UNIT_MAXENERGY", "UNIT_MAXRUNIC_POWER", "UNIT_DISPLAYPOWER"];
export const BINDINGS = {
    playerHealth: {
        label: "здоровье игрока", events: ["UNIT_HEALTH", "UNIT_MAXHEALTH", "PLAYER_ENTERING_WORLD"],
        bar: (v, w) => barLines(v, w.showText, "player", 'UnitHealth("player")', 'UnitHealthMax("player")', false),
        text: (v) => [`${v}.SetText(\`\${UnitHealth("player")} / \${UnitHealthMax("player")}\`);`],
    },
    playerPower: {
        label: "ресурс игрока (мана/ярость/энергия)", events: [...POWER_EVENTS, "PLAYER_ENTERING_WORLD"],
        bar: (v, w) => barLines(v, w.showText, "player", '(UnitPower as any)("player")', '(UnitPowerMax as any)("player")', false),
        text: (v) => [`${v}.SetText(\`\${(UnitPower as any)("player")} / \${(UnitPowerMax as any)("player")}\`);`],
    },
    targetHealth: {
        label: "здоровье цели", events: ["UNIT_HEALTH", "UNIT_MAXHEALTH", "PLAYER_TARGET_CHANGED"],
        bar: (v, w) => barLines(v, w.showText, "target", 'UnitHealth("target")', 'UnitHealthMax("target")', true),
        text: (v) => [`${v}.SetText(UnitExists("target") ? \`\${UnitHealth("target")} / \${UnitHealthMax("target")}\` : "—");`],
    },
    targetPower: {
        label: "ресурс цели", events: [...POWER_EVENTS, "PLAYER_TARGET_CHANGED"],
        bar: (v, w) => barLines(v, w.showText, "target", '(UnitPower as any)("target")', '(UnitPowerMax as any)("target")', true),
        text: (v) => [`${v}.SetText(UnitExists("target") ? \`\${(UnitPower as any)("target")} / \${(UnitPowerMax as any)("target")}\` : "—");`],
    },
    playerXP: {
        label: "опыт игрока", events: ["PLAYER_XP_UPDATE", "PLAYER_LEVEL_UP", "PLAYER_ENTERING_WORLD"],
        bar: (v, w) => barLines(v, w.showText, "player", 'UnitXP("player")', 'UnitXPMax("player")', false),
        text: (v) => [`${v}.SetText(\`\${UnitXP("player")} / \${UnitXPMax("player")}\`);`],
    },
    playerName: { label: "имя игрока", events: ["PLAYER_ENTERING_WORLD"], bar: () => [], text: (v) => [`${v}.SetText(UnitName("player") as string);`] },
    playerLevel: { label: "уровень игрока", events: ["PLAYER_LEVEL_UP", "PLAYER_ENTERING_WORLD"], bar: () => [], text: (v) => [`${v}.SetText(String(UnitLevel("player")));`] },
    targetName: { label: "имя цели", events: ["PLAYER_TARGET_CHANGED"], bar: () => [], text: (v) => [`${v}.SetText(UnitExists("target") ? (UnitName("target") as string) : "—");`] },
    zone: { label: "зона", events: ["ZONE_CHANGED", "ZONE_CHANGED_NEW_AREA", "ZONE_CHANGED_INDOORS", "PLAYER_ENTERING_WORLD"], bar: () => [], text: (v) => [`${v}.SetText(GetSubZoneText() != "" ? GetSubZoneText() : GetZoneText());`] },
    money: { label: "деньги", events: ["PLAYER_MONEY", "PLAYER_ENTERING_WORLD"], bar: () => [], text: (v) => [`${v}.SetText(GetCoinTextureString(GetMoney()));`] },
    time: { label: "время (часы:минуты)", events: [], ticker: true, bar: () => [], text: (v) => [`${v}.SetText(date("%H:%M"));`] },
};

/** Есть ли в правке элемента что-то, что попадёт в код (зеркало web/blizzard-editor.mjs). */
function elementActive(element) {
    if (!element) return false;
    if (element.hide || element.texture || element.desaturate || element.fontObject || element.outline || element.barTexture || element.normal || element.pushed) return true;
    if (num(element.dx) || num(element.dy) || num(element.width) > 0 || num(element.height) > 0 || num(element.fontSize) > 0) return true;
    if (element.alpha !== undefined && element.alpha !== "" && element.alpha !== null && num(element.alpha, 1) !== 1) return true;
    if (num(element.scale, 1) !== 1 && num(element.scale) > 0) return true;
    return [element.color, element.textColor, element.barColor].some((value) => Array.isArray(value) && value.length >= 3);
}
const isRegionType = (type) => type === "Texture" || type === "FontString";
const wowType = (type) => (["Texture", "FontString", "StatusBar", "Button", "CheckButton", "Slider", "EditBox", "ScrollFrame", "Frame", "Minimap", "Cooldown", "MessageFrame", "ScrollingMessageFrame", "Model", "PlayerModel", "GameTooltip"].includes(type) ? type : "Frame");
const outlineFlags = (value) => (value === "NONE" ? "" : String(value ?? ""));

/**
 * Код правок одного элемента штатного окна (внутри apply-функции). Каждая правка
 * применяется сразу и повторяется из hooksecurefunc, если код Blizzard ставит своё
 * (SetTexture, SetVertexColor, SetStatusBarColor, Show…) — с защитой от рекурсии.
 */
function emitElementTweak(writer, screenName, elementName, element, index) {
    const type = element.type || "Frame";
    const variable = `el${index}`;
    const region = isRegionType(type);
    const wow = wowType(type);
    const key = (method) => quote(`${elementName}.${method}`);
    const line = (text) => writer.line(`        ${text}`);
    const inner = (text) => writer.line(`            ${text}`);
    writer.line(`    // ${commentText(elementName)} (${type})`);
    writer.line("    {");
    line(`const ${variable} = _G[${quote(elementName)}] as WoWAPI.${wow} | undefined;`);
    line(`if (${variable}) {`);
    if (element.hide) {
        if (region) {
            inner(`${variable}.Hide();`);
            inner(`${screenName}Hook(${variable}, "Show", ${key("Show")}, () => ${variable}.Hide());`);
        } else {
            inner(`${variable}.SetParent(${screenName}Hidden);`);
        }
        line("}");
        writer.line("    }");
        return;
    }
    // Геометрия. Размер задаётся якорями, если их больше одного (или элемент растянут
    // на родителя): тогда SetWidth/SetHeight клиент молча игнорирует — оставляем один
    // якорь, иначе поля «Ширина»/«Высота» в студии не давали бы никакого эффекта.
    const anchors = Array.isArray(element.anchors) ? element.anchors : [];
    const resized = num(element.width) > 0 || num(element.height) > 0;
    const moved = Boolean(num(element.dx) || num(element.dy));
    const keepAnchors = resized && anchors.length > 1 ? anchors.slice(0, 1) : anchors;
    if ((moved || (resized && anchors.length > 1)) && keepAnchors.length) {
        inner(`${variable}.ClearAllPoints();`);
        if (resized && anchors.length > 1) inner(`// размер задавали два якоря — оставляем один, иначе SetWidth/SetHeight ничего не изменят`);
        for (const anchor of keepAnchors) {
            const relative = anchor.relativeTo ? `(_G[${quote(anchor.relativeTo)}] ?? ${variable}.GetParent()) as WoWAPI.Region` : `${variable}.GetParent() as WoWAPI.Region`;
            inner(`${variable}.SetPoint(${quote(anchor.point || "TOPLEFT")}, ${relative}, ${quote(anchor.relativePoint || anchor.point || "TOPLEFT")}, ${num(anchor.x) + num(element.dx)}, ${num(anchor.y) + num(element.dy)});`);
        }
    }
    if (num(element.width) > 0) inner(`${variable}.SetWidth(${num(element.width)});`);
    if (num(element.height) > 0) inner(`${variable}.SetHeight(${num(element.height)});`);
    if (element.alpha !== undefined && element.alpha !== "" && element.alpha !== null && num(element.alpha, 1) !== 1) inner(`${variable}.SetAlpha(${num(element.alpha, 1)});`);
    if (!region && num(element.scale, 1) !== 1 && num(element.scale) > 0) inner(`${variable}.SetScale(${num(element.scale, 1)});`);
    // Внешний вид — через apply-замыкание, которое повторяем из хуков
    const applies = [];
    const hooks = [];
    if (type === "Texture") {
        if (element.texture) {
            applies.push(`${variable}.SetTexture(${tsPath(element.texture)});`);
            if (element.texCoordsReset !== false) applies.push(`${variable}.SetTexCoord(0, 1, 0, 1);`);
            hooks.push("SetTexture");
        }
        if (Array.isArray(element.color) && element.color.length >= 3) {
            applies.push(`${variable}.SetVertexColor(${color(element.color)});`);
            hooks.push("SetVertexColor");
        }
        if (element.desaturate) applies.push(`(${variable} as any).SetDesaturated(true);`);
    } else if (type === "FontString") {
        if (element.fontObject) {
            applies.push(`(${variable} as any).SetFontObject(_G[${quote(element.fontObject)}]);`);
            hooks.push("SetFontObject");
        }
        if (num(element.fontSize) > 0 || element.outline) {
            applies.push(`const [file, size, flags] = ${variable}.GetFont();`);
            applies.push(`${variable}.SetFont(file, ${num(element.fontSize) > 0 ? num(element.fontSize) : "size"}, ${element.outline ? quote(outlineFlags(element.outline)) : "flags"});`);
            hooks.push("SetFont");
            if (!element.fontObject) hooks.push("SetFontObject");
        }
        if (Array.isArray(element.textColor) && element.textColor.length >= 3) {
            applies.push(`${variable}.SetTextColor(${color(element.textColor)});`);
            hooks.push("SetTextColor");
        }
    } else {
        if (type === "StatusBar") {
            if (element.barTexture) {
                applies.push(`(${variable} as WoWAPI.StatusBar).SetStatusBarTexture(${tsPath(element.barTexture)});`);
                hooks.push("SetStatusBarTexture");
            }
            if (Array.isArray(element.barColor) && element.barColor.length >= 3) {
                applies.push(`(${variable} as WoWAPI.StatusBar).SetStatusBarColor(${color(element.barColor)});`);
                hooks.push("SetStatusBarColor");
            }
        }
        if (element.normal) {
            applies.push(`(${variable} as WoWAPI.Button).SetNormalTexture(${tsPath(element.normal)});`);
            if (element.texCoordsReset !== false) applies.push(`(${variable} as WoWAPI.Button).GetNormalTexture()?.SetTexCoord(0, 1, 0, 1);`);
            hooks.push("SetNormalTexture");
        }
        if (element.pushed) {
            applies.push(`(${variable} as WoWAPI.Button).SetPushedTexture(${tsPath(element.pushed)});`);
            if (element.texCoordsReset !== false) applies.push(`(${variable} as WoWAPI.Button).GetPushedTexture()?.SetTexCoord(0, 1, 0, 1);`);
            hooks.push("SetPushedTexture");
        }
    }
    if (applies.length) {
        inner("const apply = () => {");
        for (const text of applies) writer.line(`                ${text}`);
        inner("};");
        inner("apply();");
        for (const method of [...new Set(hooks)]) inner(`${screenName}Hook(${variable}, ${quote(method)}, ${key(method)}, apply);`);
    }
    line("}");
    writer.line("    }");
}

/** Действие своего элемента: строки внутри OnClick (или пустой список у защищённых). */
function additionAction(action, screenName, label, warnings) {
    switch (action?.type) {
        case "builtin": {
            const builtin = BLIZZARD_BUILTIN_ACTIONS.find((entry) => entry.value === action.builtin);
            if (!builtin) { warnings.push(`«${label}»: не выбрано штатное действие клиента.`); return []; }
            const [fn, argument] = builtin.call;
            // «@Имя» — глобальный фрейм клиента (ToggleFrame(QuestLogFrame))
            const argumentCode = argument === undefined ? "" : String(argument).startsWith("@") ? `_G[${quote(String(argument).slice(1))}]` : quote(String(argument));
            return [`${screenName}Call(${quote(fn)}${argumentCode ? `, ${argumentCode}` : ""});`];
        }
        case "openScreen": {
            if (!action.screen) { warnings.push(`«${label}»: у действия «открыть моё окно» не выбран экран.`); return []; }
            const target = `${pascalCase(action.screenName || action.screen)}Screen`;
            return [`const target = _G[${quote(target)}] as { toggle: () => void } | undefined; // экран регистрируется в _G при создании`, "if (target) target.toggle();"];
        }
        case "toggleFrame": {
            if (!action.frame) { warnings.push(`«${label}»: у действия «показать/скрыть фрейм» не задано имя.`); return []; }
            return [`const target = _G[${quote(String(action.frame))}] as WoWAPI.Frame | undefined;`, "if (target) { if (target.IsShown()) target.Hide(); else target.Show(); }"];
        }
        case "packet": {
            const opcode = num(action.opcode);
            if (!opcode) warnings.push(`«${label}»: у действия «отправить пакет» опкод 0 — задайте его в свойствах элемента.`);
            // На клиенте не из tswow транспорта нет, и обращение к нему — красная Lua-ошибка
            // на весь экран. Живые модули сервера проверяют флаг ровно так же.
            return [
                "if (!(_G as any)._CLIENT_NETWORK) {",
                `    print("Транспорт tswow не загружен: пакет не отправлен.");`,
                "} else {",
                `    const packet = CreateCustomPacket(${opcode}, 0);`,
                `    packet.WriteDouble(${num(action.value)});`,
                "    packet.Send();",
                "}",
            ];
        }
        default:
            return [];
    }
}

/**
 * Свой элемент внутри штатного окна: кнопка, картинка или надпись, которых в клиенте
 * нет. Создаём один раз — apply() зовётся при каждом входе в мир, поэтому проверяем
 * имя в _G (клиент кладёт туда все именованные фреймы и регионы).
 */
function emitAddition(writer, screenName, frameName, addition, globalName, warnings) {
    const type = addition.type === "Texture" || addition.type === "FontString" ? addition.type : "Button";
    const label = addition.label || globalName;
    const parentName = addition.parent || frameName;
    const anchor = addition.anchor ?? {};
    const point = anchor.point || "CENTER";
    const relativePoint = anchor.relativePoint || point;
    const width = num(addition.width, 0);
    const height = num(addition.height, 0);
    const action = addition.action ?? { type: "none" };
    const secure = action.type === "macro";
    const line = (text) => writer.line(`        ${text}`);
    const inner = (text) => writer.line(`            ${text}`);
    writer.line(`    // ${commentText(label)} — свой ${type === "Button" ? "элемент: кнопка" : type === "Texture" ? "элемент: картинка" : "элемент: надпись"}`);
    writer.line("    {");
    // Родитель — часть окна (микроменю живёт в MainMenuBarArtFrame) или само окно;
    // если такой части в этой сборке клиента нет, падать нельзя — берём окно.
    line(parentName === frameName
        ? `const parent = _G[${quote(frameName)}] as WoWAPI.Frame | undefined;`
        : `const parent = (_G[${quote(parentName)}] ?? _G[${quote(frameName)}]) as WoWAPI.Frame | undefined;`);
    line(`if (parent && !_G[${quote(globalName)}]) {`);
    if (type === "Button") {
        const templates = [secure ? "SecureActionButtonTemplate" : "", addition.template ? String(addition.template) : ""].filter(Boolean).join(", ");
        inner(`const own = CreateFrame("Button", ${quote(globalName)}, parent${templates ? `, ${quote(templates)}` : ""});`);
    } else if (type === "Texture") {
        inner(`const own = parent.CreateTexture(${quote(globalName)}, ${quote(addition.layer || "ARTWORK")});`);
    } else {
        inner(`const own = parent.CreateFontString(${quote(globalName)}, "OVERLAY", ${quote(addition.font || "GameFontNormal")});`);
    }
    if (width > 0 && height > 0) inner(`own.SetSize(${width}, ${height});`);
    else if (width > 0) inner(`own.SetWidth(${width});`);
    else if (height > 0) inner(`own.SetHeight(${height});`);
    const relative = anchor.relativeTo ? `(_G[${quote(anchor.relativeTo)}] ?? parent) as WoWAPI.Region` : "parent";
    inner(`own.SetPoint(${quote(point)}, ${relative}, ${quote(relativePoint)}, ${num(anchor.x)}, ${num(anchor.y)});`);
    if (type === "Button") {
        const textures = addition.textures ?? {};
        if (textures.normal) inner(`own.SetNormalTexture(${tsPath(textures.normal)});`);
        if (textures.pushed) inner(`own.SetPushedTexture(${tsPath(textures.pushed)});`);
        if (textures.highlight) inner(`own.SetHighlightTexture(${tsPath(textures.highlight)});`);
        if (!addition.template && !textures.normal) warnings.push(`«${label}»: у кнопки нет ни шаблона, ни текстуры — в игре её будет не видно (останется только текст).`);
        if (addition.text?.ru) {
            inner(`own.SetNormalFontObject("GameFontNormal");`);
            inner(`own.SetHighlightFontObject("GameFontHighlight");`);
            inner(`own.SetText(${locCall(addition.text)});`);
        }
        if (addition.strata) inner(`own.SetFrameStrata(${quote(addition.strata)});`);
        if (addition.tooltip?.ru) {
            inner(`own.SetScript("OnEnter", () => { GameTooltip.SetOwner(own, "ANCHOR_RIGHT"); GameTooltip.SetText(${locCall(addition.tooltip)}); GameTooltip.Show(); });`);
            inner(`own.SetScript("OnLeave", () => GameTooltip.Hide());`);
        }
        if (secure) {
            inner("// Макрос выполняет сам клиент по атрибутам защищённой кнопки — работает и в бою");
            inner(`own.SetAttribute("type", "macro");`);
            inner(`own.SetAttribute("macrotext", ${quote(String(action.macro ?? ""))});`);
            if (!action.macro) warnings.push(`«${label}»: у действия «выполнить макрос» пустой текст.`);
        } else {
            const code = additionAction(action, screenName, label, warnings);
            if (code.length) {
                inner(`own.SetScript("OnClick", () => {`);
                for (const text of code) writer.line(`                ${text}`);
                inner("});");
            } else {
                inner(`// Обработчик щелчка: _G[${quote(globalName)}].SetScript("OnClick", () => { … }) из своего файла аддона`);
            }
        }
    } else if (type === "Texture") {
        if (addition.texture) inner(`own.SetTexture(${tsPath(addition.texture)});`);
        else if (Array.isArray(addition.color) && addition.color.length >= 3) inner(`own.SetTexture(${color(addition.color)});`);
        else warnings.push(`«${label}»: у картинки не выбран файл текстуры.`);
        const coords = Array.isArray(addition.texCoords) && addition.texCoords.length === 4 ? addition.texCoords.map((value) => num(value)) : null;
        if (coords) inner(`own.SetTexCoord(${coords.join(", ")});`);
        if (addition.texture && Array.isArray(addition.color) && addition.color.length >= 3) inner(`own.SetVertexColor(${color(addition.color)});`);
    } else {
        inner(`own.SetText(${locCall(addition.text)});`);
        if (Array.isArray(addition.color) && addition.color.length >= 3) inner(`own.SetTextColor(${color(addition.color)});`);
    }
    if (num(addition.alpha, 1) !== 1) inner(`own.SetAlpha(${num(addition.alpha, 1)});`);
    line("}");
    writer.line("    }");
}

/**
 * Правки штатного интерфейса Blizzard: сдвиг/масштаб/прозрачность/скрытие фреймов,
 * текстуры полос и правки отдельных элементов (текстуры, цвета, шрифты, сдвиги).
 * Применяются при входе в мир; то, что Blizzard переставляет кодом, перехватывается хуками.
 * ir: { id, name, tweaks: [{ name, hide, scale, alpha, move, point, x, y, width, height,
 *       barTexture, elements, additions }] }
 */
export function emitBlizzardTweaks(ir, moduleName, warnings = []) {
    const screenName = ir.screenName ? pascalCase(ir.screenName) : `Blizzard${pascalCase(ir.id)}`;
    const writer = new Writer();
    const activeElements = (tweak) => Object.entries(tweak?.elements ?? {}).filter(([name, element]) => name && elementActive(element));
    const additionsOf = (tweak) => (Array.isArray(tweak?.additions) ? tweak.additions : []).filter((addition) => addition && addition.id);
    const resizedRoot = (tweak) => num(tweak?.width) > 0 || num(tweak?.height) > 0;
    const tweaks = (ir.tweaks ?? []).filter((tweak) => tweak && tweak.name && (tweak.hide || tweak.move || resizedRoot(tweak) || num(tweak.scale, 1) !== 1 || num(tweak.alpha, 1) !== 1 || tweak.barTexture || activeElements(tweak).length || additionsOf(tweak).length));
    writer.line(fileHeader(`Правки штатного интерфейса «${ir.name?.ru || ir.id}» — из дизайнера студии.`, moduleName).trimEnd());
    writer.blank();
    writer.line("/** Скрытый родитель: фрейм, «переехавший» сюда, не виден и не возвращается кодом Blizzard. */");
    writer.line(`const ${screenName}Hidden = CreateFrame("Frame", ${quote(`${screenName}Hidden`)}, UIParent);`);
    writer.line(`${screenName}Hidden.Hide();`);
    writer.blank();
    writer.line("/** Хук на метод объекта — один раз на объект и метод, с защитой от рекурсии (apply зовёт тот же метод). */");
    writer.line(`const ${screenName}Hooked: Record<string, boolean> = {};`);
    writer.line(`function ${screenName}Hook(target: any, method: string, key: string, apply: () => void): void {`);
    writer.line(`    if (${screenName}Hooked[key]) return;`);
    writer.line(`    ${screenName}Hooked[key] = true;`);
    writer.line("    let inside = false;");
    writer.line("    hooksecurefunc(target, method, () => {");
    writer.line("        if (inside) return;");
    writer.line("        inside = true;");
    writer.line("        apply();");
    writer.line("        inside = false;");
    writer.line("    });");
    writer.line("}");
    // Двуязычные подписи своих элементов печатаются как tr(ru, en) — помощник нужен
    // только тогда, когда английский текст вообще задан.
    const localized = (value) => value && value.ru && value.en && value.en !== value.ru;
    if (tweaks.some((tweak) => additionsOf(tweak).some((addition) => localized(addition.text) || localized(addition.tooltip)))) {
        writer.blank();
        writer.line("/** Русский или английский текст по локали клиента (без английского — всегда русский). */");
        writer.line('const RU = GetLocale() == "ruRU";');
        writer.line('function tr(ru: string, en: string): string { return RU || en == "" ? ru : en; }');
    }
    // Штатные действия клиента зовём по имени: в типах WoW описаны не все глобальные
    // функции 3.3.5, а несуществующее имя в коде уронило бы сборку всего аддона.
    if (tweaks.some((tweak) => additionsOf(tweak).some((addition) => addition.action?.type === "builtin"))) {
        writer.blank();
        writer.line("/** Вызвать функцию клиента по имени (её может не быть в типах или в этой сборке). */");
        writer.line(`function ${screenName}Call(name: string, argument?: any): void {`);
        writer.line("    const fn = _G[name] as ((value?: any) => void) | undefined;");
        writer.line("    if (fn) fn(argument);");
        writer.line("}");
    }
    writer.blank();
    writer.line("/** Применить правки. Вызывается при входе в мир; можно вызвать и вручную. */");
    writer.line(`export function apply${screenName}(): void {`);
    let elementIndex = 0;
    const usedGlobalNames = new Set();
    for (const tweak of tweaks) {
        const variable = variableName(tweak.name);
        const rootChanged = tweak.hide || tweak.move || resizedRoot(tweak) || num(tweak.scale, 1) !== 1 || num(tweak.alpha, 1) !== 1;
        writer.line(`    // ${commentText(tweak.label || tweak.name)}`);
        if (rootChanged) {
            writer.line(`    const ${variable} = _G[${quote(tweak.name)}] as WoWAPI.Frame | undefined;`);
            writer.line(`    if (${variable}) {`);
            if (tweak.hide) {
                writer.line(`        ${variable}.SetParent(${screenName}Hidden);`);
            } else {
                const scale = num(tweak.scale, 1) > 0 ? num(tweak.scale, 1) : 1;
                if (tweak.move) {
                    // Смещения SetPoint считаются в масштабе самого фрейма: делим на scale, чтобы совпало со схемой
                    const x = Math.round((num(tweak.x) / scale) * 10) / 10;
                    const y = Math.round((num(tweak.y) / scale) * 10) / 10;
                    writer.line(`        ${variable}.ClearAllPoints();`);
                    writer.line(`        ${variable}.SetPoint(${quote(tweak.point || "TOPLEFT")}, UIParent, ${quote(tweak.point || "TOPLEFT")}, ${x}, ${y});${scale !== 1 ? " // смещение в единицах масштаба фрейма" : ""}`);
                    writer.line(`        ${variable}.SetMovable(true);`);
                    writer.line(`        (${variable} as any).SetUserPlaced(true); // чтобы код Blizzard не вернул фрейм на место (метода нет в типах)`);
                }
                if (num(tweak.width) > 0) writer.line(`        ${variable}.SetWidth(${num(tweak.width)});`);
                if (num(tweak.height) > 0) writer.line(`        ${variable}.SetHeight(${num(tweak.height)});`);
                if (scale !== 1) writer.line(`        ${variable}.SetScale(${scale});`);
                if (num(tweak.alpha, 1) !== 1) writer.line(`        ${variable}.SetAlpha(${num(tweak.alpha, 1)});`);
            }
            writer.line("    }");
        }
        if (tweak.barTexture && Array.isArray(tweak.bars) && tweak.bars.length) {
            for (const bar of tweak.bars) {
                writer.line(`    const ${variableName(bar)} = _G[${quote(bar)}] as WoWAPI.StatusBar | undefined;`);
                writer.line(`    if (${variableName(bar)}) ${variableName(bar)}.SetStatusBarTexture(${tsPath(tweak.barTexture)});`);
            }
        }
        if (!tweak.hide) {
            for (const [elementName, element] of activeElements(tweak)) emitElementTweak(writer, screenName, elementName, element, elementIndex++);
            for (const addition of additionsOf(tweak)) {
                // Имя в игре: своё или собранное из id. Одинаковых быть не должно —
                // второй элемент с тем же именем клиент бы просто не создал (guard по _G).
                let globalName = String(addition.name || "").trim() || `${screenName}${pascalCase(addition.id)}`;
                if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(globalName)) globalName = `${screenName}${pascalCase(addition.id)}`;
                let unique = globalName;
                for (let counter = 2; usedGlobalNames.has(unique); counter++) unique = `${globalName}${counter}`;
                usedGlobalNames.add(unique);
                emitAddition(writer, screenName, tweak.name, addition, unique, warnings);
            }
        } else if (additionsOf(tweak).length) {
            warnings.push(`«${tweak.label || tweak.name}»: окно скрыто целиком, поэтому свои элементы на нём в игре тоже не будут видны.`);
        }
    }
    if (tweaks.length === 0) warnings.push(`«${ir.name?.ru || ir.id}»: ни один фрейм не изменён — включите правки в списке слева.`);
    writer.line("}");
    writer.blank();
    writer.line("// Применяем при входе в мир (после загрузки интерфейса) и после каждой загрузки зоны");
    writer.line(`const ${screenName}Events = CreateFrame("Frame", ${quote(`${screenName}Events`)}, UIParent);`);
    writer.line(`${screenName}Events.RegisterEvent("PLAYER_ENTERING_WORLD");`);

    // Окна из аддонов Blizzard_* (торговец, банк, достижения) клиент грузит по требованию:
    // при входе в мир их ещё нет, и правка молча не применяется. Ждём загрузки аддона.
    const lodAddons = [...new Set(tweaks.map((tweak) => tweak.addon).filter(Boolean))];
    if (lodAddons.length > 0) {
        writer.line(`// Эти окна живут в подгружаемых аддонах — повторяем правки после их загрузки: ${lodAddons.join(", ")}`);
        writer.line(`${screenName}Events.RegisterEvent("ADDON_LOADED");`);
    }
    writer.line(`${screenName}Events.SetScript("OnEvent", () => apply${screenName}());`);
    return { screenName, code: writer.text(), handlers: [], widgets: [] };
}

/** События, по которым пересчитывать условия. */
const CONDITION_EVENTS = {
    inCombat: ["PLAYER_REGEN_DISABLED", "PLAYER_REGEN_ENABLED", "PLAYER_ENTERING_WORLD"],
    outOfCombat: ["PLAYER_REGEN_DISABLED", "PLAYER_REGEN_ENABLED", "PLAYER_ENTERING_WORLD"],
    hasTarget: ["PLAYER_TARGET_CHANGED", "PLAYER_ENTERING_WORLD"],
    noTarget: ["PLAYER_TARGET_CHANGED", "PLAYER_ENTERING_WORLD"],
    targetHostile: ["PLAYER_TARGET_CHANGED", "UNIT_FACTION", "PLAYER_ENTERING_WORLD"],
    healthBelow: ["UNIT_HEALTH", "UNIT_MAXHEALTH", "PLAYER_ENTERING_WORLD"],
    healthAbove: ["UNIT_HEALTH", "UNIT_MAXHEALTH", "PLAYER_ENTERING_WORLD"],
    powerBelow: ["UNIT_MANA", "UNIT_RAGE", "UNIT_ENERGY", "UNIT_RUNIC_POWER", "UNIT_MAXMANA", "UNIT_DISPLAYPOWER", "PLAYER_ENTERING_WORLD"],
    targetHealthBelow: ["UNIT_HEALTH", "UNIT_MAXHEALTH", "PLAYER_TARGET_CHANGED"],
    hasBuff: ["UNIT_AURA", "PLAYER_ENTERING_WORLD"],
    hasDebuff: ["UNIT_AURA", "PLAYER_ENTERING_WORLD"],
    inZone: ["ZONE_CHANGED", "ZONE_CHANGED_NEW_AREA", "ZONE_CHANGED_INDOORS", "PLAYER_ENTERING_WORLD"],
    mounted: ["UNIT_AURA", "PLAYER_ENTERING_WORLD"],
    resting: ["PLAYER_UPDATE_RESTING", "PLAYER_ENTERING_WORLD"],
    dead: ["PLAYER_DEAD", "PLAYER_ALIVE", "PLAYER_UNGHOST", "PLAYER_ENTERING_WORLD"],
    inGroup: ["PARTY_MEMBERS_CHANGED", "RAID_ROSTER_UPDATE", "PLAYER_ENTERING_WORLD"],
    inRaid: ["RAID_ROSTER_UPDATE", "PLAYER_ENTERING_WORLD"],
    inInstance: ["ZONE_CHANGED_NEW_AREA", "PLAYER_ENTERING_WORLD"],
};
/** Проверка условия — выражение TypeScript (аддон). */
const CONDITION_TESTS = {
    inCombat: () => 'UnitAffectingCombat("player")',
    outOfCombat: () => '!UnitAffectingCombat("player")',
    hasTarget: () => 'UnitExists("target")',
    noTarget: () => '!UnitExists("target")',
    targetHostile: () => 'UnitExists("target") && UnitCanAttack("player", "target")',
    healthBelow: (c) => `UnitHealthMax("player") > 0 && UnitHealth("player") / UnitHealthMax("player") * 100 < ${num(c.value, 30)}`,
    healthAbove: (c) => `UnitHealthMax("player") > 0 && UnitHealth("player") / UnitHealthMax("player") * 100 > ${num(c.value, 70)}`,
    powerBelow: (c) => `(UnitPowerMax as any)("player") > 0 && (UnitPower as any)("player") / (UnitPowerMax as any)("player") * 100 < ${num(c.value, 30)}`,
    targetHealthBelow: (c) => `UnitExists("target") && UnitHealthMax("target") > 0 && UnitHealth("target") / UnitHealthMax("target") * 100 < ${num(c.value, 20)}`,
    hasBuff: (c) => `hasAura("player", ${quote(String(c.text ?? ""))}, false)`,
    hasDebuff: (c) => `hasAura("player", ${quote(String(c.text ?? ""))}, true)`,
    inZone: (c) => `(GetZoneText() == ${quote(String(c.text ?? ""))} || GetSubZoneText() == ${quote(String(c.text ?? ""))})`,
    mounted: () => "IsMounted()",
    resting: () => "IsResting()",
    dead: () => 'UnitIsDeadOrGhost("player")',
    inGroup: () => "GetNumPartyMembers() > 0 || GetNumRaidMembers() > 0",
    inRaid: () => "GetNumRaidMembers() > 0",
    inInstance: () => "insideInstance()",
};

/**
 * Файл логики, который создаётся один раз и дальше принадлежит человеку.
 *
 * Дизайнер отвечает только за вид окна, поэтому всё поведение живёт здесь — и
 * файл сразу содержит перечень элементов, готовые обработчики, пример подписки
 * на события игры и заготовку обмена пакетами с сервером. Примеры записаны
 * комментариями: файл компилируется как есть, а нужное раскомментируется.
 */
export function emitLogicStub(ir, screenName, handlers, moduleName, widgets = []) {
    const variable = variableName(screenName);
    const slash = String(ir.slash || "").replace(/^\/+/, "").replace(/[^A-Za-z0-9_-]/g, "").toLowerCase();
    const upper = (slash || screenName).toUpperCase().replace(/[^A-Z0-9_]/g, "_");

    // Человеческие имена виджетов — из макета: в списке элементов они понятнее id.
    const names = new Map();
    if (ir.screen) walkWidgets(ir.screen, (widget) => names.set(widget.id, widget.name || ""));
    const elementLines = widgets.map((widget) => {
        const label = widget.id === "root" ? "окно" : names.get(widget.id) || WIDGET_LABELS[widget.type] || widget.type;
        return ` *   ${variable}.${widget.variable}${" ".repeat(Math.max(1, 22 - widget.variable.length))}— ${commentText(label)}`;
    });

    const lines = [
        `// Логика экрана «${commentText(ir.name?.ru || screenName)}». Этот файл создан студией ОДИН РАЗ и`,
        "// больше не перезаписывается: пишите поведение здесь, а вид правьте в дизайнере —",
        `// он пересобирает только generated/ui/${screenName}.ts.`,
        "",
        `import { create${screenName} } from "./generated/ui/${screenName}";`,
        "",
    ];

    if (elementLines.length > 0) {
        lines.push("/**", " * Элементы экрана. Внутри обработчиков они доступны как ui.<имя>,", " * снаружи — как поля экрана:", ...elementLines, " */");
    }

    lines.push(
        `export const ${variable} = create${screenName}({`,
        "    onShow: (ui) => {",
        "        // окно открылось: например, запросить данные у сервера",
        "    },",
        "    onHide: (ui) => {",
        "        // окно закрылось",
        "    },",
        // Заготовка печатает своё имя, чтобы сразу было видно, что обработчик живой.
        // У onChange печать закомментирована: она срабатывает на каждую набранную букву.
        ...handlers.slice(0, 40).flatMap((handler) => [
            `    ${handler.name}: (ui) => {`,
            `        // ${commentText(handler.comment)}`,
            `        ${handler.name.startsWith("onChange") ? "// " : ""}print("${handler.name}");`,
            "    },",
        ]),
        "});",
        "",
    );

    if (slash) {
        lines.push(
            `// Открыть/закрыть окно командой /${slash}`,
            `_G["SLASH_${upper}1"] = "/${slash}";`,
            `SlashCmdList["${upper}"] = () => ${variable}.toggle();`,
            "",
        );
    }

    lines.push(
        "// ── События игры ───────────────────────────────────────────────────────────",
        "// Экран сам ни на что не подписан. Нужное событие — раскомментируйте и допишите:",
        `// ${variable}.root.RegisterEvent("PLAYER_TARGET_CHANGED" as any);`,
        `// ${variable}.root.SetScript("OnEvent", (_frame, event) => {`,
        '//     if (event === "PLAYER_TARGET_CHANGED") print("цель сменилась");',
        "// });",
        "",
    );

    if (ir.packets?.enabled) {
        const opIn = num(ir.packets.opcodeIn, 0);
        const opOut = num(ir.packets.opcodeOut, 0);
        lines.push(
            "// ── Обмен с сервером (livescripts) через свои пакеты ────────────────────",
            "// Опкоды должны быть уникальны на весь сервер (см. shared/*Messages.ts других модулей).",
            `export const OP_${upper}_REQUEST = ${opOut}; // клиент → сервер`,
            `export const OP_${upper}_STATE = ${opIn};   // сервер → клиент`,
            "",
            "/** Запросить данные у сервера (пример: одно число). */",
            `export function request${screenName}(value: number = 0): void {`,
            `    const packet = CreateCustomPacket(OP_${upper}_REQUEST, 0);`,
            "    packet.WriteDouble(value);",
            "    packet.Send();",
            "}",
            "",
            "// Ответ сервера: прочитать поля в том же порядке, в каком их пишет livescript",
            `OnCustomPacket(OP_${upper}_STATE, (packet) => {`,
            "    const value = packet.ReadDouble();",
            `    // например: ${variable}.someBar.SetValue(value);`,
            `    print("${screenName}: получено " + value);`,
            "});",
            "",
        );
    } else {
        lines.push(
            "// ── Обмен с сервером (livescripts) через свои пакеты ────────────────────",
            "// Опкоды должны быть уникальны на весь сервер: выберите свободные числа и",
            "// используйте те же самые в livescript модуля.",
            `// export const OP_${upper}_REQUEST = 0; // клиент → сервер`,
            `// export const OP_${upper}_STATE = 0;   // сервер → клиент`,
            "//",
            `// export function request${screenName}(value: number = 0): void {`,
            `//     const packet = CreateCustomPacket(OP_${upper}_REQUEST, 0);`,
            "//     packet.WriteDouble(value);",
            "//     packet.Send();",
            "// }",
            "//",
            "// Ответ сервера: поля читаются в том же порядке, в каком их пишет livescript.",
            `// OnCustomPacket(OP_${upper}_STATE, (packet) => {`,
            "//     const value = packet.ReadDouble();",
            `//     print("${screenName}: получено " + value);`,
            "// });",
            "",
        );
    }

    lines.push(`// Модуль: ${moduleName}`);
    return lines.join("\n") + "\n";
}

/** Как называть элемент в списке, если человек не дал ему имени. */
const WIDGET_LABELS = {
    Frame: "рамка",
    Texture: "картинка",
    Text: "надпись",
    Button: "кнопка",
    CheckButton: "флажок",
    EditBox: "поле ввода",
    StatusBar: "полоса",
    ItemButton: "ячейка предмета",
    DropDown: "выпадающий список",
    Model: "модель",
    Slider: "ползунок",
    ScrollFrame: "область прокрутки",
};
