// Отрисовка форм по описанию полей рецепта и редактор эффектов.

import { api } from "./api.mjs";
import { BEHAVIOR_ACTIONS, BEHAVIOR_EVENTS, BEHAVIOR_TARGETS } from "/shared/behaviors.mjs";
import { CRITERIA_TYPES } from "/shared/recipes/achievement.mjs";
import { checkLoot, simulateLoot } from "/shared/loot-sim.mjs";
import { fieldMeta, helpFor } from "/shared/effect-help.mjs";
import { iconShortName, iconUrl, pickCatalogEntry, pickDatabaseEntry, pickIcon, pickSound, pickSpell, pickSpellVisual, refBadge } from "./pickers.mjs";
import { STAT_LIST, SPELL_TRIGGERS } from "/shared/recipes/item.mjs";
import { h, modal, mount, plain } from "./ui.mjs";
import { modelPreview } from "./modelview.mjs";
import { renderTalentGrid } from "./talents.mjs";
import { t } from "/shared/i18n.mjs";
import { creatureNormBlock, itemBudgetBlock } from "./curves.mjs";
import { dressUpBlock } from "./dressup.mjs";
import { entityLabel, formLocales } from "./locale.mjs";
import { labelOf as localeLabel } from "/shared/locales.mjs";

/** Значения enum-а из справочника: переведённые вперёд. */
function enumOptions(catalog, name) {
    const source = catalog?.enums?.[name]?.values ?? [];
    const translated = source.filter((value) => value.translated);
    const rest = source.filter((value) => !value.translated);
    return [...translated, ...rest];
}

/**
 * Справочник типов tswow не загрузился (сервер перезапущен, датасет без DBC).
 * Такое поле нельзя показать списком — вместо падения формы показываем баннер.
 */
function catalogMissing() {
    return h("div", { class: "banner warn small" }, "справочник недоступен — поле нельзя выбрать из списка");
}

function labelBlock(field) {
    return h("label", { class: "title" }, field.label, field.required ? h("span", { class: "muted" }, " *") : null);
}

function withHint(field, ...content) {
    return h("div", { class: "field" }, labelBlock(field), ...content, field.hint ? h("div", { class: "hint" }, field.hint) : null);
}

/**
 * Одно поле формы.
 * @param {object} field описание поля
 * @param {object} values текущие значения (мутируются)
 * @param {Function} onChange вызывается после любой правки
 * @param {object} ctx {catalog}
 */
/** Слоты стартовой экипировки (ItemInventoryType tswow). */
const GEAR_SLOTS = [
    { value: "AUTO", label: "Авто (из предмета)" },
    { value: "HEAD", label: "Голова" },
    { value: "SHOULDER", label: "Плечи" },
    { value: "SHIRT", label: "Рубашка" },
    { value: "CHEST", label: "Грудь" },
    { value: "ROBE", label: "Мантия" },
    { value: "WAIST", label: "Пояс" },
    { value: "LEGS", label: "Ноги" },
    { value: "FEET", label: "Ступни" },
    { value: "WRISTS", label: "Запястья" },
    { value: "HANDS", label: "Кисти рук" },
    { value: "BACK", label: "Спина" },
    { value: "MAINHAND", label: "Правая рука" },
    { value: "OFFHAND", label: "Левая рука" },
    { value: "WEAPON", label: "Одноручное оружие" },
    { value: "TWOHAND", label: "Двуручное оружие" },
    { value: "SHIELD", label: "Щит" },
    { value: "RANGED", label: "Дальний бой" },
    { value: "TABARD", label: "Накидка" },
];

/** Характеристики для случайных свойств предметов (чары типа STAT). */
const RANDOM_STAT_OPTIONS = [
    { value: "", label: "—" },
    { value: "STRENGTH", label: "Сила" },
    { value: "AGILITY", label: "Ловкость" },
    { value: "STAMINA", label: "Выносливость" },
    { value: "INTELLECT", label: "Интеллект" },
    { value: "SPIRIT", label: "Дух" },
    { value: "HEALTH", label: "Здоровье" },
    { value: "MANA", label: "Мана" },
    { value: "MELEE_HIT", label: "Меткость" },
    { value: "DODGE_RATING", label: "Уклонение" },
    { value: "PARRY_RATING", label: "Парирование" },
    { value: "DEFENSE_RATING", label: "Защита" },
];

export function renderField(field, values, onChange, ctx) {
    /**
     * Правка значения. Ввод текста и чисел помечается как «тихий»: форму
     * нельзя перерисовывать на каждое нажатие клавиши, иначе поле теряет фокус
     * и удаётся ввести только один символ.
     */
    const set = (value, options) => {
        values[field.name] = value;
        onChange(options);
    };
    const quiet = { silent: true };
    const current = values[field.name];

    switch (field.type) {
        case "loc":
        case "locLong": {
            // Все языки правят один и тот же объект: копия «как было на отрисовке»
            // затирала бы соседний язык (перерисовки при вводе нет).
            //
            // Раньше здесь были ровно две половинки, русская обязательная. Теперь
            // языки берутся из настроек, а обязателен главный — тот, на котором
            // человек пишет контент. Старое значение { ru, en } читается как было.
            const codes = formLocales();
            const main = codes[0];
            const value = current && typeof current === "object" ? current : { [main]: typeof current === "string" ? current : "" };
            const make = (code) => {
                const node = h(field.type === "locLong" ? "textarea" : "input", {
                    type: "text",
                    value: value[code] ?? "",
                    placeholder: code === main ? "Видно игроку" : "Не обязательно",
                    // Обязательное поле подсвечивается, пока главный язык пуст.
                    class: field.required && code === main && !(value[main] ?? "").trim() ? "invalid" : "",
                });
                node.addEventListener("input", () => {
                    if (field.required && code === main) node.classList.toggle("invalid", !node.value.trim());
                    value[code] = node.value;
                    set(value, quiet);
                });
                return node;
            };
            return withHint(
                field,
                h(
                    "div",
                    // Языков может быть и больше двух: колонки подстраиваются, чтобы
                    // третий язык не вылезал за край формы.
                    { class: "field-row", style: { gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))" } },
                    ...codes.map((code) =>
                        h(
                            "div",
                            {},
                            // Название языка написано на нём самом и переводу не подлежит.
                            plain("div", { class: "small muted", style: { marginBottom: "4px" } }, localeLabel(code)),
                            make(code),
                        ),
                    ),
                ),
            );
        }

        case "text": {
            const node = h("input", { type: "text", value: current ?? "", placeholder: field.placeholder ?? "" });
            node.addEventListener("input", () => set(node.value, quiet));
            return withHint(field, node);
        }

        case "number":
        case "percent":
        case "seconds": {
            const node = h("input", {
                type: "number",
                value: current ?? 0,
                step: field.step ?? (field.type === "seconds" ? 0.5 : 1),
                min: field.min,
                max: field.max,
            });
            node.addEventListener("input", () => set(node.value === "" ? 0 : Number(node.value), quiet));
            const suffix = field.type === "seconds" ? "сек." : field.type === "percent" ? "%" : field.unit ?? "";
            return withHint(
                field,
                suffix
                    ? h("div", { style: { display: "flex", gap: "8px", alignItems: "center" } }, node, h("span", { class: "muted" }, suffix))
                    : node,
            );
        }

        case "bool": {
            const node = h("input", { type: "checkbox", checked: Boolean(current) });
            node.addEventListener("change", () => set(node.checked));
            return h(
                "div",
                { class: "field" },
                h("label", { class: "check" }, node, field.label),
                field.hint ? h("div", { class: "hint" }, field.hint) : null,
            );
        }

        case "select": {
            const node = h(
                "select",
                {},
                ...(field.options ?? []).map((option) =>
                    h("option", { value: option.value, selected: option.value === current }, option.label),
                ),
            );
            node.addEventListener("change", () => set(node.value));
            return withHint(field, node);
        }

        case "enumOne": {
            if (!ctx.catalog) return withHint(field, catalogMissing());
            const options = enumOptions(ctx.catalog, field.enumName);
            const node = h(
                "select",
                {},
                ...options.map((option) =>
                    h("option", { value: option.key, selected: option.key === current }, `${option.label} (${option.key})`),
                ),
            );
            node.addEventListener("change", () => set(node.value));
            return withHint(field, node);
        }

        case "schoolMask": {
            if (!ctx.catalog) return withHint(field, catalogMissing());
            const selected = new Set(Array.isArray(current) ? current : []);
            const options = enumOptions(ctx.catalog, "SchoolMask");
            return withHint(
                field,
                h(
                    "div",
                    { class: "chip-row" },
                    ...options.map((option) =>
                        h(
                            "button",
                            {
                                class: `chip ${selected.has(option.key) ? "active" : ""}`,
                                onClick: () => {
                                    if (selected.has(option.key)) selected.delete(option.key);
                                    else selected.add(option.key);
                                    set([...selected]);
                                },
                            },
                            option.label,
                        ),
                    ),
                ),
            );
        }

        case "attributes": {
            if (!ctx.catalog) return withHint(field, catalogMissing());
            const selected = new Set(Array.isArray(current) ? current : []);
            const known = ctx.catalog.attributes ?? [];
            const shown = known.filter((attribute) => attribute.translated || selected.has(attribute.name));
            const box = h(
                "div",
                { class: "chip-row" },
                ...shown.map((attribute) =>
                    h(
                        "button",
                        {
                            class: `chip ${selected.has(attribute.name) ? "active" : ""}`,
                            title: attribute.name,
                            onClick: () => {
                                if (selected.has(attribute.name)) selected.delete(attribute.name);
                                else selected.add(attribute.name);
                                set([...selected]);
                            },
                        },
                        attribute.label,
                    ),
                ),
            );
            return withHint(field, box);
        }

        case "icon": {
            const name = iconShortName(current ?? "");
            const tile = h("div", { class: "icon-tile" });
            const view = h(
                "div",
                { class: "picker-value" },
                tile,
                h("div", { class: "grow" }, name || h("span", { class: "muted" }, "Иконка не выбрана")),
                h(
                    "button",
                    {
                        class: "btn small",
                        onClick: async () => {
                            const picked = await pickIcon(name);
                            if (picked) set(picked);
                        },
                    },
                    "Выбрать",
                ),
                name ? h("button", { class: "btn small ghost", onClick: () => set("") }, "Убрать") : null,
            );
            if (name) tile.style.backgroundImage = `url(${iconUrl(name)})`;
            return withHint(field, view);
        }

        case "spell": {
            const known = current ? ctx.spellNames?.get(Number(current)) : "";
            const caption = h("div", { class: "grow" }, refBadge("spell", current, { empty: "Не выбрано" }));
            return withHint(
                field,
                h(
                    "div",
                    { class: "picker-value" },
                    caption,
                    h(
                        "button",
                        {
                            class: "btn small",
                            onClick: async () => {
                                const picked = await pickSpell(current);
                                if (picked) {
                                    ctx.spellNames?.set(picked.id, picked.name);
                                    set(picked.id);
                                }
                            },
                        },
                        "Выбрать",
                    ),
                    current ? h("button", { class: "btn small ghost", onClick: () => set(0) }, "Очистить") : null,
                ),
            );
        }

        case "aura": {
            if (!ctx.catalog?.auras) return withHint(field, catalogMissing());
            const entry = ctx.catalog.auras.find((aura) => aura.name === current);
            return withHint(
                field,
                h(
                    "div",
                    { class: "picker-value" },
                    h("div", { class: "grow" }, entry ? `${entry.label} · ${entry.name}` : current || h("span", { class: "muted" }, "Не выбрано")),
                    h(
                        "button",
                        {
                            class: "btn small",
                            onClick: async () => {
                                const picked = await pickCatalogEntry(ctx.catalog.auras, ctx.catalog.categories ?? {}, current, "Выбор эффекта ауры", "aura");
                                if (picked) set(picked);
                            },
                        },
                        "Выбрать",
                    ),
                ),
            );
        }

        case "item":
        case "creature":
        case "gameobject":
        case "quest":
        case "area": {
            const cacheKey = `${field.type}Names`;
            const cache = (ctx[cacheKey] = ctx[cacheKey] ?? new Map());
            const known = current ? cache.get(Number(current)) : "";
            const caption = h(
                "div",
                { class: "grow" },
                refBadge(field.type, current, { empty: "Не выбрано" }),
            );
            return withHint(
                field,
                h(
                    "div",
                    {},
                    h(
                        "div",
                        { class: "picker-value" },
                        caption,
                        h(
                            "button",
                            {
                                class: "btn small",
                                onClick: async () => {
                                    const picked = await pickDatabaseEntry(field.type, current, { preview: field.preview ?? "" });
                                    if (!picked) return;
                                    if (picked.name) cache.set(picked.id, picked.name);
                                    set(picked.id);
                                },
                            },
                            "Выбрать",
                        ),
                        current ? h("button", { class: "btn small ghost", onClick: () => set(0) }, "Очистить") : null,
                    ),
                    // Поле-основа с preview: сразу видно модель, которая достанется записи.
                    field.preview && current ? modelPreview(field.preview, 0, { entry: current }) : null,
                ),
            );
        }

        case "creatureModel":
        case "gameobjectModel": {
            const source = field.type === "creatureModel" ? "creature" : "gameobject";
            // Если свой внешний вид не выбран, модель достанется от записи-основы:
            // показываем её, иначе форма выглядит так, будто модели не будет вовсе.
            const preview = modelPreview(source, current, { entry: Number(current) ? 0 : Number(values.parent) || 0 });
            return withHint(
                field,
                h(
                    "div",
                    {},
                    h(
                        "div",
                        { class: "picker-value" },
                        h("div", { class: "grow" }, current ? `модель №${current}` : h("span", { class: "muted" }, "Не выбран")),
                        h(
                            "button",
                            {
                                class: "btn small",
                                onClick: async () => {
                                    // preview: в списке сразу видно модель, а не только имя.
                                    const picked = await pickDatabaseEntry(source, 0, { preview: source });
                                    if (!picked) return;
                                    const model = source === "creature" ? picked.model : picked.displayId;
                                    if (!model) {
                                        set(0);
                                        return;
                                    }
                                    set(model);
                                },
                            },
                            "Взять у существующего",
                        ),
                        current ? h("button", { class: "btn small ghost", onClick: () => set(0) }, "Очистить") : null,
                    ),
                    preview,
                ),
            );
        }

        case "spawns":
            return renderRowList(field, values, onChange, {
                addLabel: "+ Точка появления",
                create: () => ({ map: 0, x: 0, y: 0, z: 0, o: 0 }),
                columns: [
                    { key: "map", label: "Карта", type: "number" },
                    { key: "x", label: "X", type: "number" },
                    { key: "y", label: "Y", type: "number" },
                    { key: "z", label: "Z", type: "number" },
                    { key: "o", label: "Поворот", type: "number" },
                ],
                onMap: true,
                hint: "Кнопка с картой ставит точку щелчком по карте зоны и подставляет Z — высоту земли из карт высот датасета. Под постройками земля лежит ниже пола, такие точки уточняйте в игре командой .gps.",
            });

        case "patrolPoints":
            return renderRowList(field, values, onChange, {
                addLabel: "+ Точка маршрута",
                create: () => ({ map: 0, x: 0, y: 0, z: 0, o: 0, delay: 0 }),
                columns: [
                    { key: "map", label: "Карта", type: "number" },
                    { key: "x", label: "X", type: "number" },
                    { key: "y", label: "Y", type: "number" },
                    { key: "z", label: "Z", type: "number" },
                    { key: "o", label: "Поворот", type: "number" },
                    { key: "delay", label: "Пауза, с", type: "number" },
                ],
                onMap: true,
                hint: "Существо обходит точки по кругу. Если точки появления не заданы, оно появится в первой точке маршрута. Место каждой точки можно ткнуть на карте.",
            });

        case "itemList":
            return renderRowList(field, values, onChange, {
                addLabel: "+ Предмет",
                create: () => ({ item: 0, count: 1 }),
                columns: [
                    { key: "item", label: "Предмет", type: "item" },
                    { key: "count", label: "Кол-во", type: "number" },
                ],
            });

        case "lootList": {
            const node = renderRowList(field, values, onChange, {
                addLabel: "+ Строка добычи",
                create: () => ({ item: 0, chance: 100, min: 1, max: 1, group: 0 }),
                columns: [
                    { key: "item", label: "Предмет", type: "item" },
                    { key: "chance", label: "Шанс, %", type: "number" },
                    { key: "min", label: "От", type: "number" },
                    { key: "max", label: "До", type: "number" },
                    { key: "group", label: "Группа", type: "number" },
                ],
                hint: "Группа: строки с одинаковым номером группы (больше 0) — «выпадет только один из них»; шансы внутри группы в сумме не больше 100. Группа 0 — независимый бросок.",
            });

            // Проценты в таблице обманчивы: группы и разброс количества на глаз не
            // складываются. Поэтому под таблицей — постоянные предупреждения, а рядом
            // с «+ Строка добычи» — прогон, показывающий итог как есть.

            /** Узел SVG: h() делает элементы HTML, диаграмме нужно другое пространство имён. */
            function svgNode(tag, attributes = {}, ...children) {
                const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
                for (const [key, value] of Object.entries(attributes)) {
                    if (value === undefined || value === null || value === false) continue;
                    element.setAttribute(key, String(value));
                }
                for (const child of children.flat(4)) {
                    if (child === undefined || child === null || child === false) continue;
                    element.append(child instanceof Node ? child : document.createTextNode(String(child)));
                }
                return element;
            }

            /** Короткая подпись под столбиком: полное имя всё равно приедет в таблицу через refBadge. */
            function shortLabel(item) {
                const text = item && typeof item === "object" && item.local ? `★${item.id}` : `#${Number(item) || 0}`;
                return text.length > 13 ? `${text.slice(0, 12)}…` : text;
            }

            /**
             * Столбиковая диаграмма долей выпадения. Инлайновый SVG: студия живёт без
             * зависимостей, а на шесть примитивов библиотека и не нужна.
             */
            function lootChart(result) {
                const width = 640;
                const height = 210;
                const padTop = 20;
                const padBottom = 46;
                const plot = height - padTop - padBottom;
                const base = padTop + plot;
                const best = Math.max(1, ...result.rows.map((entry) => entry.rate));
                const step = width / result.rows.length;
                const barWidth = Math.max(6, Math.min(72, step * 0.6));
                // Размер задаём стилем, а пропорции — viewBox: так диаграмма тянется
                // по ширине окна и не требует пересчёта координат.
                const chart = svgNode("svg", { viewBox: `0 0 ${width} ${height}`, style: "display: block; width: 100%; height: auto" });
                chart.append(svgNode("line", { x1: 0, y1: base + 0.5, x2: width, y2: base + 0.5, style: "stroke: var(--line-strong)" }));
                result.rows.forEach((entry, index) => {
                    const center = step * (index + 0.5);
                    // Нулевой столбик всё равно рисуем полоской: «не выпало ни разу» — тоже результат.
                    const bar = Math.max(1, Math.round((entry.rate / best) * plot));
                    chart.append(
                        svgNode(
                            "rect",
                            { x: center - barWidth / 2, y: base - bar, width: barWidth, height: bar, rx: 3, style: entry.drops ? "fill: var(--accent); opacity: .85" : "fill: var(--muted); opacity: .35" },
                            svgNode("title", {}, `${shortLabel(entry.item)} — ${entry.rate}%`),
                        ),
                    );
                    chart.append(svgNode("text", { x: center, y: base - bar - 6, "text-anchor": "middle", "font-size": "11", style: "fill: var(--accent-2)" }, `${entry.rate}%`));
                    chart.append(svgNode("text", { x: center, y: base + 16, "text-anchor": "middle", "font-size": "10", style: "fill: var(--muted)" }, shortLabel(entry.item)));
                    chart.append(svgNode("text", { x: center, y: base + 30, "text-anchor": "middle", "font-size": "10", style: "fill: var(--muted)" }, `×${entry.avgCount}`));
                });
                return chart;
            }

            function lootTable(result) {
                return h(
                    "table",
                    { class: "list-table" },
                    h("thead", {}, h("tr", {}, h("th", {}, "Предмет"), h("th", {}, "Выпало раз"), h("th", {}, "Доля"), h("th", {}, "Среднее количество"), h("th", {}, "Убийств на штуку"))),
                    h(
                        "tbody",
                        {},
                        ...result.rows.map((entry) =>
                            h(
                                "tr",
                                {},
                                h("td", {}, refBadge("item", entry.item)),
                                h("td", {}, String(entry.drops)),
                                h("td", {}, `${entry.rate}%`),
                                h("td", {}, String(entry.avgCount)),
                                h("td", {}, entry.killsPer === null ? "—" : String(entry.killsPer)),
                            ),
                        ),
                    ),
                );
            }

            function lootReport(result) {
                const complaints = result.warnings.map((warning) => h("div", { class: "banner warn small" }, warning.text));
                // Предупреждения показываем и когда прогонять нечего: обычно как раз они
                // и объясняют, почему таблица пуста.
                if (result.rows.length === 0) return h("div", {}, ...complaints, h("div", { class: "banner warn small" }, "Прогонять нечего: ни в одной строке не выбран предмет."));
                return h(
                    "div",
                    {},
                    ...complaints,
                    lootChart(result),
                    lootTable(result),
                    h("div", { class: "hint" }, `Прогон ${result.runs} убийств, из них без добычи: ${result.emptyRuns}. Числа повторяемы: одна и та же таблица всегда даёт один и тот же прогон.`),
                    result.rarest
                        ? h(
                              "div",
                              { class: "banner small", style: { marginTop: "10px" } },
                              h("span", { class: "muted" }, "Самый редкий предмет"),
                              ": ",
                              refBadge("item", result.rarest.item),
                              ", ",
                              `в среднем ${result.rarest.killsPer} убийств на одну штуку`,
                          )
                        : null,
                );
            }

            async function runLootSimulation() {
                let seed = 1;
                const box = h("div", {});
                const draw = () => mount(box, lootReport(simulateLoot(values[field.name], { runs: 1000, seed })));
                draw();
                await modal({
                    title: "Прогон 1000 убийств",
                    width: "760px",
                    body: () => box,
                    footer: () => [
                        h(
                            "button",
                            {
                                class: "btn small",
                                title: "Тот же расклад, другая случайность — видно, насколько итог гуляет",
                                onClick: () => {
                                    seed += 1;
                                    draw();
                                },
                            },
                            "Прогнать ещё раз",
                        ),
                    ],
                });
            }

            const problems = h("div", {});
            const showProblems = () => mount(problems, ...checkLoot(values[field.name]).map((warning) => h("div", { class: "banner warn small" }, warning.text)));
            showProblems();
            // Числа правятся без перерисовки формы (onChange там «тихий»), поэтому
            // ловим события всплытием — так предупреждения обновляются прямо при вводе.
            node.addEventListener("input", showProblems);
            node.addEventListener("change", showProblems);

            const addButton = node.lastElementChild;
            addButton.remove();
            node.append(
                problems,
                h(
                    "div",
                    { style: { display: "flex", gap: "8px", flexWrap: "wrap" } },
                    addButton,
                    h("button", { class: "btn small", title: "Показать, что реально выпадет по этой таблице", onClick: runLootSimulation }, "🎲 Прогнать 1000 убийств"),
                ),
            );
            return node;
        }

        case "vendorGoods":
            return renderRowList(field, values, onChange, {
                addLabel: "+ Товар",
                create: () => ({ item: 0, maxCount: 0, incrTime: 0, honor: 0, arena: 0, token: 0, tokenCount: 0 }),
                columns: [
                    { key: "item", label: "Предмет", type: "item" },
                    { key: "maxCount", label: "Запас (0 — ∞)", type: "number" },
                    { key: "incrTime", label: "Восст., с", type: "number" },
                    { key: "honor", label: "Честь", type: "number" },
                    { key: "arena", label: "Арена", type: "number" },
                    { key: "token", label: "Жетон (предмет)", type: "item" },
                    { key: "tokenCount", label: "Жетонов", type: "number" },
                ],
                hint: "Цена в золоте берётся из самого предмета (цена покупки). Если указать честь, очки арены или жетоны — товар продаётся за них (особая цена, ItemExtendedCost).",
            });

        case "gearList":
            return renderRowList(field, values, onChange, {
                addLabel: "+ Надетая вещь",
                create: () => ({ item: 0, slot: "AUTO" }),
                columns: [
                    { key: "item", label: "Предмет", type: "item" },
                    { key: "slot", label: "Слот", type: "select", options: GEAR_SLOTS },
                ],
                hint: "Вещи, которые персонаж получает уже надетыми при создании (для выбранных рас класса, оба пола). «Авто» — слот из самого предмета.",
            });

        case "randomProps":
            return renderRowList(field, values, onChange, {
                addLabel: "+ Вариант",
                create: () => ({ name: "", stat1: "STRENGTH", value1: 5, stat2: "STAMINA", value2: 5, chance: 50 }),
                columns: [
                    { key: "name", label: "Суффикс («…Медведя»)", type: "text", placeholder: "Медведя" },
                    { key: "stat1", label: "Характеристика 1", type: "select", options: RANDOM_STAT_OPTIONS },
                    { key: "value1", label: "+", type: "number" },
                    { key: "stat2", label: "Характеристика 2", type: "select", options: RANDOM_STAT_OPTIONS },
                    { key: "value2", label: "+", type: "number" },
                    { key: "chance", label: "Вес, %", type: "number" },
                ],
                hint: "Каждый экземпляр предмета получает случайно один вариант: к названию добавляется суффикс, к характеристикам — прибавки. Вес — относительный шанс варианта.",
            });

        case "flightPoints":
            return renderRowList(field, values, onChange, {
                addLabel: "+ Промежуточная точка",
                create: () => ({ map: 0, x: 0, y: 0, z: 0 }),
                columns: [
                    { key: "map", label: "Карта", type: "number" },
                    { key: "x", label: "X", type: "number" },
                    { key: "y", label: "Y", type: "number" },
                    { key: "z", label: "Z (высота полёта)", type: "number" },
                ],
                hint: "Точки между площадками по порядку полёта. Z — высота, по которой летит маунт (обычно на 30–80 выше земли).",
            });

        case "questTargets":
            return renderRowList(field, values, onChange, {
                addLabel: "+ Цель",
                create: () => ({ id: 0, count: 1 }),
                columns: [
                    { key: "id", label: "Существо", type: "creature" },
                    { key: "count", label: "Сколько убить", type: "number" },
                ],
            });

        case "npcFlags": {
            const selected = new Set(Array.isArray(current) ? current : []);
            const flags = [
                ["GOSSIP", "Диалог"],
                ["QUEST_GIVER", "Задания"],
                ["VENDOR", "Торговля"],
                ["REPAIRER", "Ремонт"],
                ["TRAINER", "Обучение"],
                ["INNKEEPER", "Трактирщик"],
                ["BANKER", "Банкир"],
                ["AUCTIONEER", "Аукционист"],
                ["FLIGHT_MASTER", "Полёты"],
                ["STABLE_MASTER", "Конюх"],
                ["SPIRIT_HEALER", "Дух-целитель"],
                ["TABARD_DESIGNER", "Гербовые накидки"],
                ["BATTLEMASTER", "Поля боя"],
                ["MAILBOX", "Почта"],
            ];
            return withHint(
                field,
                h(
                    "div",
                    { class: "chip-row" },
                    ...flags.map(([flag, label]) =>
                        h(
                            "button",
                            {
                                class: `chip ${selected.has(flag) ? "active" : ""}`,
                                onClick: () => {
                                    if (selected.has(flag)) selected.delete(flag);
                                    else selected.add(flag);
                                    set([...selected]);
                                },
                            },
                            label,
                        ),
                    ),
                ),
            );
        }

        case "pages": {
            const pages = Array.isArray(current) ? current : [];
            values[field.name] = pages;
            return h(
                "div",
                { class: "field" },
                h("label", { class: "title" }, field.label),
                ...pages.map((page, index) => {
                    const holder = typeof page === "string" ? { ru: page, en: "" } : page;
                    pages[index] = holder;
                    const area = h("textarea", { value: holder.ru ?? "", placeholder: `Страница ${index + 1}` });
                    area.addEventListener("input", () => {
                        holder.ru = area.value;
                        onChange({ silent: true });
                    });
                    return h(
                        "div",
                        { style: { display: "flex", gap: "6px", marginBottom: "6px", alignItems: "flex-start" } },
                        h("div", { class: "num", style: { width: "22px", textAlign: "center", color: "var(--muted)" } }, String(index + 1)),
                        h("div", { style: { flex: "1" } }, area),
                        h("button", { class: "btn small danger", onClick: () => { pages.splice(index, 1); onChange(); } }, "×"),
                    );
                }),
                h("button", { class: "btn small", onClick: () => { pages.push({ ru: "", en: "" }); onChange(); } }, "+ Страница"),
            );
        }

        case "criteria":
            return renderCriteria(field, values, onChange, ctx);

        case "enumMask": {
            if (!ctx.catalog) return withHint(field, catalogMissing());
            const selected = new Set(Array.isArray(current) ? current : []);
            const options = enumOptions(ctx.catalog, field.enumName);
            return withHint(
                field,
                h(
                    "div",
                    { class: "chip-row" },
                    ...options.map((option) =>
                        h(
                            "button",
                            {
                                class: `chip ${selected.has(option.key) ? "active" : ""}`,
                                onClick: () => {
                                    if (selected.has(option.key)) selected.delete(option.key);
                                    else selected.add(option.key);
                                    set([...selected]);
                                },
                            },
                            option.label,
                        ),
                    ),
                ),
            );
        }

        case "spellList":
            return renderRowList(field, values, onChange, {
                addLabel: "+ Заклинание",
                create: () => ({ spell: 0 }),
                columns: [{ key: "spell", label: "Заклинание", type: "spell" }],
            });

        case "talents":
            // Сетка как во вкладке игры; тот же список числами остаётся по кнопке.
            return renderTalentGrid(field, values, onChange, ctx, () => renderTalentList(field, values, onChange));

        case "goData":
            // Экспертный режим объектов: data0…data23 из gameobject_template.
            return renderRowList(field, values, onChange, {
                addLabel: "+ Поле data",
                create: () => ({ index: 0, value: 0 }),
                columns: [
                    { key: "index", label: "Номер поля (0…23)", type: "number" },
                    { key: "value", label: "Значение", type: "number" },
                ],
                hint: "Смысл полей зависит от типа объекта: у сундука это время наполнения и уровень, у двери — стартовое состояние, у ловушки — заклинание и радиус. Незаполненные поля остаются нулями.",
            });

        case "localOrNumber": {
            const caption = h("div", { class: "grow" }, refBadge(field.localKind === "profession" ? "skill" : field.localKind, current, { empty: "не задано" }));
            const manual = h("input", { type: "number", value: typeof current === "object" ? "" : current ?? "", placeholder: "номер", style: { width: "110px" } });
            manual.addEventListener("input", () => set(manual.value === "" ? 0 : Number(manual.value), quiet));
            const mine = (ctx.localEntities?.[field.localKind] ?? []).filter((entity) => (field.localRecipe ? entity.recipe === field.localRecipe : entity.recipe !== "craft"));
            const pick = h(
                "select",
                { style: { width: "auto" } },
                h("option", { value: "", selected: !(current && typeof current === "object") }, "— из модуля —"),
                // Название записи ввёл пользователь — показываем как есть, без перевода.
                ...mine.map((entity) => plain("option", { value: entity.id, selected: current && typeof current === "object" && current.id === entity.id }, entityLabel(entity))),
            );
            pick.addEventListener("change", () => set(pick.value ? { local: field.localKind, id: pick.value } : 0));
            return withHint(field, h("div", { class: "picker-value" }, caption, manual, pick));
        }

        case "learnBlock":
            return renderLearnBlock(field, values, onChange, ctx);

        case "ranks":
            return renderRowList(field, values, onChange, {
                addLabel: "+ Ранг",
                create: () => ({ level: 1, scale: 100, mana: 0 }),
                columns: [
                    { key: "level", label: "Уровень", type: "number" },
                    { key: "scale", label: "Сила, % от первого", type: "number" },
                    { key: "mana", label: "Мана (0 — как у первого)", type: "number" },
                ],
                hint: "Первая строка — ранг 1. Обычно сила растёт с уровнем: 100%, 150%, 220%…",
            });

        case "trainerSpells":
            return renderRowList(field, values, onChange, {
                addLabel: "+ Заклинание",
                create: () => ({ spell: 0, cost: 0, level: 0 }),
                columns: [
                    { key: "spell", label: "Заклинание", type: "spell" },
                    { key: "cost", label: "Цена, медь", type: "number" },
                    { key: "level", label: "Мин. уровень", type: "number" },
                ],
            });

        case "gossipOptions":
            return renderGossipOptions(field, values, onChange, ctx);

        case "behaviors":
            return renderBehaviors(field, values, onChange, ctx);

        case "statList": {
            const node = renderStatList(field, values, onChange, ctx);
            // Эталон из игры — прямо под списком: смысл в том, чтобы он попался
            // на глаза во время правки, а не лежал в отдельном окне.
            node.append(itemBudgetBlock(values));
            return node;
        }

        // Три звука заклинания: у клиента они висят на разных наборах визуала,
        // и одним полем не обойтись — человек выбрал бы звук, а услышал не там.
        case "spellSounds": {
            const value = current && typeof current === "object" ? current : {};
            values[field.name] = value;
            const SLOTS = [
                { key: "cast", label: "При произнесении" },
                { key: "impact", label: "При попадании" },
                { key: "missile", label: "Пока летит" },
            ];
            const slotRow = (slot) => {
                const id = Number(value[slot.key]) || 0;
                const label = h("div", { class: "grow small" }, id ? `#${id}` : h("span", { class: "muted" }, "не выбран"));
                return h(
                    "div",
                    { style: { display: "flex", alignItems: "center", gap: "8px", marginBottom: "6px" } },
                    h("div", { class: "small muted", style: { width: "130px" } }, slot.label),
                    h(
                        "div",
                        { class: "picker-value grow" },
                        label,
                        id
                            ? h("button", { class: "btn small ghost", title: "Послушать", onClick: () => new Audio(`/sound/${id}-0.wav`).play().catch(() => {}) }, "▶")
                            : null,
                        h(
                            "button",
                            {
                                class: "btn small",
                                onClick: async () => {
                                    const picked = await pickSound(id);
                                    if (!picked) return;
                                    value[slot.key] = picked.id;
                                    set(value);
                                },
                            },
                            "…",
                        ),
                        id ? h("button", { class: "btn small ghost", onClick: () => { delete value[slot.key]; set(value); } }, "×") : null,
                    ),
                );
            };
            return withHint(field, h("div", {}, ...SLOTS.map(slotRow)));
        }

        case "spellVisual": {
            const number = Number(current) || 0;
            const label = h("div", { class: "grow small" }, number ? t("вид №{1}", { 1: number }) : h("span", { class: "muted" }, "как у заклинания-основы"));
            return withHint(
                field,
                h(
                    "div",
                    { class: "picker-value" },
                    label,
                    h(
                        "button",
                        {
                            class: "btn small",
                            onClick: async () => {
                                const picked = await pickSpellVisual(number);
                                if (!picked) return;
                                set(picked.visual);
                            },
                        },
                        "…",
                    ),
                    number
                        ? h("button", { class: "btn small ghost", title: "Вернуть вид заклинания-основы", onClick: () => set(0) }, "×")
                        : null,
                ),
            );
        }

        // Поле без данных: модель персонажа выбранной расы и пола.
        case "dressUp":
            return dressUpBlock();

        // Поле без данных: показывает, сколько здоровья и урона у игровых существ
        // этого уровня. В форме стоит рядом с уровнем, поэтому и объявлено рецептом.
        case "creatureNorm":
            return withHint(field, creatureNormBlock(values));

        case "itemSpells":
            return renderItemSpells(field, values, onChange, ctx);

        case "sockets":
            return renderSockets(field, values, onChange);

        case "effects":
            return renderEffectsEditor(field, values, onChange, ctx);

        default:
            return withHint(field, h("div", { class: "muted" }, `Неизвестный тип поля: ${field.type}`));
    }
}

/** Типы полей, которым тесно в половине ширины: списки, таблицы, длинные тексты. */
const WIDE_FIELDS = new Set([
    "effects", "statList", "itemSpells", "sockets", "attributes", "schoolMask", "locLong",
    "spawns", "vendor", "loot", "objectives", "rewards", "conditions", "text", "flags",
]);

/** Только canonical blocker обязательного поля относится к inline-состоянию формы. */
function requiredFieldDiagnostic(diagnostics, path) {
    return (diagnostics ?? []).find(
        (diagnostic) => diagnostic?.severity === "blocker" && diagnostic?.code === "REQUIRED_FIELD" && diagnostic?.path === path,
    );
}

/** Связать server diagnostic с уже отрисованным полем, не перерисовывая ввод. */
function applyFieldDiagnostic(node, diagnostics) {
    const path = node?.dataset?.diagnosticPath;
    if (!path) return;

    for (const child of [...node.children]) {
        if (child.classList?.contains("field-diagnostic")) child.remove();
    }
    node.classList.remove("field-required-blocker");
    if (node.dataset.requiredDiagnosticMessage) {
        node.removeAttribute("aria-invalid");
        node.removeAttribute("aria-describedby");
        delete node.dataset.requiredDiagnosticMessage;
    }

    const diagnostic = requiredFieldDiagnostic(diagnostics, path);
    if (!diagnostic) return;
    const messageId = `required-field-${encodeURIComponent(path).replace(/%/g, "-")}`;
    const message = plain("div", { id: messageId, class: "field-diagnostic", role: "alert" }, diagnostic.message);
    node.classList.add("field-required-blocker");
    node.setAttribute("aria-invalid", "true");
    node.setAttribute("aria-describedby", messageId);
    node.dataset.requiredDiagnosticMessage = messageId;
    node.append(message);
}

/** Обновить inline diagnostics после async preview, сохранив фокус и каретку. */
export function applyFieldDiagnostics(scope, diagnostics = []) {
    if (!scope) return;
    const nodes = scope.dataset?.diagnosticPath ? [scope] : [...scope.querySelectorAll("[data-diagnostic-path]")];
    for (const node of nodes) applyFieldDiagnostic(node, diagnostics);
}

/** Сегмент JSON Pointer: точки остаются частью имени, / и ~ экранируются по RFC 6901. */
function diagnosticPointer(prefix, name) {
    const segment = String(name ?? "").replace(/~/g, "~0").replace(/\//g, "~1");
    return `${prefix || ""}/${segment}`;
}

export function renderFields(fields, values, onChange, ctx, prefix = "") {
    return fields.map((field) => {
        const node = renderField(field, values, onChange, ctx);
        if (node?.dataset) node.dataset.diagnosticPath = diagnosticPointer(prefix, field.name);
        applyFieldDiagnostic(node, ctx?.diagnostics);
        // Форма раскладывается в две колонки (.fields-grid): широкие поля занимают строку целиком.
        if (node && WIDE_FIELDS.has(field.type)) node.classList?.add("wide");
        return node;
    });
}

/** Таланты списком чисел: точная правка рядов, колонок и требований. */
function renderTalentList(field, values, onChange) {
    return renderRowList(field, values, onChange, {
        addLabel: "+ Талант",
        create: () => ({ spell: 0, ranks: 1, row: 0, column: 0, requiresRow: -1, requiresColumn: -1, requiresRank: 1 }),
        columns: [
            { key: "spell", label: "Заклинание таланта", type: "spell" },
            { key: "ranks", label: "Рангов", type: "number" },
            { key: "row", label: "Ряд (0–10)", type: "number" },
            { key: "column", label: "Колонка (0–3)", type: "number" },
            { key: "requiresRow", label: "Нужен ряд (-1 нет)", type: "number" },
            { key: "requiresColumn", label: "Нужна колонка", type: "number" },
            { key: "requiresRank", label: "Нужно рангов", type: "number" },
        ],
        hint: "Ряды сверху вниз, колонки слева направо. Ряд открывается за 5 очков в предыдущих рядах, как в игре.",
    });
}

// ── Табличные поля (координаты, товары, добыча, цели) ───────────────────────

/**
 * Универсальный список однотипных строк.
 * @param {{addLabel: string, create: Function, columns: object[], hint?: string}} spec
 */
function renderRowList(field, values, onChange, spec) {
    const list = Array.isArray(values[field.name]) ? values[field.name] : [];
    values[field.name] = list;

    const cell = (entry, column) => {
        if (column.type === "spell") {
            const caption = h("div", { class: "grow small" }, refBadge("spell", entry[column.key], { empty: "не выбрано" }));
            return h(
                "div",
                { class: "picker-value" },
                caption,
                h(
                    "button",
                    {
                        class: "btn small",
                        onClick: async () => {
                            const picked = await pickSpell(entry[column.key]);
                            if (!picked) return;
                            entry[column.key] = picked.id;
                            onChange();
                        },
                    },
                    "…",
                ),
            );
        }
        if (column.type === "select") {
            const select = h(
                "select",
                {},
                ...(column.options ?? []).map((option) => h("option", { value: String(option.value), selected: String(entry[column.key] ?? column.options?.[0]?.value ?? "") === String(option.value) }, option.label)),
            );
            select.addEventListener("change", () => {
                const raw = select.value;
                const option = (column.options ?? []).find((candidate) => String(candidate.value) === raw);
                entry[column.key] = option ? option.value : raw;
                onChange({ silent: !column.rerender });
            });
            return select;
        }
        if (column.type === "text") {
            const input = h("input", { type: "text", value: entry[column.key] ?? "", placeholder: column.placeholder ?? "" });
            input.addEventListener("input", () => {
                entry[column.key] = input.value;
                onChange({ silent: true });
            });
            return input;
        }
        if (column.type === "bool") {
            const input = h("input", { type: "checkbox", checked: Boolean(entry[column.key]) });
            input.addEventListener("change", () => {
                entry[column.key] = input.checked;
                onChange({ silent: true });
            });
            return input;
        }
        if (column.type === "item" || column.type === "creature" || column.type === "gameobject" || column.type === "quest" || column.type === "area") {
            const caption = h("div", { class: "grow small" }, refBadge(column.type, entry[column.key], { empty: "не выбрано" }));
            return h(
                "div",
                { class: "picker-value" },
                caption,
                h(
                    "button",
                    {
                        class: "btn small",
                        onClick: async () => {
                            const picked = await pickDatabaseEntry(column.type, entry[column.key]);
                            if (!picked) return;
                            entry[column.key] = picked.id;
                            onChange();
                        },
                    },
                    "…",
                ),
            );
        }
        const input = h("input", { type: "number", value: entry[column.key] ?? 0, step: "any" });
        input.addEventListener("input", () => {
            entry[column.key] = input.value === "" ? 0 : Number(input.value);
            onChange({ silent: true });
        });
        return input;
    };

    return h(
        "div",
        { class: "field" },
        h("label", { class: "title" }, field.label),
        spec.hint ? h("div", { class: "hint", style: { marginBottom: "6px" } }, spec.hint) : null,
        ...list.map((entry, index) =>
            h(
                "div",
                { class: "row-list-row" },
                ...spec.columns.map((column) =>
                    h(
                        "div",
                        // Ширина по типу колонки: раньше семь полей делили строку поровну,
                        // и в числовом поле было видно один символ, а подпись шла в три строки.
                        { class: `row-list-cell ${column.type === "number" ? "num" : column.type === "bool" ? "flag" : column.type === "select" ? "pick" : "ref"}` },
                        h("div", { class: "row-list-label" }, column.label),
                        cell(entry, column),
                    ),
                ),
                // Точку появления удобнее ткнуть на карте, чем вводить числами.
                spec.onMap
                    ? h(
                          "button",
                          {
                              class: "btn small",
                              title: "Выбрать место щелчком по карте зоны",
                              onClick: async () => {
                                  const { pickWorldPoint } = await import("./mappicker.mjs");
                                  const point = await pickWorldPoint({ map: entry.map, x: entry.x, y: entry.y, z: entry.z, o: entry.o });
                                  if (!point) return;
                                  // Высоту и поворот перезаписываем только когда они известны: у
                                  // несобранного куска мира и у дырок в рельефе высоты нет, а поворот
                                  // человек мог и не трогать — прежнее значение полезнее нуля.
                                  Object.assign(entry, { map: point.map, x: point.x, y: point.y });
                                  if (Number.isFinite(point.z)) entry.z = point.z;
                                  if (Number.isFinite(point.o)) entry.o = Math.round(point.o * 1000) / 1000;
                                  onChange();
                              },
                          },
                          "🗺",
                      )
                    : null,
                h(
                    "button",
                    {
                        class: "btn small danger",
                        onClick: () => {
                            list.splice(index, 1);
                            onChange();
                        },
                    },
                    "×",
                ),
            ),
        ),
        h(
            "button",
            {
                class: "btn small",
                onClick: () => {
                    list.push(spec.create());
                    onChange();
                },
            },
            spec.addLabel,
        ),
    );
}

// ── Кто и как получает заклинание ───────────────────────────────────────────

const SKILL_LINE_HINTS = [
    { value: 0, label: "Не задавать (общая вкладка)" },
    { value: 26, label: "Воин: Оружие" }, { value: 256, label: "Воин: Неистовство" }, { value: 257, label: "Воин: Защита" },
    { value: 594, label: "Паладин: Свет" }, { value: 267, label: "Паладин: Защита" }, { value: 184, label: "Паладин: Воздаяние" },
    { value: 50, label: "Охотник: Чувство зверя" }, { value: 163, label: "Охотник: Стрельба" }, { value: 51, label: "Охотник: Выживание" },
    { value: 253, label: "Разбойник: Ликвидация" }, { value: 38, label: "Разбойник: Бой" }, { value: 39, label: "Разбойник: Скрытность" },
    { value: 613, label: "Жрец: Послушание" }, { value: 56, label: "Жрец: Свет" }, { value: 78, label: "Жрец: Тьма" },
    { value: 770, label: "Рыцарь смерти: Кровь" }, { value: 771, label: "Рыцарь смерти: Лёд" }, { value: 772, label: "Рыцарь смерти: Нечестивость" },
    { value: 375, label: "Шаман: Стихии" }, { value: 373, label: "Шаман: Совершенствование" }, { value: 374, label: "Шаман: Исцеление" },
    { value: 237, label: "Маг: Тайная магия" }, { value: 8, label: "Маг: Огонь" }, { value: 6, label: "Маг: Лёд" },
    { value: 355, label: "Чернокнижник: Колдовство" }, { value: 354, label: "Чернокнижник: Демонология" }, { value: 593, label: "Чернокнижник: Разрушение" },
    { value: 574, label: "Друид: Баланс" }, { value: 134, label: "Друид: Сила зверя" }, { value: 573, label: "Друид: Исцеление" },
];

function renderLearnBlock(field, values, onChange, ctx) {
    const learn = (values[field.name] = values[field.name] && typeof values[field.name] === "object" ? values[field.name] : {});
    const classes = enumOptions(ctx.catalog, "ClassMask");
    const selectedClasses = new Set(Array.isArray(learn.classes) ? learn.classes : []);

    const level = h("input", { type: "number", value: learn.level ?? 0, min: 0, max: 80 });
    level.addEventListener("input", () => { learn.level = Number(level.value) || 0; onChange({ silent: true }); });

    const skillLine = h("select", {}, ...SKILL_LINE_HINTS.map((entry) => h("option", { value: entry.value, selected: Number(learn.skillLine ?? 0) === entry.value }, entry.label)));
    skillLine.addEventListener("change", () => { learn.skillLine = Number(skillLine.value) || 0; onChange({ silent: true }); });

    const trainerCaption = h("div", { class: "grow" }, refBadge("creature", learn.trainer, { empty: "Не выбран" }));
    const cost = h("input", { type: "number", value: learn.trainerCost ?? 0, min: 0 });
    cost.addEventListener("input", () => { learn.trainerCost = Number(cost.value) || 0; onChange({ silent: true }); });
    const trainerLevel = h("input", { type: "number", value: learn.trainerLevel ?? 0, min: 0, max: 80 });
    trainerLevel.addEventListener("input", () => { learn.trainerLevel = Number(trainerLevel.value) || 0; onChange({ silent: true }); });

    return h(
        "div",
        { class: "field" },
        h("label", { class: "title" }, field.label),
        h(
            "div",
            { class: "field" },
            h("label", { class: "title" }, "Классы (для автоизучения и вкладки книги)"),
            classes.length === 0
                ? catalogMissing()
                : h(
                      "div",
                      { class: "chip-row" },
                      ...classes.map((option) =>
                          h(
                              "button",
                              {
                                  class: `chip ${selectedClasses.has(option.key) ? "active" : ""}`,
                                  onClick: () => {
                                      if (selectedClasses.has(option.key)) selectedClasses.delete(option.key);
                                      else selectedClasses.add(option.key);
                                      learn.classes = [...selectedClasses];
                                      onChange();
                                  },
                              },
                              option.label,
                          ),
                      ),
                  ),
        ),
        h(
            "div",
            { class: "field-row" },
            h("div", { class: "field" }, h("label", { class: "title" }, "Выучивается само на уровне (0 — нет)"), level),
            h("div", { class: "field" }, h("label", { class: "title" }, "Вкладка книги заклинаний"), skillLine),
        ),
        h(
            "div",
            { class: "field" },
            h("label", { class: "title" }, "Продаётся у тренера"),
            h(
                "div",
                { class: "picker-value" },
                trainerCaption,
                h(
                    "button",
                    {
                        class: "btn small",
                        onClick: async () => {
                            const picked = await pickDatabaseEntry("creature", learn.trainer);
                            if (!picked) return;
                            learn.trainer = picked.id;
                            onChange();
                        },
                    },
                    "Выбрать",
                ),
                learn.trainer ? h("button", { class: "btn small ghost", onClick: () => { learn.trainer = 0; onChange(); } }, "Убрать") : null,
            ),
        ),
        learn.trainer
            ? h(
                  "div",
                  { class: "field-row" },
                  h("div", { class: "field" }, h("label", { class: "title" }, "Цена у тренера, медь"), cost),
                  h("div", { class: "field" }, h("label", { class: "title" }, "Мин. уровень для покупки"), trainerLevel),
              )
            : null,
        field.hint ? h("div", { class: "hint" }, field.hint) : null,
    );
}

// ── Условия достижений ──────────────────────────────────────────────────────

function renderCriteria(field, values, onChange) {
    const list = Array.isArray(values[field.name]) ? values[field.name] : [];
    values[field.name] = list;

    const paramInput = (criteria, param) => {
        criteria.params = criteria.params ?? {};
        if (param.kind === "spell" || param.kind === "creature" || param.kind === "item") {
            const caption = h("div", { class: "grow small" }, refBadge(param.kind, criteria.params[param.name], { empty: "не выбрано" }));
            return h(
                "div",
                { class: "picker-value" },
                caption,
                h(
                    "button",
                    {
                        class: "btn small",
                        onClick: async () => {
                            const picked = param.kind === "spell" ? await pickSpell(criteria.params[param.name]) : await pickDatabaseEntry(param.kind, criteria.params[param.name]);
                            if (!picked) return;
                            criteria.params[param.name] = picked.id;
                            onChange();
                        },
                    },
                    "…",
                ),
            );
        }
        const node = h("input", { type: "number", value: criteria.params[param.name] ?? param.default ?? 0, step: "any" });
        node.addEventListener("input", () => {
            criteria.params[param.name] = node.value === "" ? 0 : Number(node.value);
            onChange({ silent: true });
        });
        return node;
    };

    return h(
        "div",
        { class: "field" },
        h("label", { class: "title" }, field.label),
        ...list.map((criteria, index) => {
            const spec = CRITERIA_TYPES.find((entry) => entry.value === criteria.type) ?? CRITERIA_TYPES[0];
            const select = h("select", {}, ...CRITERIA_TYPES.map((entry) => h("option", { value: entry.value, selected: entry.value === criteria.type }, entry.label)));
            select.addEventListener("change", () => {
                criteria.type = select.value;
                criteria.params = {};
                onChange();
            });
            return h(
                "div",
                { class: "effect-card" },
                h(
                    "div",
                    { class: "head" },
                    h("div", { class: "num" }, String(index + 1)),
                    h("div", { class: "grow" }, spec.label),
                    h("button", { class: "btn small danger", onClick: () => { list.splice(index, 1); onChange(); } }, "Удалить"),
                ),
                h("div", { class: "field" }, h("label", { class: "title" }, "Что нужно сделать"), select),
                ...spec.params.map((param) => h("div", { class: "field" }, h("label", { class: "title" }, param.label), paramInput(criteria, param))),
            );
        }),
        h("button", { class: "btn small", onClick: () => { list.push({ type: "kill", params: {} }); onChange(); } }, "+ Условие"),
    );
}

// ── Диалог NPC ──────────────────────────────────────────────────────────────

const GOSSIP_ACTIONS = [
    { value: "close", label: "Просто закрыть окно" },
    { value: "submenu", label: "Ответить текстом" },
    { value: "vendor", label: "Открыть торговлю" },
    { value: "trainer", label: "Открыть обучение" },
    { value: "innkeeper", label: "Привязать камень возвращения" },
    { value: "banker", label: "Открыть банк" },
    { value: "quest", label: "Предложить задание" },
    { value: "teleport", label: "Телепортировать игрока" },
    { value: "cast", label: "Применить заклинание на игрока" },
    { value: "item", label: "Выдать предмет" },
];

function renderGossipOptions(field, values, onChange) {
    const list = Array.isArray(values[field.name]) ? values[field.name] : [];
    values[field.name] = list;

    const gossipRef = (option, key, kind, label) =>
        h(
            "div",
            { class: "field" },
            h("label", { class: "title" }, label),
            h(
                "div",
                { class: "picker-value" },
                h("div", { class: "grow" }, refBadge(kind, option[key], { empty: "не выбрано" })),
                h(
                    "button",
                    {
                        class: "btn small",
                        onClick: async () => {
                            const picked = kind === "spell" ? await pickSpell(option[key]) : await pickDatabaseEntry(kind, option[key]);
                            if (!picked) return;
                            option[key] = picked.id;
                            onChange();
                        },
                    },
                    "Выбрать",
                ),
            ),
        );
    const gossipNumber = (option, key, label, fallback) => {
        const node = h("input", { type: "number", value: option[key] ?? fallback, min: 0 });
        node.addEventListener("input", () => {
            option[key] = Number(node.value) || 0;
            onChange({ silent: true });
        });
        return h("div", { class: "field" }, h("label", { class: "title" }, label), node);
    };
    const gossipPosition = (option) => {
        option.position = option.position ?? { map: 0, x: 0, y: 0, z: 0, o: 0 };
        const cell = (key, label) => {
            const node = h("input", { type: "number", value: option.position[key] ?? 0, step: "any" });
            node.addEventListener("input", () => {
                option.position[key] = Number(node.value) || 0;
                onChange({ silent: true });
            });
            return h("div", { style: { flex: "1" } }, h("div", { class: "small muted" }, label), node);
        };
        return h("div", { class: "field" }, h("label", { class: "title" }, "Куда телепортировать"), h("div", { style: { display: "flex", gap: "6px" } }, cell("map", "Карта"), cell("x", "X"), cell("y", "Y"), cell("z", "Z"), cell("o", "Поворот")));
    };

    const locInput = (holder, key, placeholder) => {
        holder[key] = holder[key] ?? { ru: "", en: "" };
        const node = h("input", { type: "text", value: holder[key].ru ?? "", placeholder });
        node.addEventListener("input", () => {
            holder[key] = { ...holder[key], ru: node.value };
            onChange({ silent: true });
        });
        return node;
    };

    return h(
        "div",
        { class: "field" },
        h("label", { class: "title" }, field.label),
        ...list.map((option, index) => {
            const select = h(
                "select",
                {},
                ...GOSSIP_ACTIONS.map((entry) => h("option", { value: entry.value, selected: entry.value === (option.action ?? "close") }, entry.label)),
            );
            select.addEventListener("change", () => {
                option.action = select.value;
                onChange();
            });
            return h(
                "div",
                { class: "effect-card" },
                h(
                    "div",
                    { class: "head" },
                    h("div", { class: "num" }, String(index + 1)),
                    h("div", { class: "grow" }, "Вариант ответа"),
                    h("button", { class: "btn small danger", onClick: () => { list.splice(index, 1); onChange(); } }, "Удалить"),
                ),
                h("div", { class: "field" }, h("label", { class: "title" }, "Что говорит игрок"), locInput(option, "text", "Например: Расскажи о деревне")),
                h("div", { class: "field" }, h("label", { class: "title" }, "Что происходит"), select),
                option.action === "submenu"
                    ? h("div", { class: "field" }, h("label", { class: "title" }, "Ответ NPC"), locInput(option, "reply", "Текст ответа"))
                    : null,
                option.action === "quest" ? gossipRef(option, "quest", "quest", "Какое задание") : null,
                option.action === "cast" ? gossipRef(option, "spell", "spell", "Какое заклинание") : null,
                option.action === "item" ? [gossipRef(option, "item", "item", "Какой предмет"), gossipNumber(option, "count", "Сколько", 1)] : null,
                option.action === "teleport" ? gossipPosition(option) : null,
            );
        }),
        h("button", { class: "btn small", onClick: () => { list.push({ text: { ru: "", en: "" }, action: "close" }); onChange(); } }, "+ Вариант ответа"),
    );
}

// ── Поведение существа ──────────────────────────────────────────────────────

function renderBehaviors(field, values, onChange, ctx) {
    const list = Array.isArray(values[field.name]) ? values[field.name] : [];
    values[field.name] = list;

    const paramInput = (rule, param) => {
        rule.params = rule.params ?? {};
        if (param.kind === "spell" || param.kind === "creature") {
            const caption = h("div", { class: "grow small" }, refBadge(param.kind, rule.params[param.name], { empty: "не выбрано" }));
            return h(
                "div",
                { class: "picker-value" },
                caption,
                h(
                    "button",
                    {
                        class: "btn small",
                        onClick: async () => {
                            const picked = param.kind === "spell" ? await pickSpell(rule.params[param.name]) : await pickDatabaseEntry("creature", rule.params[param.name]);
                            if (!picked) return;
                            rule.params[param.name] = picked.id;
                            onChange();
                        },
                    },
                    "…",
                ),
            );
        }
        if (param.kind === "loc") {
            // Правим сам объект реплики: копия «как было на отрисовке» теряла бы английский текст.
            const value = rule.params[param.name] && typeof rule.params[param.name] === "object" ? rule.params[param.name] : { ru: "", en: "" };
            const node = h("input", { type: "text", value: value.ru ?? "", placeholder: "Текст реплики" });
            node.addEventListener("input", () => {
                value.ru = node.value;
                rule.params[param.name] = value;
                onChange({ silent: true });
            });
            return node;
        }
        if (param.kind === "bool") {
            const node = h("input", { type: "checkbox", checked: Boolean(rule.params[param.name]) });
            node.addEventListener("change", () => {
                rule.params[param.name] = node.checked;
                onChange({ silent: true });
            });
            return h("label", { class: "check" }, node, "Да");
        }
        const node = h("input", { type: "number", value: rule.params[param.name] ?? param.default ?? 0, step: "any" });
        node.addEventListener("input", () => {
            rule.params[param.name] = node.value === "" ? 0 : Number(node.value);
            onChange({ silent: true });
        });
        return node;
    };

    const selectOf = (options, current, onPick) => {
        const node = h("select", {}, ...options.map((entry) => h("option", { value: entry.value, selected: entry.value === current }, entry.label)));
        node.addEventListener("change", () => onPick(node.value));
        return node;
    };

    return h(
        "div",
        { class: "field" },
        h("label", { class: "title" }, field.label),
        h("div", { class: "hint" }, "Правила «когда → что сделать → на кого». Работают на сервере без единой строки кода."),
        ...list.map((rule, index) => {
            const event = BEHAVIOR_EVENTS.find((entry) => entry.value === rule.event) ?? BEHAVIOR_EVENTS[0];
            const action = BEHAVIOR_ACTIONS.find((entry) => entry.value === rule.action) ?? BEHAVIOR_ACTIONS[0];
            const chance = h("input", { type: "number", value: rule.chance ?? 100, min: 1, max: 100 });
            chance.addEventListener("input", () => {
                rule.chance = Number(chance.value) || 100;
                onChange({ silent: true });
            });
            return h(
                "div",
                { class: "effect-card" },
                h(
                    "div",
                    { class: "head" },
                    h("div", { class: "num" }, String(index + 1)),
                    h("div", { class: "grow" }, `${event.label} → ${action.label}`),
                    h("button", { class: "btn small danger", onClick: () => { list.splice(index, 1); onChange(); } }, "Удалить"),
                ),
                h(
                    "div",
                    { class: "field-row" },
                    h("div", { class: "field" }, h("label", { class: "title" }, "Когда"), selectOf(BEHAVIOR_EVENTS, rule.event, (value) => { rule.event = value; rule.params = {}; onChange(); })),
                    h("div", { class: "field" }, h("label", { class: "title" }, "Что сделать"), selectOf(BEHAVIOR_ACTIONS, rule.action, (value) => { rule.action = value; onChange(); })),
                ),
                ...event.params.map((param) => h("div", { class: "field" }, h("label", { class: "title" }, param.label), paramInput(rule, param))),
                ...action.params.map((param) => h("div", { class: "field" }, h("label", { class: "title" }, param.label), paramInput(rule, param))),
                action.needsTarget
                    ? h("div", { class: "field" }, h("label", { class: "title" }, "На кого"), selectOf(BEHAVIOR_TARGETS, rule.target ?? "victim", (value) => { rule.target = value; onChange({ silent: true }); }))
                    : null,
                h("div", { class: "field" }, h("label", { class: "title" }, "Шанс срабатывания, %"), chance),
            );
        }),
        h(
            "button",
            {
                class: "btn small",
                onClick: () => {
                    list.push({ event: "aggro", action: "say", params: {}, target: "victim", chance: 100 });
                    onChange();
                },
            },
            "+ Правило поведения",
        ),
    );
}

// ── Списочные поля предметов ────────────────────────────────────────────────

/** Характеристики предмета: пары «что» + «сколько». */
function renderStatList(field, values, onChange) {
    const list = Array.isArray(values[field.name]) ? values[field.name] : [];
    values[field.name] = list;

    const row = (entry, index) => {
        const select = h(
            "select",
            {},
            ...STAT_LIST.map((stat) => h("option", { value: stat.value, selected: stat.value === entry.stat }, stat.label)),
        );
        select.addEventListener("change", () => {
            entry.stat = select.value;
            onChange();
        });
        const amount = h("input", { type: "number", value: entry.value ?? 0 });
        amount.addEventListener("input", () => {
            entry.value = amount.value === "" ? 0 : Number(amount.value);
            onChange({ silent: true });
        });
        return h(
            "div",
            { style: { display: "flex", gap: "8px", marginBottom: "6px" } },
            h("div", { style: { flex: "2" } }, select),
            h("div", { style: { flex: "1" } }, amount),
            h(
                "button",
                {
                    class: "btn small danger",
                    onClick: () => {
                        list.splice(index, 1);
                        onChange();
                    },
                },
                "×",
            ),
        );
    };

    return h(
        "div",
        { class: "field" },
        h("label", { class: "title" }, field.label),
        ...list.map(row),
        list.length >= 10 ? h("div", { class: "banner warn small" }, "Игра показывает не больше 10 характеристик.") : null,
        h(
            "button",
            {
                class: "btn small",
                onClick: () => {
                    list.push({ stat: "STAMINA", value: 10 });
                    onChange();
                },
            },
            "+ Характеристика",
        ),
    );
}

/** Заклинания предмета: при использовании, пока надет и т.п. */
function renderItemSpells(field, values, onChange, ctx) {
    const list = Array.isArray(values[field.name]) ? values[field.name] : [];
    values[field.name] = list;
    ctx.spellNames = ctx.spellNames ?? new Map();

    const row = (entry, index) => {
        const trigger = h(
            "select",
            {},
            ...SPELL_TRIGGERS.map((option) => h("option", { value: option.value, selected: option.value === entry.trigger }, option.label)),
        );
        trigger.addEventListener("change", () => {
            entry.trigger = trigger.value;
            onChange();
        });

        const cooldown = h("input", { type: "number", value: entry.cooldownSeconds ?? 0, min: 0, step: 1 });
        cooldown.addEventListener("input", () => {
            entry.cooldownSeconds = Number(cooldown.value || 0);
            onChange({ silent: true });
        });

        const caption = h(
            "div",
            { class: "grow" },
            refBadge("spell", entry.spell, { empty: "Не выбрано" }),
        );

        return h(
            "div",
            { class: "effect-card" },
            h(
                "div",
                { class: "head" },
                h("div", { class: "num" }, String(index + 1)),
                h("div", { class: "grow" }, "Заклинание предмета"),
                h(
                    "button",
                    {
                        class: "btn small danger",
                        onClick: () => {
                            list.splice(index, 1);
                            onChange();
                        },
                    },
                    "Удалить",
                ),
            ),
            h(
                "div",
                { class: "picker-value", style: { marginBottom: "10px" } },
                caption,
                h(
                    "button",
                    {
                        class: "btn small",
                        onClick: async () => {
                            const picked = await pickSpell(entry.spell);
                            if (!picked) return;
                            ctx.spellNames.set(picked.id, picked.name);
                            entry.spell = picked.id;
                            onChange();
                        },
                    },
                    "Выбрать",
                ),
            ),
            h(
                "div",
                { class: "field-row" },
                h("div", { class: "field" }, h("label", { class: "title" }, "Когда срабатывает"), trigger),
                h("div", { class: "field" }, h("label", { class: "title" }, "Перезарядка, с"), cooldown),
            ),
        );
    };

    return h(
        "div",
        { class: "field" },
        h("label", { class: "title" }, field.label),
        ...list.map(row),
        h(
            "button",
            {
                class: "btn small",
                onClick: () => {
                    list.push({ spell: 0, trigger: "ON_EQUIP", cooldownSeconds: 0 });
                    onChange();
                },
            },
            "+ Заклинание",
        ),
    );
}

const SOCKET_COLORS = [
    { value: "RED", label: "Красный" },
    { value: "YELLOW", label: "Жёлтый" },
    { value: "BLUE", label: "Синий" },
    { value: "META", label: "Метагнездо" },
];

/** До трёх сокетов — ровно столько поддерживает формат предмета. */
function renderSockets(field, values, onChange) {
    const list = Array.isArray(values[field.name]) ? values[field.name] : [];
    values[field.name] = list;

    return h(
        "div",
        { class: "field" },
        h("label", { class: "title" }, field.label),
        h(
            "div",
            { class: "chip-row", style: { marginBottom: "8px" } },
            ...list.map((color, index) =>
                h(
                    "button",
                    {
                        class: "chip active",
                        title: "Убрать сокет",
                        onClick: () => {
                            list.splice(index, 1);
                            onChange();
                        },
                    },
                    `${SOCKET_COLORS.find((option) => option.value === color)?.label ?? color} ✕`,
                ),
            ),
            list.length === 0 ? h("span", { class: "muted small" }, "Сокетов нет") : null,
        ),
        h(
            "div",
            { class: "chip-row" },
            ...SOCKET_COLORS.map((option) =>
                h(
                    "button",
                    {
                        class: "chip",
                        disabled: list.length >= 3,
                        onClick: () => {
                            if (list.length >= 3) return;
                            list.push(option.value);
                            onChange();
                        },
                    },
                    `+ ${option.label}`,
                ),
            ),
        ),
    );
}

// ── Экспертный редактор эффектов ────────────────────────────────────────────

const COMMON_TARGETS = [
    "UNIT_CASTER",
    "UNIT_TARGET_ENEMY",
    "UNIT_TARGET_ALLY",
    "UNIT_TARGET_ANY",
    "UNIT_SRC_AREA_ENEMY",
    "UNIT_DEST_AREA_ENEMY",
    "UNIT_SRC_AREA_ALLY",
    "UNIT_DEST_AREA_ALLY",
    "UNIT_CASTER_AREA_PARTY",
    "UNIT_PET",
    "DEST_CASTER",
    "DEST_DEST",
    "DEST_TARGET_ENEMY",
    "DEST_DB",
];

function targetSelect(catalog, value, onPick) {
    const all = catalog?.enums?.SpellImplicitTarget?.values ?? [];
    const common = all.filter((entry) => COMMON_TARGETS.includes(entry.key));
    const rest = all.filter((entry) => !COMMON_TARGETS.includes(entry.key));
    const node = h(
        "select",
        {},
        h("option", { value: "", selected: !value }, "— не задано —"),
        h(
            "optgroup",
            { label: "Частые" },
            ...common.map((entry) => h("option", { value: entry.key, selected: entry.key === value }, entry.label)),
        ),
        h(
            "optgroup",
            { label: "Остальные" },
            ...rest.map((entry) => h("option", { value: entry.key, selected: entry.key === value }, `${entry.label} (${entry.key})`)),
        ),
    );
    node.addEventListener("change", () => onPick(node.value));
    return node;
}

/** Поля конкретного эффекта/ауры — берутся из справочника типов tswow. */
/**
 * Поля шаблона эффекта из справочника tswow.
 * @param {object} options { advanced } — обычные поля или редкие («Дополнительно»)
 */
function templateFields(entry, effect, onChange, catalog, { advanced = false } = {}) {
    if (!entry) return [];
    effect.fields = effect.fields ?? {};
    const nodes = [];

    for (const field of entry.fields ?? []) {
        if (Boolean(field.advanced) !== advanced) continue;
        const value = effect.fields[field.name];
        const meta = fieldMeta(field.name);
        const label = meta?.label ?? field.name;
        const hint = meta?.hint ? h("div", { class: "hint" }, meta.hint) : null;

        // Поля-ссылки на другой контент показываем выбором из игры, а не
        // полем для номера: «указать номер объекта» — не работа для новичка.
        if (meta?.kind) {
            const caption = h("div", { class: "grow" }, refBadge(meta.kind, value, { empty: "не выбрано" }));
            nodes.push(
                h(
                    "div",
                    { class: "field" },
                    h("label", { class: "title" }, label),
                    h(
                        "div",
                        { class: "picker-value" },
                        caption,
                        h(
                            "button",
                            {
                                class: "btn small",
                                onClick: async () => {
                                    const picked =
                                        meta.kind === "spell" ? await pickSpell(value) : await pickDatabaseEntry(meta.kind, value);
                                    if (!picked) return;
                                    effect.fields[field.name] = picked.id;
                                    onChange();
                                },
                            },
                            "Выбрать",
                        ),
                        value
                            ? h(
                                  "button",
                                  {
                                      class: "btn small ghost",
                                      onClick: () => {
                                          effect.fields[field.name] = undefined;
                                          onChange();
                                      },
                                  },
                                  "Очистить",
                              )
                            : null,
                    ),
                    hint,
                ),
            );
            continue;
        }

        if (field.kind === "mask") {
            const options = enumOptions(catalog, field.enumName);
            const selected = new Set(Array.isArray(value) ? value : []);
            nodes.push(
                h(
                    "div",
                    { class: "field" },
                    h("label", { class: "title" }, label),
                    h(
                        "div",
                        { class: "chip-row" },
                        ...options.map((option) =>
                            h(
                                "button",
                                {
                                    class: `chip ${selected.has(option.key) ? "active" : ""}`,
                                    onClick: () => {
                                        if (selected.has(option.key)) selected.delete(option.key);
                                        else selected.add(option.key);
                                        effect.fields[field.name] = [...selected];
                                        onChange();
                                    },
                                },
                                option.label,
                            ),
                        ),
                    ),
                ),
            );
        } else if (field.kind === "enum") {
            const options = enumOptions(catalog, field.enumName);
            const node = h(
                "select",
                {},
                h("option", { value: "", selected: !value }, "— не задано —"),
                ...options.map((option) => h("option", { value: option.key, selected: option.key === value }, option.label)),
            );
            node.addEventListener("change", () => {
                effect.fields[field.name] = node.value || undefined;
                onChange();
            });
            nodes.push(h("div", { class: "field" }, h("label", { class: "title" }, label), node, hint));
        } else {
            const node = h("input", { type: "number", value: value ?? "" });
            node.addEventListener("input", () => {
                effect.fields[field.name] = node.value === "" ? undefined : Number(node.value);
                onChange({ silent: true });
            });
            nodes.push(h("div", { class: "field" }, h("label", { class: "title" }, label), node, hint));
        }
    }
    return nodes;
}

/** Есть ли у шаблона эффекта своё поле для этой ячейки (тогда сырое дублировать не надо). */
function templateHasField(entry, pattern) {
    return (entry?.fields ?? []).some((field) => pattern.test(field.name));
}

/**
 * «Дополнительно» у эффекта: остальные ячейки SpellEffect из tswow — редкие поля
 * шаблона (цепь, коэффициенты) и сырые ячейки, которых у шаблона нет. Свёрнуто,
 * чтобы не мешать простому сценарию, но доступно без ухода в код.
 */
function effectExtras(active, effect, onChange, catalog) {
    const nodes = [...templateFields(active, effect, onChange, catalog, { advanced: true })];

    const numberField = (label, key, hint) => {
        const input = h("input", { type: "number", value: effect[key] ?? "" });
        input.addEventListener("input", () => {
            effect[key] = input.value === "" ? undefined : Number(input.value);
            onChange({ silent: true });
        });
        return h("div", { class: "field" }, h("label", { class: "title" }, label), input, hint ? h("div", { class: "hint" }, hint) : null);
    };

    if (!templateHasField(active, /^Mechanic$/i)) {
        const options = enumOptions(catalog, "SpellEffectMechanic");
        const select = h(
            "select",
            {},
            h("option", { value: "", selected: !effect.mechanic }, "— не задана —"),
            ...options.map((option) => h("option", { value: option.key, selected: option.key === effect.mechanic }, option.label)),
        );
        select.addEventListener("change", () => {
            effect.mechanic = select.value || undefined;
            onChange();
        });
        nodes.push(
            h(
                "div",
                { class: "field" },
                h("label", { class: "title" }, "Механика"),
                select,
                h("div", { class: "hint" }, "Чем эффект считается для иммунитетов и рассеивания: оглушение, замедление, страх и так далее."),
            ),
        );
    }

    if (!templateHasField(active, /^TriggerSpell$/i)) {
        nodes.push(
            h(
                "div",
                { class: "field" },
                h("label", { class: "title" }, "Заклинание-триггер"),
                h(
                    "div",
                    { class: "picker-value" },
                    h("div", { class: "grow" }, refBadge("spell", effect.triggerSpell, { empty: "не выбрано" })),
                    h(
                        "button",
                        {
                            class: "btn small",
                            onClick: async () => {
                                const picked = await pickSpell(effect.triggerSpell);
                                if (!picked) return;
                                effect.triggerSpell = picked.id;
                                onChange();
                            },
                        },
                        "Выбрать",
                    ),
                    effect.triggerSpell
                        ? h(
                              "button",
                              {
                                  class: "btn small ghost",
                                  onClick: () => {
                                      effect.triggerSpell = undefined;
                                      onChange();
                                  },
                              },
                              "Очистить",
                          )
                        : null,
                ),
                h("div", { class: "hint" }, "Какое заклинание применит этот эффект — у типов, где это уместно."),
            ),
        );
    }

    if (!templateHasField(active, /Period/i)) nodes.push(numberField("Период ауры, мс", "auraPeriod", "Как часто срабатывает аура: 1000 — раз в секунду."));

    nodes.push(
        h(
            "div",
            { class: "field-row" },
            numberField("Разброс величины", "dieSides", "Итог = базовая величина + 1…разброс. 0 — без разброса."),
            numberField("Прирост за уровень", "perLevel", "Сколько добавляется к величине за каждый уровень заклинания."),
        ),
        h(
            "div",
            { class: "field-row" },
            numberField("Прирост за очко серии", "perCombo", "Для приёмов разбойника и друида: прибавка за каждое очко серии."),
            numberField("MiscValueB", "miscValueB", "Сырая вторая служебная величина эффекта."),
        ),
        numberField("MiscValueA", "miscValueA", "Сырая служебная величина. Заполняйте, только если у эффекта нет своего поля выше — она его перезапишет."),
    );

    return h(
        "details",
        { class: "field" },
        h("summary", { style: { cursor: "pointer", fontWeight: "600" } }, "Дополнительно", h("span", { class: "muted small" }, " · остальные поля эффекта из tswow")),
        ...nodes,
    );
}

function renderEffectsEditor(field, values, onChange, ctx) {
    const effects = Array.isArray(values[field.name]) ? values[field.name] : [];
    values[field.name] = effects;
    const catalog = ctx.catalog;
    // Без справочника выбирать нечего: списки типов эффектов и аур пусты.
    if (!catalog?.effects || !catalog?.auras) {
        return h("div", { class: "field" }, h("label", { class: "title" }, field.label), catalogMissing());
    }

    const card = (effect, index) => {
        const typeEntry = catalog.effects.find((entry) => entry.name === effect.type);
        const auraEntry = effect.aura ? catalog.auras.find((entry) => entry.name === effect.aura) : undefined;
        const active = auraEntry ?? typeEntry;
        const valueCell = active?.value_cell;
        const typeHelp = effect.type ? helpFor("effect", effect.type) : undefined;
        const auraHelp = effect.aura ? helpFor("aura", effect.aura) : undefined;
        const valueHelp = (auraHelp ?? typeHelp)?.value;

        const commentInput = h("input", { type: "text", value: effect.comment ?? "", placeholder: "Комментарий к эффекту (попадёт в код)" });
        commentInput.addEventListener("input", () => {
            effect.comment = commentInput.value;
            onChange({ silent: true });
        });

        const valueInput = h("input", { type: "number", value: effect.value ?? "" });
        valueInput.addEventListener("input", () => {
            effect.value = valueInput.value === "" ? undefined : Number(valueInput.value);
            onChange({ silent: true });
        });

        const radiusInput = h("input", { type: "number", value: effect.radius ?? "", min: 0 });
        radiusInput.addEventListener("input", () => {
            effect.radius = radiusInput.value === "" ? undefined : Number(radiusInput.value);
            onChange({ silent: true });
        });

        return h(
            "div",
            { class: "effect-card" },
            h(
                "div",
                { class: "head" },
                h("div", { class: "num" }, String(index + 1)),
                h("div", { class: "grow" }, auraEntry?.label ?? typeEntry?.label ?? "Новый эффект"),
                h(
                    "button",
                    {
                        class: "btn small",
                        disabled: index === 0,
                        title: "Поднять выше",
                        onClick: () => {
                            effects.splice(index - 1, 0, effects.splice(index, 1)[0]);
                            onChange();
                        },
                    },
                    "↑",
                ),
                h(
                    "button",
                    {
                        class: "btn small",
                        disabled: index === effects.length - 1,
                        title: "Опустить ниже",
                        onClick: () => {
                            effects.splice(index + 1, 0, effects.splice(index, 1)[0]);
                            onChange();
                        },
                    },
                    "↓",
                ),
                h(
                    "button",
                    {
                        class: "btn small danger",
                        onClick: () => {
                            effects.splice(index, 1);
                            onChange();
                        },
                    },
                    "Удалить",
                ),
            ),

            h(
                "div",
                { class: "field" },
                h("label", { class: "title" }, "Что делает эффект"),
                h(
                    "div",
                    { class: "picker-value" },
                    h("div", { class: "grow" }, typeEntry ? `${typeEntry.label} · ${typeEntry.name}` : "не выбрано"),
                    h(
                        "button",
                        {
                            class: "btn small",
                            onClick: async () => {
                                const picked = await pickCatalogEntry(catalog.effects, catalog.categories ?? {}, effect.type, "Тип эффекта", "effect");
                                if (!picked) return;
                                effect.type = picked;
                                const entry = catalog.effects.find((item) => item.name === picked);
                                if (!entry?.aura_capable) effect.aura = undefined;
                                effect.fields = {};
                                onChange();
                            },
                        },
                        "Выбрать",
                    ),
                ),
                typeHelp?.text ? h("div", { class: "hint" }, typeHelp.text) : null,
            ),

            typeEntry?.aura_capable
                ? h(
                      "div",
                      { class: "field" },
                      h("label", { class: "title" }, "Аура (что действует, пока эффект висит на цели)"),
                      h(
                          "div",
                          { class: "picker-value" },
                          h("div", { class: "grow" }, auraEntry ? `${auraEntry.label} · ${auraEntry.name}` : "не выбрана"),
                          h(
                              "button",
                              {
                                  class: "btn small",
                                  onClick: async () => {
                                      const picked = await pickCatalogEntry(catalog.auras, catalog.categories ?? {}, effect.aura, "Эффект ауры", "aura");
                                      if (!picked) return;
                                      effect.aura = picked;
                                      effect.fields = {};
                                      onChange();
                                  },
                              },
                              "Выбрать",
                          ),
                      ),
                      auraHelp?.text ? h("div", { class: "hint" }, auraHelp.text) : null,
                  )
                : null,

            h(
                "div",
                { class: "field-row" },
                h("div", { class: "field" }, h("label", { class: "title" }, "Основная цель"), targetSelect(catalog, effect.targetA, (value) => {
                    effect.targetA = value || undefined;
                    onChange();
                })),
                h("div", { class: "field" }, h("label", { class: "title" }, "Дополнительная цель"), targetSelect(catalog, effect.targetB, (value) => {
                    effect.targetB = value || undefined;
                    onChange();
                })),
            ),

            h(
                "div",
                { class: "field-row" },
                h(
                    "div",
                    { class: "field" },
                    h("label", { class: "title" }, valueCell ? valueCell.label : "Величина (базовые очки)"),
                    valueInput,
                    valueHelp ? h("div", { class: "hint" }, valueHelp) : null,
                ),
                h(
                    "div",
                    { class: "field" },
                    h("label", { class: "title" }, "Радиус, м"),
                    radiusInput,
                    h("div", { class: "hint" }, "Нужен только эффектам по площади."),
                ),
            ),

            ...templateFields(active, effect, onChange, catalog),

            effectExtras(active, effect, onChange, catalog),

            h("div", { class: "field" }, commentInput),
        );
    };

    return h(
        "div",
        { class: "field" },
        h("label", { class: "title" }, field.label),
        h("div", { class: "hint" }, "Заклинание может содержать до трёх эффектов — столько поддерживает формат игры."),
        ...effects.map(card),
        effects.length >= 3
            ? h("div", { class: "banner warn small" }, "Больше трёх эффектов игра не поддержит: лишние будут отброшены.")
            : null,
        h(
            "button",
            {
                class: "btn",
                onClick: () => {
                    effects.push({ type: "APPLY_AURA", aura: "MOD_DAMAGE_PERCENT_DONE", targetA: "UNIT_CASTER", fields: {} });
                    onChange();
                },
            },
            "+ Добавить эффект",
        ),
    );
}
