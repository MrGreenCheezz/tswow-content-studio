// Небольшой набор помощников для DOM. Никаких библиотек: студия должна
// запускаться на голом Node из комплекта tswow.
//
// Локализация: все текстовые дети и подписи (title, placeholder, alt, aria-label),
// проходящие через h()/mount(), прогоняются через t() из shared/i18n.mjs — так весь
// интерфейс переводится, не трогая тысячи мест, где он строится.

import { t } from "/shared/i18n.mjs";

/** Атрибуты с текстом для человека — переводим. */
const TEXT_ATTRIBUTES = new Set(["title", "placeholder", "alt", "aria-label", "label"]);

/**
 * Создание элемента: h("div", {class: "card"}, "текст", h("b", {}, "жирный"))
 * Свойства: class, style (объект), onClick/onInput/..., dataset, любые атрибуты.
 */
export function h(tag, props = {}, ...children) {
    const element = document.createElement(tag);
    for (const [key, value] of Object.entries(props ?? {})) {
        if (value === undefined || value === null || value === false) continue;
        if (key === "class") element.className = value;
        else if (key === "style" && typeof value === "object") Object.assign(element.style, value);
        else if (key === "dataset") Object.assign(element.dataset, value);
        else if (key.startsWith("on") && typeof value === "function") {
            element.addEventListener(key.slice(2).toLowerCase(), value);
        } else if (key === "value") element.value = value;
        else if (key === "checked") element.checked = Boolean(value);
        else if (value === true) element.setAttribute(key, "");
        else element.setAttribute(key, TEXT_ATTRIBUTES.has(key) ? t(String(value)) : String(value));
    }
    append(element, children);
    return element;
}

/**
 * Элемент с чужим текстом: имя из игры, DBC или то, что ввёл пользователь.
 * Такой текст нельзя пускать через t(): русская строка — это ключ словаря, и
 * в английском режиме имя записи подменилось бы переводом.
 */
export function plain(tag, props = {}, value = "") {
    const element = h(tag, props);
    element.textContent = value === undefined || value === null ? "" : String(value);
    return element;
}

function append(parent, children) {
    for (const child of children.flat(4)) {
        if (child === undefined || child === null || child === false) continue;
        parent.append(child instanceof Node ? child : document.createTextNode(typeof child === "string" ? t(child) : String(child)));
    }
}

export function clear(element) {
    while (element.firstChild) element.removeChild(element.firstChild);
    return element;
}

export function mount(element, ...children) {
    clear(element);
    append(element, children);
    return element;
}

/**
 * Перерисовать содержимое узла, сохранив прокрутку и фокус внутри него.
 *
 * mount() выбрасывает старые узлы, и вместе с ними исчезает прокрутка тех, что лежали
 * внутри: щёлкнул по строке списка — список перерисовался и уехал в начало, подвинул
 * виджет на холсте — холст отмотался в угол. Прокручиваемые узлы находим заново по
 * data-scroll-key, поле ввода — по data-focus-key; без этих ключей remount ведёт себя
 * ровно как mount, поэтому его можно ставить и там, где помечать пока нечего.
 *
 * Прокрутку внешних панелей здесь не трогаем: они переживают перерисовку, а если новое
 * содержимое короче старого, браузер подрежет их сам — и это правильно, возвращать
 * прокрутку туда, где больше нет содержимого, некуда.
 */
export function remount(element, ...children) {
    const scrolled = new Map();
    for (const node of element.querySelectorAll("[data-scroll-key]")) scrolled.set(node.dataset.scrollKey, [node.scrollTop, node.scrollLeft]);

    const active = document.activeElement;
    const focusKey = active && element.contains(active) ? active.dataset?.focusKey : "";
    // selectionStart есть не у всякого поля: у флажков и списков обращение к нему бросает.
    let caret = null;
    if (focusKey) {
        try {
            caret = typeof active.selectionStart === "number" ? [active.selectionStart, active.selectionEnd] : null;
        } catch {
            caret = null;
        }
    }

    mount(element, ...children);

    for (const node of element.querySelectorAll("[data-scroll-key]")) {
        const saved = scrolled.get(node.dataset.scrollKey);
        if (saved) [node.scrollTop, node.scrollLeft] = saved;
    }
    if (focusKey) {
        for (const node of element.querySelectorAll("[data-focus-key]")) {
            if (node.dataset.focusKey !== focusKey) continue;
            node.focus({ preventScroll: true });
            if (caret && typeof node.setSelectionRange === "function") {
                try {
                    node.setSelectionRange(caret[0], caret[1]);
                } catch {
                    /* поле без каретки — достаточно самого фокуса */
                }
            }
            break;
        }
    }
    return element;
}

/** Всплывающее уведомление. */
export function toast(message, kind = "") {
    const root = document.getElementById("toasts");
    const node = h("div", { class: `toast ${kind}` }, message);
    root.append(node);
    setTimeout(() => {
        node.style.opacity = "0";
        node.style.transition = "opacity .3s";
        setTimeout(() => node.remove(), 320);
    }, kind === "bad" ? 7000 : 3500);
}

/**
 * Модальное окно. Возвращает промис с результатом (или undefined при отмене).
 * body(close) должен вернуть содержимое.
 */
let modalSequence = 0;

export function modal({ title, body, footer, width }) {
    return new Promise((resolve) => {
        const root = document.getElementById("modal-root");
        const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        const titleId = `studio-modal-title-${++modalSequence}`;
        // Окна умеют стоять стопкой (карточка заклинания поверх выбора заклинания):
        // закрывается только своё, Escape — верхнее.
        let backdrop;
        const close = (result) => {
            backdrop?.remove();
            document.removeEventListener("keydown", onKey);
            if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
            resolve(result);
        };
        const onKey = (event) => {
            if (root.lastElementChild !== backdrop) return;
            if (event.key === "Escape") return close(undefined);
            if (event.key !== "Tab") return;

            const focusable = [...dialog.querySelectorAll('button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])')].filter(
                (element) => element.getClientRects().length > 0,
            );
            if (!focusable.length) {
                event.preventDefault();
                return dialog.focus({ preventScroll: true });
            }
            const first = focusable[0];
            const last = focusable.at(-1);
            if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) {
                event.preventDefault();
                last.focus({ preventScroll: true });
            } else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) {
                event.preventDefault();
                first.focus({ preventScroll: true });
            }
        };
        document.addEventListener("keydown", onKey);

        const dialog = h(
            "div",
            { class: "modal", role: "dialog", "aria-modal": "true", "aria-labelledby": titleId, tabindex: "-1", style: width ? { width } : undefined },
            h(
                "header",
                {},
                h("div", { class: "grow", id: titleId }, title),
                h("button", { class: "btn small ghost", onClick: () => close(undefined) }, "Закрыть"),
            ),
            h("div", { class: "body" }, body(close)),
            footer ? h("footer", {}, footer(close)) : null,
        );

        backdrop = h(
            "div",
            {
                class: "modal-backdrop",
                onClick: (event) => {
                    if (event.target === backdrop) close(undefined);
                },
            },
            dialog,
        );
        root.append(backdrop);
        (dialog.querySelector("button:not(:disabled)") ?? dialog).focus({ preventScroll: true });
    });
}

/**
 * Диалог с несколькими исходами. Возвращает ключ нажатой кнопки или «cancel»
 * (крестик, Escape, щелчок мимо окна).
 *
 * Нужен там, где «да/нет» не хватает: уходя с несохранённой записи, человек
 * выбирает из трёх — сохранить, отбросить, остаться. Свести это к двум кнопкам
 * значило бы отобрать один из вариантов.
 *
 * @param {string|Node} text текст или готовый узел (для списков и ссылок)
 * @param {Array<{key: string, label: string, kind?: string}>} buttons kind — класс кнопки: primary, danger
 */
export async function choiceDialog(title, text, buttons) {
    const result = await modal({
        title,
        body: () => h("div", {}, text),
        footer: (close) => [
            h("button", { class: "btn", onClick: () => close("cancel") }, "Отмена"),
            ...buttons.map((button) =>
                h("button", { class: `btn ${button.kind ?? ""}`.trim(), onClick: () => close(button.key) }, button.label)),
        ],
    });
    return typeof result === "string" ? result : "cancel";
}

/** Подтверждение действия — частный случай choiceDialog с одной кнопкой. */
export async function confirmDialog(title, text, okLabel = "Да") {
    return (await choiceDialog(title, text, [{ key: "ok", label: okLabel, kind: "primary" }])) === "ok";
}

/** Ленивый ввод с задержкой — для поиска. */
/**
 * Кнопка с выпадающим меню: редкие действия не занимают место в ряду.
 * @param {string} label подпись кнопки
 * @param {Array<{label: string, onClick: Function, danger?: boolean, separator?: boolean}>} items пункты
 */
export function menuButton(label, items, { title = "", className = "btn" } = {}) {
    const anchor = h("div", { class: "menu-anchor" });
    const button = h("button", { class: className, title }, label);
    let menu = null;

    const close = () => {
        menu?.remove();
        menu = null;
        document.removeEventListener("click", onOutside, true);
    };
    const onOutside = (event) => {
        if (!anchor.contains(event.target)) close();
    };
    button.addEventListener("click", (event) => {
        event.stopPropagation();
        if (menu) {
            close();
            return;
        }
        menu = h(
            "div",
            { class: "menu" },
            ...items.filter(Boolean).map((item) =>
                item.separator
                    ? h("div", { class: "sep" })
                    : h(
                          "button",
                          {
                              class: item.danger ? "danger" : "",
                              onClick: () => {
                                  close();
                                  item.onClick();
                              },
                          },
                          item.label,
                      ),
            ),
        );
        anchor.append(menu);
        document.addEventListener("click", onOutside, true);
    });

    anchor.append(button);
    return anchor;
}

export function debounce(callback, delay = 220) {
    let timer;
    return (...args) => {
        clearTimeout(timer);
        timer = setTimeout(() => callback(...args), delay);
    };
}

function escapeHtml(text) {
    return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

const TOKENS =
    /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|("(?:[^"\\]|\\.)*")|(\b0x[0-9A-Fa-f]+\b|-?\b\d+(?:\.\d+)?\b)|(\b(?:import|export|const|from|if|return|new|as|any|function)\b)/g;

/**
 * Простейшая подсветка TypeScript для предпросмотра.
 * Разбор идёт одним проходом: иначе разметка предыдущего правила попадает
 * под следующее и ломает вывод.
 */
export function highlight(code) {
    const classes = ["cm", "st", "nu", "kw"];
    let result = "";
    let last = 0;
    let match;
    TOKENS.lastIndex = 0;
    while ((match = TOKENS.exec(code)) !== null) {
        result += escapeHtml(code.slice(last, match.index));
        const index = match.slice(1, 5).findIndex(Boolean);
        result += `<span class="${classes[index]}">${escapeHtml(match[0])}</span>`;
        last = match.index + match[0].length;
    }
    return result + escapeHtml(code.slice(last));
}
