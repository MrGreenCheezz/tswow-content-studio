// Визуальный редактор дерева талантов: сетка как во вкладке талантов игры.
//
// Раньше дерево задавалось таблицей из семи чисел на строку — «ряд 3, колонка 1,
// требует ряд 2, требует колонку 1». Понять по такой таблице форму дерева нельзя,
// а в узкой панели она ещё и не читалась. Здесь то же самое рисуется сеткой
// 4 × 11: иконка на своём месте, стрелка к таланту-предшественнику, подпись
// «нужно N очков» у каждого ряда — и всё это перетаскивается мышью.
//
// Данные не меняются: пишем те же row / column / requiresRow / requiresColumn /
// requiresRank, что ждёт рецепт и генератор кода.

import { api } from "./api.mjs";
import { iconShortName, iconUrl, pickSpell, refBadge } from "./pickers.mjs";
import { entityLabel } from "./locale.mjs";
import { h, plain, remount, toast } from "./ui.mjs";
import { t } from "/shared/i18n.mjs";
import { isLocalRef } from "/shared/model.mjs";
import {
    TALENT_COLUMNS,
    TALENT_EDITOR_ROWS as TALENT_ROWS,
    TALENT_POINTS_PER_ROW as POINTS_PER_ROW,
    linkProblem,
    talentProblems,
} from "/shared/talents.mjs";

/** Иконки талантов: id заклинания → короткое имя иконки. Один запрос на заклинание. */
const iconCache = new Map();

async function loadIcon(spellId) {
    if (iconCache.has(spellId)) return iconCache.get(spellId);
    try {
        const info = await api.spellInfo(spellId);
        const name = iconShortName(info.icon ?? "");
        iconCache.set(spellId, name);
        return name;
    } catch {
        iconCache.set(spellId, "");
        return "";
    }
}

/** Иконка и подпись таланта: для своих записей модуля берём их из черновиков. */
function localEntity(ctx, ref) {
    if (!isLocalRef(ref)) return null;
    return (ctx.localEntities?.[ref.local] ?? []).find((entity) => entity.id === ref.id) ?? null;
}

/** Найти талант по клетке. */
function talentAt(list, row, column) {
    return list.find((talent) => Number(talent.row) === row && Number(talent.column) === column);
}

/**
 * Поле «Таланты» в виде сетки.
 * @param {object} field  описание поля рецепта
 * @param {object} values значения записи (values[field.name] — массив талантов)
 * @param {Function} onChange
 * @param {object} ctx    контекст формы (локальные записи модуля)
 * @param {Function} renderList запасной списочный режим — его же кнопка и переключает
 */
export function renderTalentGrid(field, values, onChange, ctx, renderList) {
    const list = Array.isArray(values[field.name]) ? values[field.name] : [];
    values[field.name] = list;

    const state = { selected: null, mode: localStorage.getItem("studio.talents.mode") || "grid", stock: [], tabName: "" };
    const host = h("div", {});

    /**
     * Штатные таланты выбранной ветки класса: клиент считает их клетки занятыми,
     * а сама ветка почти всегда существующая — своя четвёртая ломает окно талантов.
     */
    async function loadStock() {
        if ((values.placement ?? "extend") === "new") {
            state.stock = [];
            state.tabName = "";
            return;
        }
        try {
            const { tabs } = await api.talentTabs(values.cls ?? 1);
            const tab = tabs.find((entry) => entry.orderIndex === Number(values.tabIndex ?? 0)) ?? tabs[0];
            // «Занять ветку целиком» — штатные таланты удаляются при сборке, клетки свободны.
            state.stock = tab && (values.placement ?? "extend") === "extend" ? tab.talents : [];
            state.tabName = tab?.name ?? "";
        } catch {
            state.stock = [];
            state.tabName = "";
        }
        draw();
    }

    const change = (options) => {
        onChange(options);
        draw();
    };

    /** Кто ссылается на этот талант как на предшественника. */
    const dependants = (talent) =>
        list.filter((other) => Number(other.requiresRow) === Number(talent.row) && Number(other.requiresColumn) === Number(talent.column));

    /** Убрать ссылки на талант, которого больше нет. */
    const dropLinksTo = (row, column) => {
        for (const talent of list) {
            if (Number(talent.requiresRow) === row && Number(talent.requiresColumn) === column) {
                talent.requiresRow = -1;
                talent.requiresColumn = -1;
            }
        }
    };

    // ── Ячейка сетки ───────────────────────────────────────────────────────
    const cell = (row, column) => {
        const stock = state.stock.find((entry) => entry.row === row && entry.column === column);
        const talent = talentAt(list, row, column);

        // Клетка штатного таланта: показываем, что занято, и не даём ставить своё поверх.
        if (stock && !talent) {
            const box = h("div", { class: "talent-cell stock", title: `${stock.name || `#${stock.spell}`} · ${t("штатный талант ветки")} · ${stock.ranks} ${t("ранг(ов)")}` });
            const picture = h("div", { class: "talent-icon" });
            const url = iconUrl(stock.icon);
            if (url) picture.style.backgroundImage = `url(${url})`;
            box.append(h("div", { class: "talent-tile" }, picture, h("span", { class: "talent-ranks" }, String(stock.ranks))));
            box.addEventListener("click", () => toast(t("Клетка занята штатным талантом «{1}» — выберите свободную.", { 1: stock.name || `#${stock.spell}` }), "bad"));
            return box;
        }
        const box = h("div", {
            class: `talent-cell ${talent ? "filled" : ""} ${state.selected === talent && talent ? "selected" : ""}`,
            dataset: { row: String(row), column: String(column) },
        });

        // Перетаскивание: клетка всегда принимает талант, даже пустая.
        box.addEventListener("dragover", (event) => {
            event.preventDefault();
            box.classList.add("drop");
        });
        box.addEventListener("dragleave", () => box.classList.remove("drop"));
        box.addEventListener("drop", (event) => {
            event.preventDefault();
            box.classList.remove("drop");
            const moved = list[Number(event.dataTransfer.getData("text/talent"))];
            if (!moved) return;
            const busy = talentAt(list, row, column);
            if (busy && busy !== moved) {
                // Меняем таланты местами: так проще, чем запрещать перенос.
                busy.row = Number(moved.row);
                busy.column = Number(moved.column);
            }
            moved.row = row;
            moved.column = column;
            change();
        });

        if (!talent) {
            box.title = t("Пустая клетка: ряд {1}, колонка {2}", { 1: row, 2: column });
            box.addEventListener("click", async () => {
                const picked = await pickSpell(0, { title: t("Заклинание таланта") });
                if (!picked) return;
                list.push({ spell: picked.id, ranks: 1, row, column, requiresRow: -1, requiresColumn: -1, requiresRank: 1 });
                state.selected = list[list.length - 1];
                change();
            });
            box.append(h("span", { class: "plus" }, "+"));
            return box;
        }

        const tile = h("div", { class: "talent-tile", draggable: "true" });
        const picture = h("div", { class: "talent-icon" });
        // Иконка приезжает асинхронно: своя запись — из черновика, чужая — из DBC.
        const own = localEntity(ctx, talent.spell);
        if (own) {
            const url = iconUrl(iconShortName(own.icon ?? ""));
            if (url) picture.style.backgroundImage = `url(${url})`;
        } else if (Number(talent.spell) > 0) {
            loadIcon(Number(talent.spell)).then((name) => {
                const url = iconUrl(name);
                if (url) picture.style.backgroundImage = `url(${url})`;
            });
        }

        tile.append(picture, h("span", { class: "talent-ranks" }, `${Math.max(1, Number(talent.ranks) || 1)}`));
        tile.addEventListener("dragstart", (event) => {
            event.dataTransfer.setData("text/talent", String(list.indexOf(talent)));
            event.dataTransfer.effectAllowed = "move";
        });
        tile.addEventListener("click", () => {
            state.selected = talent;
            draw();
        });
        box.append(tile);
        box.title = `${own ? entityLabel(own) : `#${talent.spell}`} · ${t("ряд")} ${row}, ${t("колонка")} ${column}`;
        return box;
    };

    // ── Стрелки зависимостей ───────────────────────────────────────────────
    /** Рисуем связи поверх сетки: как в игре — от предшественника к таланту. */
    const arrows = (grid) => {
        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        svg.setAttribute("class", "talent-arrows");
        const step = 62; // клетка 54 + отступ 8, синхронно с CSS
        const half = 27;
        for (const talent of list) {
            const fromRow = Number(talent.requiresRow);
            const fromColumn = Number(talent.requiresColumn);
            if (fromRow < 0 || fromColumn < 0) continue;
            if (!talentAt(list, fromRow, fromColumn)) continue;
            const x1 = fromColumn * step + half;
            const y1 = fromRow * step + half;
            const x2 = Number(talent.column) * step + half;
            const y2 = Number(talent.row) * step + half;
            const line = document.createElementNS("http://www.w3.org/2000/svg", "path");
            // Ломаная: сначала по вертикали, потом по горизонтали — так же ведёт себя клиент.
            line.setAttribute("d", x1 === x2 ? `M ${x1} ${y1} L ${x2} ${y2}` : `M ${x1} ${y1} L ${x1} ${y2} L ${x2} ${y2}`);
            line.setAttribute("class", "talent-arrow");
            svg.append(line);
        }
        svg.setAttribute("width", String(TALENT_COLUMNS * step));
        svg.setAttribute("height", String(TALENT_ROWS * step));
        grid.append(svg);
    };

    // ── Панель выбранного таланта ──────────────────────────────────────────
    const editor = () => {
        const talent = state.selected && list.includes(state.selected) ? state.selected : null;
        if (!talent) {
            return h(
                "div",
                { class: "talent-editor muted small" },
                t("Щёлкните пустую клетку, чтобы поставить талант, или существующий — чтобы настроить его."),
            );
        }
        const own = localEntity(ctx, talent.spell);
        // Предлагаем только те связи, которые клиент умеет нарисовать: остальные
        // он встречает сообщением об ошибке, собранным из nil, — и сыплет lua.
        const candidates = list.filter((other) => other !== talent);
        const options = candidates
            .filter((other) => !linkProblem(list, talent, other))
            .map((other) => ({ value: `${other.row}:${other.column}`, label: `${t("ряд")} ${other.row}, ${t("колонка")} ${other.column}` }));
        const rejected = candidates.length - options.length;

        const ranks = h("input", { type: "number", min: "1", max: "5", value: String(Math.max(1, Number(talent.ranks) || 1)) });
        ranks.addEventListener("input", () => {
            talent.ranks = Math.min(5, Math.max(1, Number(ranks.value) || 1));
            onChange({ silent: true });
            // Ранг виден на плитке — перерисовываем только её подпись
            const tile = host.querySelector(".talent-cell.selected .talent-ranks");
            if (tile) tile.textContent = String(talent.ranks);
        });

        const requires = h(
            "select",
            {},
            h("option", { value: "", selected: Number(talent.requiresRow) < 0 }, t("ничего не требует")),
            ...options.map((option) => h("option", { value: option.value, selected: `${talent.requiresRow}:${talent.requiresColumn}` === option.value }, option.label)),
        );
        requires.addEventListener("change", () => {
            if (!requires.value) {
                talent.requiresRow = -1;
                talent.requiresColumn = -1;
            } else {
                const [row, column] = requires.value.split(":").map(Number);
                talent.requiresRow = row;
                talent.requiresColumn = column;
            }
            change();
        });

        const requiredRanks = h("input", { type: "number", min: "1", max: "5", value: String(Math.max(1, Number(talent.requiresRank) || 1)) });
        requiredRanks.addEventListener("input", () => {
            talent.requiresRank = Math.min(5, Math.max(1, Number(requiredRanks.value) || 1));
            onChange({ silent: true });
        });

        const used = dependants(talent);
        return h(
            "div",
            { class: "talent-editor" },
            h("div", { class: "talent-editor-head" }, own ? plain("b", {}, entityLabel(own)) : refBadge("spell", talent.spell, { empty: t("не выбрано") })),
            h(
                "div",
                { class: "field" },
                h("label", { class: "title" }, "Заклинание таланта"),
                h(
                    "div",
                    { class: "picker-value" },
                    h("div", { class: "grow small" }, own ? plain("span", {}, entityLabel(own)) : refBadge("spell", talent.spell, { empty: t("не выбрано") })),
                    h(
                        "button",
                        {
                            class: "btn small",
                            onClick: async () => {
                                const picked = await pickSpell(talent.spell);
                                if (!picked) return;
                                talent.spell = picked.id;
                                change();
                            },
                        },
                        "…",
                    ),
                ),
            ),
            h("div", { class: "field" }, h("label", { class: "title" }, "Рангов (1–5)"), ranks),
            h(
                "div",
                { class: "field" },
                h("label", { class: "title" }, "Требует талант"),
                requires,
                h("div", { class: "hint" }, "Пока предшественник не изучен, талант в игре закрыт."),
                rejected > 0 ? h("div", { class: "hint" }, t("Ещё {1} талантов не предложено: между ними и этим стоят другие, и клиент такую стрелку нарисовать не может.", { 1: rejected })) : null,
            ),
            Number(talent.requiresRow) >= 0 ? h("div", { class: "field" }, h("label", { class: "title" }, "Рангов в нём"), requiredRanks) : null,
            h("div", { class: "hint" }, t("Место: ряд {1}, колонка {2}. Откроется после {3} очков в дереве.", { 1: talent.row, 2: talent.column, 3: Number(talent.row) * POINTS_PER_ROW })),
            used.length ? h("div", { class: "hint" }, t("От него зависят талантов: {1}", { 1: used.length })) : null,
            h(
                "button",
                {
                    class: "btn small danger",
                    style: { marginTop: "8px" },
                    onClick: () => {
                        dropLinksTo(Number(talent.row), Number(talent.column));
                        list.splice(list.indexOf(talent), 1);
                        state.selected = null;
                        change();
                    },
                },
                "Убрать талант",
            ),
        );
    };

    // ── Сборка ─────────────────────────────────────────────────────────────
    function draw() {
        const rows = [];
        for (let row = 0; row < TALENT_ROWS; row++) {
            const cells = [];
            for (let column = 0; column < TALENT_COLUMNS; column++) cells.push(cell(row, column));
            rows.push(
                h(
                    "div",
                    { class: "talent-row" },
                    h("div", { class: "talent-row-label small muted" }, row === 0 ? t("с начала") : t("{1} очк.", { 1: row * POINTS_PER_ROW })),
                    ...cells,
                ),
            );
        }
        const grid = h("div", { class: "talent-grid" }, ...rows);
        arrows(grid.querySelector(".talent-row") ? grid : grid);

        const toolbar = h(
            "div",
            { class: "talent-toolbar" },
            h(
                "div",
                { class: "small muted grow" },
                t("Талантов: {1}", { 1: list.length }),
                state.tabName ? plain("span", {}, ` · ${t("ветка")} «${state.tabName}»: ${t("штатных")} ${state.stock.length}`) : null,
            ),
            h(
                "button",
                {
                    class: "btn small ghost",
                    title: "Тот же список числами: точная правка рядов и колонок",
                    onClick: () => {
                        state.mode = state.mode === "grid" ? "list" : "grid";
                        localStorage.setItem("studio.talents.mode", state.mode);
                        draw();
                    },
                },
                state.mode === "grid" ? "Списком" : "Сеткой",
            ),
        );

        // Проблемы раскладки показываем сразу: в игре они превращаются в поток
        // lua-ошибок при каждом открытии вкладки талантов.
        const problems = talentProblems(list, state.stock);

        // remount: перерисовка идёт на каждый щелчок по плитке, а доска шире экрана —
        // без сохранения прокрутки её каждый раз отматывает к первой колонке.
        remount(
            host,
            h("label", { class: "title" }, field.label),
            h("div", { class: "hint", style: { marginBottom: "8px" } }, "Ряды сверху вниз, колонки слева направо — как во вкладке талантов игры. Пустая клетка — поставить талант, плитку можно перетащить, стрелка показывает, что от чего зависит."),
            problems.length
                ? h(
                      "div",
                      { class: "banner bad small", style: { marginBottom: "8px" } },
                      h("div", { style: { marginBottom: "4px" } }, t("Клиент такое дерево не покажет — будут lua-ошибки:")),
                      ...problems.slice(0, 6).map((problem) => h("div", {}, `• ${problem}`)),
                  )
                : null,
            toolbar,
            state.mode === "grid"
                ? h("div", { class: "talent-layout" }, h("div", { class: "talent-board", dataset: { scrollKey: "talent-board" } }, grid), editor())
                : renderList(),
        );
    }

    draw();
    loadStock();
    host.classList.add("field", "wide");
    return host;
}
