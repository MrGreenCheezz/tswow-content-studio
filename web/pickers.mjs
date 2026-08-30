// Диалоги выбора: иконка, существующее заклинание, эффект или аура.

import { api } from "./api.mjs";
import { t } from "/shared/i18n.mjs";
import { helpFor } from "/shared/effect-help.mjs";
import { debounce, h, modal, mount, plain } from "./ui.mjs";
import { modelPreview } from "./modelview.mjs";
import { entityLabel } from "./locale.mjs";
import { createAsyncPickerGuard } from "./async-picker.mjs";

// ── Бейдж ссылки: «#133 · Огненный шар ✓» или «#999 · не найдено ⚠» ────────

const lookupCache = new Map();
const pending = new Map();

/** Один запрос на пару kind:id; результат кэшируется на всё время сессии. */
function resolveReference(kind, id) {
    const key = `${kind}:${id}`;
    if (lookupCache.has(key)) return Promise.resolve(lookupCache.get(key));
    if (pending.has(key)) return pending.get(key);
    const promise = fetch(`/api/lookup?kind=${encodeURIComponent(kind)}&id=${encodeURIComponent(id)}`)
        .then((response) => response.json())
        .then((result) => {
            if (result.found !== null) lookupCache.set(key, result);
            pending.delete(key);
            return result;
        })
        .catch(() => {
            pending.delete(key);
            return { found: null, name: "", note: "" };
        });
    pending.set(key, promise);
    return promise;
}

/**
 * Подпись для номера записи. Сразу показывает «#id», потом дописывает имя из
 * игры или предупреждение, что такой записи нет.
 * @param {string} kind spell|item|creature|gameobject|title|faction|achievement|skill
 */
export function refBadge(kind, id, { empty = "не выбрано" } = {}) {
    if (id && typeof id === "object" && id.local) {
        const own = (localEntities[id.local] ?? []).find((entity) => entity.id === id.id);
        const node = h("span", { class: `ref-badge ${own ? "ok" : "bad"}`, title: own ? "Запись этого модуля" : "Записи с таким идентификатором в модуле уже нет" }, `★ ${own ? entityLabel(own) : id.id}`);
        return node;
    }
    const number = Number(id) || 0;
    if (!number) return h("span", { class: "muted" }, empty);
    const node = h("span", { class: "ref-badge" }, `#${number}`);
    if (!kind) return node;
    if (kind === "spell") {
        // Заклинание можно посмотреть целиком — карточка как в Spell Editor.
        node.classList.add("clickable");
        node.title = t("Показать карточку заклинания");
        node.addEventListener("click", (event) => {
            event.stopPropagation();
            showSpellCard(number);
        });
    }
    resolveReference(kind, number).then((result) => {
        if (result.found === true) {
            node.textContent = `${result.name} (#${number})`;
            node.classList.add("ok");
        } else if (result.found === false) {
            node.textContent = t(`#{1} — не найдено`, { 1: number });
            node.classList.add("bad");
            node.title = t("Записи с таким номером нет в игре: в игре это поле будет пустым.");
        } else if (result.note) {
            node.title = result.note;
        }
    });
    return node;
}

// ── Записи текущего модуля («мои») — их подставляют пикеры первыми ─────────
let localEntities = {};
/** Обновляется приложением при загрузке/сохранении модуля. */
export function setLocalEntities(byKind) {
    localEntities = byKind ?? {};
}
function localOptions(kind) {
    return (localEntities[kind] ?? []).filter((entity) => !entity.broken && entity.id).map((entity) => ({
        id: { local: kind, id: entity.id },
        name: entityLabel(entity),
        local: true,
    }));
}
function localRows(kind, close, query = "") {
    const needle = query.trim().toLowerCase();
    const mine = localOptions(kind).filter((entry) => !needle || entry.name.toLowerCase().includes(needle) || entry.id.id.includes(needle));
    if (mine.length === 0) return [];
    return [
        h("div", { class: "section-title" }, "Мои записи (этот модуль)"),
        ...mine.map((entry) =>
            h(
                "div",
                { class: "result-row", onClick: () => close(entry) },
                h("div", { class: "icon-tile" }, "★"),
                // Имя записи ввёл пользователь — показываем как есть, без перевода.
                h("div", { class: "grow" }, plain("div", {}, entry.name), h("div", { class: "small muted" }, "номер появится при сборке")),
                h("div", { class: "id" }, entry.id.id),
            ),
        ),
        h("div", { class: "section-title" }, "Из игры"),
    ];
}

let iconsAvailable = false;
export function setIconsAvailable(value) {
    iconsAvailable = value;
}

/**
 * Ссылка на картинку иконки. Принимает что угодно из данных: короткое имя
 * (Spell_Fire_FlameBolt), полный путь DBC (Interface\Icons\…) или номер иконки —
 * сервер сам найдёт файл, в том числе в старых наборах, где имя файла это номер.
 */
export function iconUrl(icon) {
    const name = iconShortName(String(icon ?? "").replace(/\//g, "\\")).replace(/\.blp$/i, "");
    return iconsAvailable && name ? `/icons/${encodeURIComponent(name.toLowerCase())}.png` : "";
}

/** Короткое имя иконки из полного пути DBC. */
export function iconShortName(path) {
    if (!path) return "";
    const cut = path.lastIndexOf("\\");
    return cut >= 0 ? path.slice(cut + 1) : path;
}

/** Сколько плиток иконок рисуем за раз; остальные подгружаются при прокрутке. */
const ICON_CHUNK = 240;

/** Плитка иконки: картинка с запасным текстом (имя), если PNG нет или не грузится. */
function iconTile(icon, current, onPick) {
    const url = icon.png === false ? "" : iconUrl(icon.name);
    const label = h("span", { class: "icon-tile-name" }, icon.name.slice(0, 16));
    const button = h("button", {
        class: `${icon.name.toLowerCase() === String(current ?? "").toLowerCase() ? "active" : ""} ${url ? "" : "no-png"}`,
        title: `${icon.name}${icon.id ? ` (id ${icon.id})` : ""}` + (url ? "" : " — " + t("нет PNG")),
        onClick: () => onPick(icon.name),
    });
    if (url) {
        const image = h("img", { src: url, alt: icon.name, loading: "lazy", draggable: "false" });
        image.addEventListener("error", () => { image.remove(); button.classList.add("no-png"); button.append(label); }, { once: true });
        button.append(image);
    } else {
        button.append(label);
    }
    return button;
}

/** Выбор иконки. Возвращает короткое имя (то, что ждёт Icon.setPath). */
export function pickIcon(current) {
    return modal({
        title: "Выбор иконки",
        width: "860px",
        body: (close) => {
            const grid = h("div", { class: "icon-grid" }, h("div", { class: "muted" }, "Загрузка…"));
            const counter = h("div", { class: "small muted", style: { margin: "4px 0 6px" } });
            const search = h("input", {
                type: "text",
                placeholder: "Поиск по названию, например: fire, heal, sword",
                value: "",
            });
            let items = [];
            let shown = 0;
            let observer = null;
            const requests = createAsyncPickerGuard();
            const sentinel = h("div", { class: "icon-grid-sentinel", style: { gridColumn: "1 / -1", height: "1px" } });

            /** Дорисовать следующую порцию плиток. */
            const more = () => {
                if (shown >= items.length) { sentinel.remove(); return; }
                const slice = items.slice(shown, shown + ICON_CHUNK);
                shown += slice.length;
                sentinel.remove();
                grid.append(...slice.map((icon) => iconTile(icon, current, close)));
                mount(counter, t("Показано {1} из {2}", { 1: shown, 2: items.length }), shown < items.length ? " — " + t("листайте вниз, чтобы увидеть остальные") : "");
                if (shown < items.length) {
                    grid.append(sentinel);
                    observer?.observe(sentinel);
                }
            };

            const load = async (query) => {
                const request = requests.begin({ query });
                try {
                    const result = await api.searchIcons(query, 100000);
                    if (!request.isCurrent()) return;
                    let nextItems = result.items;
                    if (result.total > nextItems.length) {
                        const next = await api.searchIcons(query, 100000, nextItems.length);
                        if (!request.isCurrent()) return;
                        nextItems = nextItems.concat(next.items);
                    }
                    if (!request.isCurrent()) return;
                    items = nextItems;
                    shown = 0;
                    observer?.disconnect();
                    mount(grid, items.length === 0 ? h("div", { class: "muted", style: { gridColumn: "1 / -1" } }, "Ничего не найдено") : null);
                    // Подгружаем порции по мере прокрутки списка (сам список прокручивается внутри модального окна)
                    observer = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting)) more(); }, { root: grid.closest(".modal > .body") ?? null, rootMargin: "400px" });
                    more();
                    // Текущая иконка — в начало, чтобы её было видно сразу
                    const active = grid.querySelector("button.active");
                    if (active) active.scrollIntoView({ block: "nearest" });
                } catch (error) {
                    if (!request.isCurrent()) return;
                    mount(grid, h("div", { class: "banner bad" }, error.message));
                }
            };

            search.addEventListener("input", () => requests.invalidate());
            search.addEventListener("input", debounce(() => load(search.value), 200));
            load(current ? String(current).replace(/^.*\\/, "") : "");
            setTimeout(() => search.focus(), 30);

            return h(
                "div",
                {},
                h("div", { class: "field" }, search),
                !iconsAvailable
                    ? h(
                          "div",
                          { class: "banner warn small" },
                          "Картинки иконок не распакованы — показаны только названия. Распакуйте иконки клиента в настройках студии " +
                              "или отдельным процессом: unpack.bat icons в папке студии.",
                      )
                    : null,
                counter,
                grid,
                h("div", { class: "hint" }, "Здесь все иконки клиента, а не только те, что уже используются в заклинаниях. Плитка с текстом вместо картинки — иконка ещё не распакована (или это своя иконка модуля): в игре она всё равно будет."),
            );
        },
    });
}

/** Расширение звукового файла: клиент держит и wav, и mp3, браузер играет оба. */
function soundExtension(file) {
    const match = /\.(wav|mp3)$/i.exec(String(file ?? ""));
    return match ? match[1].toLowerCase() : "";
}

/**
 * Выбор звука из клиента. Возвращает номер строки SoundEntries.
 *
 * Звук обязательно даём послушать: по имени «G_FreezingTrapExplode» угадать,
 * что это, нельзя, а ошибиться легко — в игре она обнаружится через сборку
 * данных и перезапуск клиента.
 */
export function pickSound(current) {
    return modal({
        title: "Выбор звука",
        width: "760px",
        body: (close) => {
            const list = h("div", { class: "result-list" }, h("div", { class: "muted" }, "Загрузка…"));
            const search = h("input", { type: "text", placeholder: "Название звука, например: fire cast или blizzard" });
            const counter = h("div", { class: "small muted", style: { margin: "4px 0 6px" } });
            const requests = createAsyncPickerGuard();

            const row = (entry) => {
                const files = (entry.files ?? []).filter((file) => soundExtension(file.file));
                return h(
                    "div",
                    { class: `result-row ${entry.id === Number(current) ? "active" : ""}`, onClick: () => close(entry) },
                    h(
                        "div",
                        { class: "grow" },
                        // Имя и путь — из DBC, переводу не подлежат.
                        plain("div", {}, entry.name),
                        entry.dir ? plain("div", { class: "small muted" }, entry.dir) : null,
                    ),
                    h(
                        "div",
                        { style: { display: "flex", gap: "4px", flexWrap: "wrap" } },
                        ...files.slice(0, 6).map((file, index) =>
                            h(
                                "button",
                                {
                                    class: "btn small ghost",
                                    title: file.file,
                                    onClick: (event) => {
                                        // Щелчок по «послушать» не должен выбирать строку.
                                        event.stopPropagation();
                                        new Audio(`/sound/${entry.id}-${file.index}.${soundExtension(file.file)}`).play().catch(() => {});
                                    },
                                },
                                files.length > 1 ? `▶ ${index + 1}` : "▶",
                            ),
                        ),
                    ),
                    h("div", { class: "id" }, `#${entry.id}`),
                );
            };

            const load = async (query) => {
                const request = requests.begin({ query });
                try {
                    const result = await api.searchSounds(query, 60);
                    if (!request.isCurrent()) return;
                    mount(list, ...(result.items.length === 0 ? [h("div", { class: "muted" }, "Ничего не найдено")] : result.items.map(row)));
                    mount(counter, t("Показано {1} из {2}", { 1: result.items.length, 2: result.total }));
                } catch (error) {
                    if (!request.isCurrent()) return;
                    mount(list, h("div", { class: "banner bad" }, error.message));
                }
            };

            search.addEventListener("input", () => requests.invalidate());
            search.addEventListener("input", debounce(() => load(search.value), 250));
            load("");
            setTimeout(() => search.focus(), 30);

            return h(
                "div",
                {},
                h("div", { class: "field" }, search),
                counter,
                list,
                h("div", { class: "hint" }, "У одного звука бывает несколько вариантов — игра выбирает случайный. Кнопки ▶ проигрывают каждый."),
            );
        },
    });
}

/**
 * Выбор внешнего вида заклинания.
 *
 * В SpellVisual.dbc нет ни одной строковой колонки — там одни номера, и выбирать
 * «визуал №67» вслепую бессмысленно. Поэтому образцом служит существующее
 * заклинание: человек ищет «огненный шар» и получает его внешний вид.
 *
 * @returns {Promise<{spell: number, visual: number, name: string}|undefined>}
 */
export function pickSpellVisual(current) {
    return modal({
        title: "Выбор внешнего вида",
        body: (close) => {
            const list = h("div", { class: "result-list" }, h("div", { class: "muted" }, "Загрузка…"));
            const search = h("input", { type: "text", placeholder: "Заклинание, чей вид взять: например, Огненный шар" });
            const counter = h("div", { class: "small muted", style: { margin: "4px 0 6px" } });
            const requests = createAsyncPickerGuard();

            const row = (sample) =>
                h(
                    "div",
                    { class: `result-row ${sample.visual === Number(current) ? "active" : ""}` , onClick: () => close(sample) },
                    h("div", {
                        class: "icon-tile",
                        style: iconUrl(sample.icon) ? { backgroundImage: `url(${iconUrl(sample.icon)})` } : undefined,
                    }),
                    h(
                        "div",
                        { class: "grow" },
                        // Название заклинания — текст из DBC, переводу не подлежит.
                        plain("div", {}, sample.name),
                        sample.rank ? plain("div", { class: "small muted" }, sample.rank) : null,
                    ),
                    h("div", { class: "id" }, t("вид №{1}", { 1: sample.visual })),
                );

            const load = async (query) => {
                const request = requests.begin({ query });
                try {
                    const result = await api.searchSpellVisuals(query, 60);
                    if (!request.isCurrent()) return;
                    mount(list, ...(result.items.length === 0 ? [h("div", { class: "muted" }, "Ничего не найдено")] : result.items.map(row)));
                    mount(counter, t("Показано {1} из {2}", { 1: result.items.length, 2: result.total }));
                } catch (error) {
                    if (!request.isCurrent()) return;
                    mount(list, h("div", { class: "banner bad" }, error.message));
                }
            };

            search.addEventListener("input", () => requests.invalidate());
            search.addEventListener("input", debounce(() => load(search.value), 250));
            load("");
            setTimeout(() => search.focus(), 30);

            return h(
                "div",
                {},
                h("div", { class: "field" }, search),
                counter,
                list,
                h("div", { class: "hint" }, "Внешний вид — это анимация, частицы и звук заклинания разом. Одинаковые виды сведены в одну строку, поэтому список короче списка заклинаний."),
            );
        },
    });
}

/** Выбор существующего заклинания игры. Возвращает объект спелла. */
export function pickSpell(current, { title = "Выбор заклинания" } = {}) {
    return modal({
        title,
        body: (close) => {
            const list = h("div", { class: "result-list" }, h("div", { class: "muted" }, "Загрузка…"));
            const search = h("input", {
                type: "text",
                placeholder: "Название или номер заклинания, например: Огненный шар или 133",
            });

            const counter = h("div", { class: "small muted", style: { margin: "4px 0 6px" } });
            // Заклинаний в датасете десятки тысяч: показываем порцию, остальное — по кнопке.
            const PAGE = 60;
            let query = "";
            let shown = 0;
            const requests = createAsyncPickerGuard();

            const spellRow = (spell) =>
                h(
                    "div",
                    { class: "result-row", onClick: () => close(spell) },
                    h("div", {
                        class: "icon-tile",
                        style: iconUrl(spell.icon) ? { backgroundImage: `url(${iconUrl(spell.icon)})` } : undefined,
                    }),
                    h(
                        "div",
                        { class: "grow" },
                        // Название и ранг — текст из DBC: переводить его нельзя.
                        plain("div", {}, spell.name),
                        spell.rank ? plain("div", { class: "small muted" }, spell.rank) : null,
                    ),
                    h(
                        "button",
                        {
                            class: "btn small ghost",
                            title: "Что делает это заклинание: описание с числами, эффекты, цели, длительность",
                            onClick: (event) => {
                                event.stopPropagation();
                                showSpellCard(spell.id);
                            },
                        },
                        "ⓘ",
                    ),
                    h("div", { class: "id" }, `#${spell.id}`),
                );

            const more = h(
                "button",
                {
                    class: "btn small ghost",
                    style: { margin: "6px 0" },
                    // Пока новый текст ждёт debounce, старая кнопка ещё видна.
                    // Не возобновляем старый query: при изменившемся поле это
                    // должен быть новый поиск, а не append старой страницы.
                    onClick: () => {
                        const text = search.value;
                        load(text, { append: text === query });
                    },
                },
                "Показать ещё",
            );

            const load = async (text, { append = false } = {}) => {
                const nextQuery = text;
                const offset = append ? shown : 0;
                const request = requests.begin({ query: nextQuery, offset, append });
                try {
                    const result = await api.searchSpells(nextQuery, PAGE, offset);
                    if (!request.isCurrent()) return;
                    query = nextQuery;
                    const rows = result.items.map(spellRow);
                    if (append) {
                        more.remove();
                        list.append(...rows);
                        shown += result.items.length;
                    } else {
                        shown = result.items.length;
                        mount(
                            list,
                            ...localRows("spell", close, query),
                            result.items.length === 0 ? h("div", { class: "muted" }, "Ничего не найдено") : null,
                            ...rows,
                        );
                    }
                    const total = result.total ?? shown;
                    mount(counter, total === 0 ? "" : t("Показано {1} из {2}", { 1: shown, 2: total }));
                    if (shown < total) list.append(more);
                } catch (error) {
                    if (!request.isCurrent()) return;
                    mount(list, h("div", { class: "banner bad" }, error.message));
                }
            };

            search.addEventListener("input", () => requests.invalidate());
            search.addEventListener("input", debounce(() => load(search.value), 250));
            load(current ? String(current) : "");
            setTimeout(() => search.focus(), 30);

            return h(
                "div",
                {},
                h("div", { class: "field" }, search),
                h("div", { class: "hint" }, "Список берётся из DBC выбранного датасета — в нём уже видны и ваши собственные заклинания. Искать можно по русскому и английскому названию или по номеру."),
                counter,
                list,
            );
        },
    });
}

const SQL_SOURCES = {
    area: { title: "Выбор зоны", search: (query, limit) => api.searchAreas(query, limit), empty: "Зоны не найдены" },
    quest: { title: "Выбор задания", search: (query, limit) => api.searchQuests(query, limit), empty: "Задания не найдены" },
    item: { title: "Выбор предмета", search: (query, limit) => api.searchItems(query, limit), empty: "Предметы не найдены" },
    creature: { title: "Выбор существа", search: (query, limit) => api.searchCreatures(query, limit), empty: "Существа не найдены" },
    gameobject: { title: "Выбор игрового объекта", search: (query, limit) => api.searchGameObjects(query, limit), empty: "Объекты не найдены" },
};

/**
 * Выбор записи из игровой базы (предмет, существо, объект).
 * База может быть не запущена — тогда предлагаем ввести номер вручную.
 */
export function pickDatabaseEntry(kind, current, { preview = "" } = {}) {
    const source = SQL_SOURCES[kind];
    return modal({
        title: source.title,
        body: (close) => {
            const list = h("div", { class: "result-list" }, h("div", { class: "muted" }, "Загрузка…"));
            // Панель модели: наводите на строку — видно, что за модель берёте.
            const panel = preview ? h("div", { class: "picker-preview" }) : null;
            const showModel = preview
                ? debounce((entry) => {
                      const display = preview === "creature" ? entry.model : entry.displayId;
                      mount(
                          panel,
                          // Имя из игры — как есть, без перевода.
                          plain("div", { class: "small muted" }, entry.name || `#${entry.id}`),
                          display
                              ? modelPreview(preview, display)
                              : h("div", { class: "hint" }, t("У этой записи модель не указана.")),
                      );
                  }, 350)
                : null;
            const search = h("input", { type: "text", placeholder: "Название или номер" });
            const manual = h("input", { type: "number", placeholder: "Ввести номер вручную", min: 0 });

            // Мировая база отдаёт не больше 500 строк за запрос: показываем порциями,
            // чтобы было видно, что список не кончился на первых шестидесяти.
            const STEP = 60;
            let limit = STEP;
            let query = "";
            const requests = createAsyncPickerGuard();

            const load = async (text, { grow = false } = {}) => {
                const nextQuery = text;
                const nextLimit = grow ? Math.min(500, limit + STEP) : STEP;
                const request = requests.begin({ query: nextQuery, limit: nextLimit, grow });
                try {
                    const { items, note } = await source.search(nextQuery, nextLimit);
                    if (!request.isCurrent()) return;
                    query = nextQuery;
                    limit = nextLimit;
                    const capped = items.length >= nextLimit;
                    mount(
                        list,
                        note ? h("div", { class: "banner warn small", title: "Живая база знает больше: в ней виден контент ваших модулей." }, note) : null,
                        ...localRows(kind, close, nextQuery),
                        items.length === 0 ? h("div", { class: "muted" }, source.empty) : null,
                        ...items.map((entry) =>
                            h(
                                "div",
                                {
                                    class: "result-row",
                                    onClick: () => close(entry),
                                    onMouseEnter: showModel ? () => showModel(entry) : undefined,
                                },
                                h(
                                    "div",
                                    { class: "grow" },
                                    // Имена из игровой базы показываем как есть, без перевода.
                                    plain("div", {}, entry.name || `#${entry.id}`),
                                    entry.subname || entry.itemLevel
                                        ? plain("div", { class: "small muted" }, entry.subname || `уровень предмета ${entry.itemLevel}`)
                                        : null,
                                ),
                                h("div", { class: "id" }, `#${entry.id}`),
                            ),
                        ),
                        capped
                            ? h(
                                  "div",
                                  { class: "small muted", style: { margin: "6px 0" } },
                                  t("Показано {1} — найдено больше", { 1: items.length }),
                                  " ",
                                  nextLimit < 500
                                      ? h(
                                            "button",
                                            {
                                                class: "btn small ghost",
                                                onClick: () => {
                                                    const text = search.value;
                                                    load(text, { grow: text === query });
                                                },
                                            },
                                            "Показать ещё",
                                        )
                                      : h("span", {}, t("уточните запрос")),
                              )
                            : null,
                    );
                } catch (error) {
                    if (!request.isCurrent()) return;
                    mount(list, ...localRows(kind, close, nextQuery), h("div", { class: "banner warn small" }, error.message));
                }
            };

            search.addEventListener("input", () => requests.invalidate());
            search.addEventListener("input", debounce(() => load(search.value), 300));
            load(current ? String(current) : "");
            setTimeout(() => search.focus(), 30);

            return h(
                "div",
                {},
                h("div", { class: "field" }, search),
                panel
                    ? h(
                          "div",
                          { class: "picker-with-preview" },
                          list,
                          h("div", { class: "picker-preview-side" }, h("div", { class: "hint" }, t("Наведите на строку — покажем модель.")), panel),
                      )
                    : list,
                h(
                    "div",
                    { class: "field", style: { marginTop: "12px" } },
                    h("label", { class: "title" }, "Или укажите номер напрямую"),
                    h(
                        "div",
                        { style: { display: "flex", gap: "8px" } },
                        manual,
                        h(
                            "button",
                            {
                                class: "btn",
                                onClick: () => {
                                    const value = Number(manual.value);
                                    if (value > 0) close({ id: value, name: "" });
                                },
                            },
                            "Взять номер",
                        ),
                    ),
                ),
            );
        },
    });
}

/**
 * Выбор эффекта или ауры из справочника.
 * @param {object[]} entries элементы каталога (catalog.auras / catalog.effects)
 */
export function pickCatalogEntry(entries, categories, current, title, helpKind) {
    return modal({
        title,
        body: (close) => {
            const list = h("div", { class: "result-list" });
            const search = h("input", { type: "text", placeholder: "Поиск: «урон», «скорость», MOD_STAT…" });
            let category = "";

            const render = () => {
                const query = search.value.trim().toLowerCase();
                const filtered = entries.filter((entry) => {
                    if (category && entry.category !== category) return false;
                    if (!query) return true;
                    const help = helpKind ? helpFor(helpKind, entry.name) : undefined;
                    return (
                        entry.label.toLowerCase().includes(query) ||
                        entry.name.toLowerCase().includes(query) ||
                        (help?.text ?? "").toLowerCase().includes(query)
                    );
                });
                mount(
                    list,
                    filtered.length === 0 ? h("div", { class: "muted" }, "Ничего не найдено") : null,
                    ...filtered.slice(0, 400).map((entry) => {
                        const help = helpKind ? helpFor(helpKind, entry.name) : undefined;
                        return h(
                            "div",
                            { class: "result-row", onClick: () => close(entry.name) },
                            h(
                                "div",
                                { class: "grow" },
                                h("div", {}, entry.label, entry.name === current ? " ✓" : ""),
                                // Пояснение в списке важнее технического имени:
                                // человек выбирает по смыслу, а не по константе.
                                help?.text
                                    ? h("div", { class: "small muted" }, help.text)
                                    : h("div", { class: "small muted" }, entry.name),
                            ),
                            h("div", { class: "id" }, categories[entry.category] ?? ""),
                        );
                    }),
                );
            };

            const categoryChips = h(
                "div",
                { class: "chip-row", style: { marginBottom: "10px" } },
                h(
                    "button",
                    {
                        class: "chip active",
                        onClick: (event) => {
                            category = "";
                            for (const chip of categoryChips.children) chip.classList.remove("active");
                            event.currentTarget.classList.add("active");
                            render();
                        },
                    },
                    "Все",
                ),
                ...Object.entries(categories).map(([key, label]) =>
                    h(
                        "button",
                        {
                            class: "chip",
                            onClick: (event) => {
                                category = key;
                                for (const chip of categoryChips.children) chip.classList.remove("active");
                                event.currentTarget.classList.add("active");
                                render();
                            },
                        },
                        label,
                    ),
                ),
            );

            search.addEventListener("input", debounce(render, 150));
            render();
            setTimeout(() => search.focus(), 30);

            return h("div", {}, h("div", { class: "field" }, search), categoryChips, list);
        },
    });
}

// ── Карточка заклинания «как в Spell Editor» ────────────────────────────────

const ms = (value) => (value >= 60000 ? `${Math.round((value / 60000) * 100) / 100} мин` : `${Math.round((value / 1000) * 100) / 100} сек`);

function kv(label, value) {
    if (value === undefined || value === null || value === "" || value === 0) return null;
    return h("div", { class: "kv" }, h("span", { class: "muted" }, `${label}: `), h("span", {}, String(value)));
}

/** Модальная карточка: всё о заклинании из DBC, описание с раскрытыми макросами. */
export function showSpellCard(id) {
    return modal({
        title: `Заклинание #${id}`,
        width: "720px",
        body: () => {
            const box = h("div", { class: "spell-card" }, h("div", { class: "muted" }, "Загрузка…"));
            api.spellInfo(id)
                .then((info) => {
                    let showRaw = false;
                    const descriptionNode = h("div", { class: "spell-desc" });
                    const renderDescription = () => {
                        const text = showRaw ? info.description : info.descriptionResolved;
                        mount(
                            descriptionNode,
                            // Описание из DBC — чужой текст: переводу не подлежит.
                            text ? plain("div", { style: { whiteSpace: "pre-wrap" } }, text) : h("div", { class: "muted small" }, "Описания нет"),
                            info.description && info.description !== info.descriptionResolved
                                ? h(
                                      "button",
                                      {
                                          class: "btn small ghost",
                                          style: { marginTop: "6px" },
                                          onClick: () => {
                                              showRaw = !showRaw;
                                              renderDescription();
                                          },
                                      },
                                      showRaw ? "Показать с числами" : "Показать с макросами ($s1, $d…)",
                                  )
                                : null,
                        );
                    };
                    renderDescription();

                    const stats = [
                        kv("Школа", info.schools.map((school) => school.label).join(", ")),
                        kv("Применение", info.castText),
                        kv("Перезарядка", info.cooldownMs ? ms(info.cooldownMs) : ""),
                        kv("Перезарядка категории", info.categoryCooldownMs ? ms(info.categoryCooldownMs) : ""),
                        kv("Стоимость", info.power.cost ? `${info.power.cost} (${info.power.label})` : info.power.costPercent ? `${info.power.costPercent}% (${info.power.label})` : ""),
                        kv("Дальность", info.range && info.range.max ? `${info.range.min ? `${info.range.min}–` : ""}${info.range.max} м${info.range.name ? ` (${info.range.name})` : ""}` : ""),
                        kv("Длительность", info.durationText),
                        kv("Уровень", info.levels.spell ? `${info.levels.spell}${info.levels.max ? ` (макс. ${info.levels.max})` : ""}` : ""),
                        kv("Стаков", info.stacks),
                        kv("Шанс срабатывания", info.procChance && info.procChance !== 101 ? `${info.procChance}%` : ""),
                        kv("Зарядов", info.procCharges),
                        kv("Макс. целей", info.maxTargets),
                        kv("Рассеивание", info.dispel && info.dispel.key !== "DISPEL_NONE" ? info.dispel.label : ""),
                        kv("Механика", info.mechanic?.label),
                        kv("Навык", info.skill?.name),
                        kv("Реагенты", info.reagents.length ? info.reagents.map((reagent) => `#${reagent.item} ×${reagent.count}`).join(", ") : ""),
                    ].filter(Boolean);

                    const effects = info.effects.map((effect) =>
                        h(
                            "div",
                            { class: "spell-effect" },
                            h(
                                "div",
                                {},
                                h("b", {}, `Эффект ${effect.index}: ${effect.typeLabel}`),
                                effect.aura ? h("span", {}, ` → ${effect.auraLabel}`) : null,
                                h("span", { class: "muted small" }, ` (${effect.aura || effect.type})`),
                            ),
                            effect.help ? h("div", { class: "small muted" }, effect.help) : null,
                            h(
                                "div",
                                { class: "small" },
                                [
                                    effect.valueText && effect.valueText !== "0" ? `значение ${effect.valueText}` : "",
                                    effect.perLevel ? `+${effect.perLevel} за уровень` : "",
                                    effect.periodMs ? `каждые ${ms(effect.periodMs)}` : "",
                                    effect.radius ? `радиус ${effect.radius} м` : "",
                                    effect.chainTargets ? `цепочка: ${effect.chainTargets}` : "",
                                    effect.targetA ? `цель: ${effect.targetA.label}${effect.targetB ? ` + ${effect.targetB.label}` : ""}` : "",
                                    effect.mechanic ? `механика: ${effect.mechanic.label}` : "",
                                    effect.miscValueA ? `MiscValueA ${effect.miscValueA}` : "",
                                    effect.miscValueB ? `MiscValueB ${effect.miscValueB}` : "",
                                    effect.itemType ? `предмет #${effect.itemType}` : "",
                                ]
                                    .filter(Boolean)
                                    .join(" · "),
                            ),
                            effect.triggerSpell
                                ? h(
                                      "div",
                                      { class: "small" },
                                      "запускает: ",
                                      h(
                                          "a",
                                          {
                                              href: "#",
                                              onClick: (event) => {
                                                  event.preventDefault();
                                                  showSpellCard(effect.triggerSpell.id);
                                              },
                                          },
                                          `${effect.triggerSpell.name || "заклинание"} (#${effect.triggerSpell.id})`,
                                      ),
                                  )
                                : null,
                        ),
                    );

                    mount(
                        box,
                        h(
                            "div",
                            { class: "spell-head" },
                            h("div", { class: "icon-tile big", style: iconUrl(info.icon) ? { backgroundImage: `url(${iconUrl(info.icon)})` } : undefined }),
                            h(
                                "div",
                                { class: "grow" },
                                h("div", { class: "spell-name" }, info.name ? plain("span", {}, info.name) : "(без названия)", info.rank ? plain("span", { class: "muted" }, ` — ${info.rank}`) : null),
                                h("div", { class: "small muted" }, [info.nameEn && info.nameEn !== info.name ? info.nameEn : "", `#${info.id}`, info.icon ? `иконка ${info.icon}` : ""].filter(Boolean).join(" · ")),
                            ),
                        ),
                        h("div", { class: "section-title" }, "Описание"),
                        descriptionNode,
                        info.auraDescriptionResolved ? h("div", { class: "small muted", style: { marginTop: "6px" } }, "Подсказка ауры: ", info.auraDescriptionResolved) : null,
                        h("div", { class: "section-title" }, "Свойства"),
                        h("div", { class: "kv-grid" }, ...stats),
                        h("div", { class: "section-title" }, `Эффекты (${effects.length})`),
                        effects.length ? h("div", {}, ...effects) : h("div", { class: "muted small" }, "Эффектов нет"),
                        info.attributes.length
                            ? [
                                  h("div", { class: "section-title" }, `Атрибуты (${info.attributes.length})`),
                                  h("div", { class: "chip-row" }, ...info.attributes.map((attribute) => h("span", { class: "chip", title: attribute.name }, attribute.label))),
                              ]
                            : null,
                    );
                })
                .catch((error) => mount(box, h("div", { class: "banner bad" }, error.message)));
            return box;
        },
        footer: (close) => [h("button", { class: "btn", onClick: () => close(undefined) }, "Закрыть")],
    });
}
