// Точка входа интерфейса студии.

import { api } from "./api.mjs";
import { renderFields } from "./forms.mjs";
import { renderGenericEditor, renderRegistrySelect } from "./generic.mjs";
import { ensureScreen, renderDesigner } from "./designer.mjs";
import { defaultScreen, pascalCase } from "/shared/ui-model.mjs";
import { iconShortName, iconUrl, pickDatabaseEntry, pickSpell, refBadge, setIconsAvailable, setLocalEntities } from "./pickers.mjs";
import { KINDS, slugify } from "/shared/model.mjs";
import { KIND_RECIPES, recipeDefaults } from "/shared/recipes/index.mjs";
import { describeSpell, describeSpellEn } from "/shared/recipes/spell-describe.mjs";
import { choiceDialog, confirmDialog, debounce, h, highlight, menuButton, modal, mount, plain, remount, toast } from "./ui.mjs";
import { clearLocal, loadLocal, savedAtLabel, saveLocal } from "./autosave.mjs";
import { entityLabel, entityName, formLocales, matchesName, primaryLocale, setLocaleConfig, withPrimary } from "./locale.mjs";
import { LOCALES } from "/shared/locales.mjs";
import { LANGUAGES, getLanguage, setLanguage, t } from "/shared/i18n.mjs";

/**
 * Язык интерфейса: из настроек студии (studio.config.json → lang). Английский словарь
 * shared/i18n/en.json грузится до первой отрисовки; без него остаёмся на русском.
 */
async function initLanguage(config) {
    const language = config?.lang === "en" ? "en" : "ru";
    if (language === "en") {
        try {
            const response = await fetch("/shared/i18n/en.json", { cache: "no-store" });
            setLanguage("en", await response.json());
        } catch {
            setLanguage("ru");
        }
    } else {
        setLanguage("ru");
    }
    document.documentElement.lang = getLanguage();
    document.title = t("Студия контента tswow");
}

/** Переключить язык: сохраняем в настройках и перезагружаем страницу (перерисовать всё дешевле так). */
async function switchLanguage(language) {
    try {
        await api.saveConfig({ lang: language });
        location.reload();
    } catch (error) {
        toast(error.message, "bad");
    }
}

const root = document.getElementById("app");

const state = {
    server: null,
    catalog: null,
    registries: [],
    module: "",
    entities: {},
    kind: "spell",
    draft: null,
    dirty: false,
    idTouched: false,
    // Под каким идентификатором открытая запись лежит на диске (пусто — ещё не сохранена).
    // Нужен, чтобы смена идентификатора переносила запись, а не плодила копии.
    savedId: "",
    preview: { code: "", warnings: [] },
    validation: null,
    busy: false,
    showPreviewOnNarrow: false,
    spellNames: new Map(),
    search: "",
    // Черновик из прошлой сессии, найденный в localStorage. Показывается баннером
    // и никогда не подставляется молча — см. web/autosave.mjs.
    pendingDraft: null,
};

const RECIPES = Object.fromEntries(Object.entries(KIND_RECIPES).map(([kind, value]) => [kind, value.recipes]));

// ── Загрузка ────────────────────────────────────────────────────────────────

async function boot() {
    try {
        state.server = await api.state();
        // Язык контента — не язык интерфейса: принять его нужно до первой отрисовки,
        // иначе список модуля успеет нарисоваться не на том языке.
        setLocaleConfig(state.server.config);
        await initLanguage(state.server.config);
        setIconsAvailable(state.server.icons);
    } catch (error) {
        mount(root, h("div", { class: "banner bad" }, `Не удалось связаться с сервером студии: ${error.message}`));
        return;
    }

    if (state.server.installed) {
        try {
            state.catalog = await api.catalog();
        } catch (error) {
            toast(`Справочник эффектов недоступен: ${error.message}`, "bad");
        }
        try {
            state.registries = (await api.registries()).registries ?? [];
        } catch (error) {
            toast(`Список реестров недоступен: ${error.message}`, "bad");
        }
    }

    const remembered = localStorage.getItem("studio.module");
    if (remembered && state.server.modules?.some((module) => module.name === remembered)) {
        await selectModule(remembered, { silent: true });
    }
    render();
}

async function selectModule(name, { silent = false } = {}) {
    if (!(await leaveDraft())) return;
    state.module = name;
    localStorage.setItem("studio.module", name);
    state.draft = null;
    state.savedId = "";
    state.validation = null;
    await reloadEntities();
    // Осталось незавершённое с прошлого раза — предложим вернуться к нему.
    state.pendingDraft = loadLocal(name);
    if (!silent) render();
}

async function reloadEntities() {
    if (!state.module) return;
    const { entities } = await api.entities(state.module);
    state.entities = entities;
    setLocalEntities(entities);
}

// ── Общая отрисовка ─────────────────────────────────────────────────────────

function render() {
    root.className = "";
    if (!state.server?.installed) {
        mount(root, renderSetup());
        return;
    }
    if (!state.module) {
        mount(root, topbar(), h("div", { style: { padding: "22px", overflowY: "auto" } }, renderModuleChooser()));
        return;
    }

    // Перерисовка заменяет содержимое панелей целиком, поэтому прокрутку
    // запоминаем и возвращаем — иначе форму «подбрасывает» наверх.
    const PANES = [".sidebar", ".editor-pane", ".preview-pane"];
    const scroll = PANES.map((selector) => [selector, document.querySelector(selector)?.scrollTop ?? 0]);

    mount(
        root,
        h(
            "div",
            { class: "layout" },
            topbar(),
            h(
                "div",
                { class: `workspace ${state.showPreviewOnNarrow ? "show-preview" : ""} ${state.draft?.kind === "addon" ? "designer-mode" : ""}` },
                h("aside", { class: "sidebar" }, renderSidebar()),
                h("main", { class: "editor-pane" }, restoreBanner(), renderEditor()),
                h("section", { class: "preview-pane" }, renderPreview()),
            ),
        ),
    );

    const restoreScroll = () => {
        for (const [selector, top] of scroll) {
            const pane = document.querySelector(selector);
            if (pane) pane.scrollTop = top;
        }
    };
    restoreScroll();
    // Дизайнер дорисовывает холст отложенно (ему нужна ширина готовой разметки), так что
    // в момент возврата панель ещё короткая и браузер подрезает прокрутку. Наш таймер
    // заведён позже дизайнерского и сработает после него.
    setTimeout(restoreScroll, 0);
}

function topbar() {
    return h(
        "header",
        { class: "topbar" },
        h("div", { class: "brand" }, "⚒ Студия контента tswow"),
        state.module
            ? h(
                  "select",
                  {
                      onChange: (event) => selectModule(event.target.value),
                      style: { width: "auto", minWidth: "180px" },
                  },
                  ...(state.server.modules ?? [])
                      .filter((module) => module.managed)
                      .map((module) => h("option", { value: module.name, selected: module.name === state.module }, module.name)),
              )
            : null,
        state.module ? h("button", { class: "btn small ghost", onClick: () => { state.module = ""; render(); } }, "Все модули") : null,
        h("div", { class: "spacer" }),
        state.module
            ? [
                  h("button", { class: "btn", disabled: state.busy, onClick: generateAll }, "Собрать код модуля"),
                  h("button", { class: "btn", disabled: state.busy, onClick: validateModule }, "Проверить компиляцию"),
                  h("button", { class: "btn small ghost", onClick: exportImportMenu, title: "Экспорт и импорт контента модуля" }, "⇅"),
              ]
            : null,
        jobsStrip(),
        h("div", { class: "path", title: state.server.config.installPath }, state.server.config.installPath),
        h("button", { class: "btn small ghost", title: getLanguage() === "en" ? "Переключить на русский" : "Switch to English", onClick: () => switchLanguage(getLanguage() === "en" ? "ru" : "en") }, getLanguage() === "en" ? "🌐 RU" : "🌐 EN"),
        h("button", { class: "btn small ghost", onClick: openSettings }, "Настройки"),
    );
}

/**
 * Полоса «студия сейчас занята».
 *
 * Распаковка карты зоны или разбор модели идут секундами, а раньше в это время
 * сервер вообще не отвечал — со стороны это выглядело как зависшая программа.
 * Теперь работа идёт в очереди и не мешает интерфейсу, но человеку надо видеть,
 * что она вообще идёт, иначе «долго» превращается в «сломалось».
 *
 * Узел один на всю жизнь страницы: перерисовка шапки не должна плодить опросы.
 */
const jobsNode = h("div", { class: "jobs-strip small muted", style: { display: "none", alignItems: "center", gap: "8px" } });

function jobsStrip() {
    return jobsNode;
}

/** Опрос очереди. Пока работы нет — раз в пять секунд, во время работы — раз в секунду. */
async function pollJobs() {
    // Пока работы нет — раз в полторы секунды: запрос к своему же серверу стоит
    // пару миллисекунд, а трёхсекундную задачу человек иначе не увидит вовсе.
    let delay = 1500;
    try {
        const { jobs = [] } = await api.jobs();
        const running = jobs.filter((job) => job.running);
        const failed = jobs.find((job) => job.error);
        if (running.length > 0) {
            const job = running[0];
            const progress = job.total > 0 ? ` ${job.done}/${job.total}` : "";
            const more = running.length > 1 ? t(" и ещё {1}", { 1: running.length - 1 }) : "";
            // Название задачи приходит с сервера уже переведённым.
            mount(jobsNode, h("span", { class: "spinner" }, "⏳"), plain("span", {}, `${job.title}${job.step ? ` — ${job.step}` : ""}${progress}${more}`));
            jobsNode.style.display = "flex";
            delay = 900;
        } else if (failed) {
            mount(jobsNode, plain("span", { class: "bad" }, `⚠ ${failed.title}: ${failed.error}`));
            jobsNode.style.display = "flex";
        } else {
            jobsNode.style.display = "none";
        }
    } catch {
        // Сервер закрыт или перезапускается — молча ждём дальше.
        jobsNode.style.display = "none";
    }
    setTimeout(pollJobs, delay);
}

// ── Экран первого запуска ───────────────────────────────────────────────────

function renderSetup() {
    const input = h("input", { type: "text", value: state.server?.config?.installPath ?? "", placeholder: "C:\\tswow\\tswow-install" });
    return h(
        "div",
        { style: { maxWidth: "720px", margin: "60px auto", padding: "0 20px" } },
        h("h1", {}, "Студия контента tswow"),
        h(
            "p",
            { class: "muted" },
            "Не удалось найти инсталяцию tswow автоматически. Укажите папку, в которой лежат подпапки ",
            h("code", {}, "modules"),
            " и ",
            h("code", {}, "bin"),
            ".",
        ),
        h("div", { class: "card" }, h("div", { class: "field" }, h("label", { class: "title" }, "Путь к инсталяции tswow"), input),
            h(
                "button",
                {
                    class: "btn primary",
                    onClick: async () => {
                        try {
                            state.server = await api.saveConfig({ installPath: input.value.trim() });
                            if (!state.server.installed) {
                                toast("По этому пути инсталяция tswow не найдена.", "bad");
                                return;
                            }
                            state.catalog = await api.catalog();
                            setIconsAvailable(state.server.icons);
                            toast("Инсталяция подключена", "good");
                            render();
                        } catch (error) {
                            toast(error.message, "bad");
                        }
                    },
                },
                "Подключить",
            )),
    );
}

// ── Выбор модуля ────────────────────────────────────────────────────────────

function renderModuleChooser() {
    const modules = state.server.modules ?? [];
    const managed = modules.filter((module) => module.managed);
    const others = modules.filter((module) => !module.managed);

    const card = (module) =>
        h(
            "div",
            { class: "card", style: { marginBottom: "10px" } },
            h(
                "div",
                { style: { display: "flex", alignItems: "center", gap: "12px" } },
                h(
                    "div",
                    { style: { flex: "1" } },
                    h("div", { style: { fontWeight: "600", fontSize: "15px" } }, module.name),
                    h(
                        "div",
                        { class: "small muted" },
                        [
                            module.hasDatascripts ? "датаскрипты" : null,
                            module.hasLivescripts ? "лайвскрипты" : null,
                            module.hasAddon ? "аддон" : null,
                            module.managed ? `контента: ${Object.values(module.counts ?? {}).reduce((sum, value) => sum + value, 0)}` : null,
                        ]
                            .filter(Boolean)
                            .join(" · ") || "пустой модуль",
                    ),
                ),
                module.managed
                    ? h("button", { class: "btn primary", onClick: () => selectModule(module.name) }, "Открыть")
                    : h(
                          "button",
                          {
                              class: "btn",
                              onClick: async () => {
                                  const ok = await confirmDialog(
                                      "Подключить модуль к студии?",
                                      `В модуле «${module.name}» появится папка content с исходниками конструктора. ` +
                                          "Существующий код модуля не пострадает: студия пишет только в datascripts/generated.",
                                      "Подключить",
                                  );
                                  if (!ok) return;
                                  await api.adoptModule(module.name);
                                  state.server = await api.state();
                                  await selectModule(module.name);
                              },
                          },
                          "Подключить",
                      ),
            ),
        );

    const nameInput = h("input", { type: "text", placeholder: "например: моя-первая-сборка" });
    return h(
        "div",
        { style: { maxWidth: "860px", margin: "0 auto" } },
        h("h2", {}, "Модули"),
        h(
            "div",
            { class: "card" },
            h("h3", {}, "Создать новый модуль"),
            h("div", { class: "field" }, nameInput,
                h("div", { class: "hint" }, "Имя станет папкой в modules/ и пространством имён для всех созданных объектов. Кириллица допускается — она превратится в латиницу.")),
            h(
                "button",
                {
                    class: "btn primary",
                    onClick: async () => {
                        const name = nameInput.value.trim();
                        if (!name) return toast("Введите имя модуля", "bad");
                        try {
                            const created = await api.createModule(name, "");
                            state.server = await api.state();
                            toast(`Модуль «${created.name}» создан`, "good");
                            await selectModule(created.name);
                        } catch (error) {
                            toast(error.message, "bad");
                        }
                    },
                },
                "Создать",
            ),
        ),
        managed.length > 0 ? h("h3", {}, "Модули студии") : null,
        ...managed.map(card),
        others.length > 0 ? h("h3", {}, "Другие модули инсталяции") : null,
        ...others.map(card),
    );
}

// ── Боковая панель ──────────────────────────────────────────────────────────

function renderSidebar() {
    const kinds = Object.entries(KINDS);
    const needle = state.search.trim().toLowerCase();
    const list = (state.entities[state.kind] ?? []).filter((entity) => matchesName(entity, needle));
    const searchInput = h("input", { type: "text", value: state.search, placeholder: "Поиск в модуле…", style: { marginBottom: "8px" } });
    searchInput.addEventListener("input", () => {
        state.search = searchInput.value;
        // Перерисовываем только список — иначе поле поиска теряет фокус.
        const listNode = document.querySelector(".entity-list");
        if (listNode) mount(listNode, ...entityRows());
    });

    // Разделы — списком с иконками и счётчиком: две дюжины кнопок вперемешку
    // с действиями раньше читались как свалка.
    const nav = h(
        "div",
        { class: "nav" },
        ...kinds.map(([kind, meta]) => {
            const count = (state.entities[kind] ?? []).length;
            return h(
                "button",
                {
                    class: `nav-item ${kind === state.kind ? "active" : ""}`,
                    disabled: !RECIPES[kind] && kind !== "generic" && kind !== "addon",
                    title: kind === "generic" ? "Достижения, звания, фракции, профессии, чары и все остальные реестры tswow" : meta.label,
                    onClick: () => {
                        state.kind = kind;
                        render();
                    },
                },
                h("span", { class: "ico" }, meta.icon),
                h("span", { class: "grow" }, meta.label),
                count ? h("span", { class: "count" }, String(count)) : null,
            );
        }),
    );

    // Действия раздела: главное — кнопкой, остальное — в один ряд мелкими.
    const extras = [
        ["spell", "item", "creature", "gameobject", "quest", "profession", "achievement", "world", "classkit"].includes(state.kind)
            ? h("button", { class: "btn small", title: "Открыть существующую запись игры в форме, поправить и сохранить как свою", onClick: () => importFromGame(state.kind) }, "Из игры…")
            : null,
        h("button", { class: "btn small ghost", title: "Готовые наборы контента: несколько записей сразу", onClick: openKits }, "🎁 Набор…"),
    ].filter(Boolean);

    return [
        nav,
        h(
            "div",
            {},
            h("button", { class: "btn primary", style: { width: "100%" }, onClick: () => startNew(state.kind) }, `+ ${KINDS[state.kind].newLabel}`),
            extras.length ? h("div", { style: { display: "flex", gap: "6px", marginTop: "6px" } }, ...extras) : null,
        ),
        h(
            "div",
            { style: { minHeight: "0", display: "flex", flexDirection: "column" } },
            h("div", { class: "sidebar-search" }, searchInput),
            h("div", { class: "entity-list" }, ...entityRows()),
        ),
    ];

    function entityRows() {
        const needle = state.search.trim().toLowerCase();
        const list = (state.entities[state.kind] ?? []).filter((entity) => matchesName(entity, needle));
        const rows = list.length === 0 ? [h("div", { class: "muted small" }, needle ? "Ничего не найдено." : "Пока пусто. Нажмите «Новое», чтобы создать первый объект.")] : [];
        return [
            ...rows,
            ...list.map((entity) => {
                const iconName = iconShortName(entity.icon ?? "");
                const picture = iconUrl(iconName);
                return h(
                    "div",
                    {
                        class: `entity-item ${state.draft?.id === entity.id && state.draft?.kind === entity.kind ? "active" : ""}`,
                        onClick: () => openEntity(entity),
                    },
                    h("div", {
                        class: "icon-tile",
                        style: picture ? { backgroundImage: `url(${picture})` } : undefined,
                    }, picture ? "" : KINDS[entity.kind]?.icon ?? "•"),
                    h(
                        "div",
                        { class: "name" },
                        // Название записи ввёл пользователь: показываем как есть, без перевода.
                        plain("div", {}, entityLabel(entity)),
                        h("div", { class: "kind" }, recipeLabel(entity)),
                    ),
                );
            }),
        ];
    }
}

function recipeLabel(entity) {
    if (entity.kind === "addon") return entity.params?.mode === "blizzard" ? "Правки стандартного интерфейса" : `Экран интерфейса${entity.params?.slash ? ` · /${entity.params.slash}` : ""}`;
    if (entity.kind === "generic") {
        const label = state.registries.find((registry) => registry.name === entity.registry)?.label ?? entity.registry ?? "";
        return entity.mode === "modify" ? `Изменение: ${label} #${entity.target || "?"}` : label;
    }
    const recipe = (RECIPES[entity.kind] ?? []).find((item) => item.id === entity.recipe);
    const label = recipe ? recipe.label : entity.recipe ?? "";
    // Правку игровой записи важно отличать в списке: она меняет чужое, а не создаёт своё.
    return entity.mode === "modify" ? t("Правка #{1} · {2}", { 1: entity.target || "?", 2: t(label) }) : label;
}

// ── Редактор ────────────────────────────────────────────────────────────────

async function startNew(kind) {
    if (!(await leaveDraft())) return;
    state.savedId = ""; // новая запись: на диске её ещё нет
    if (kind === "addon") {
        state.draft = { kind, id: "", name: { ru: "", en: "" }, params: { screen: defaultScreen("my-window"), slash: "", packets: { enabled: false, opcodeIn: 0, opcodeOut: 0 } }, enabled: true };
        state.idTouched = false;
        state.dirty = false;
        state.validation = null;
        render();
        return;
    }
    if (kind === "generic") {
        state.draft = {
            kind,
            id: "",
            registry: "",
            mode: "create",
            target: 0,
            name: { ru: "", en: "" },
            parent: 0,
            params: { createExtra: {}, values: {}, lists: {}, effectOverrides: [] },
            enabled: true,
        };
        state.idTouched = false;
        state.dirty = false;
        state.validation = null;
        render();
        return;
    }
    const recipes = RECIPES[kind];
    if (!recipes) return;
    const recipe = recipes[0];
    state.draft = {
        kind,
        id: "",
        recipe: recipe.id,
        name: { ru: "", en: "" },
        description: { ru: "", en: "" },
        icon: "",
        parent: recipe.defaults?.parent ?? 0,
        params: recipeDefaults(recipe),
        enabled: true,
    };
    state.idTouched = false;
    state.dirty = false;
    state.validation = null;
    render();
    schedulePreview();
}

/** Стартовые наборы: несколько связанных записей одним кликом. */
async function openKits() {
    let kits = [];
    try {
        kits = (await api.kits()).kits ?? [];
    } catch (error) {
        return toast(error.message, "bad");
    }
    const prefixInput = h("input", { type: "text", placeholder: "Префикс для идентификаторов, например: derevnya", value: "" });
    const chosen = await modal({
        title: "Стартовые наборы",
        body: (close) =>
            h(
                "div",
                {},
                h("div", { class: "hint", style: { marginBottom: "10px" } }, "Набор создаст несколько связанных записей: их можно править как обычные. Записи набора уже ссылаются друг на друга — задание знает своего волка и старейшину."),
                h("div", { class: "field" }, h("label", { class: "title" }, "Префикс (чтобы наборы не пересекались)"), prefixInput),
                h(
                    "div",
                    { class: "recipe-grid" },
                    ...kits.map((kit) =>
                        h(
                            "button",
                            { class: "recipe-card", onClick: () => close(kit) },
                            h("div", { class: "title" }, `${kit.emoji} ${kit.label}`),
                            h("div", { class: "hint" }, `${kit.hint} (${kit.count} записей)`),
                        ),
                    ),
                ),
            ),
    });
    if (!chosen) return;
    try {
        const prefix = prefixInput.value.trim() || chosen.id;
        const { created } = await api.applyKit(state.module, chosen.id, prefix);
        await reloadEntities();
        toast(`Добавлено записей: ${created.length}`, "good");
        render();
    } catch (error) {
        toast(error.message, "bad");
    }
}

/** Взять запись игры как черновик: значения приходят в экспертный рецепт. */
/**
 * Разделы, где записи выбираются не поиском по мировой базе, а готовым списком:
 * профессий, достижений, событий и веток талантов в игре немного.
 */
const LIST_IMPORT_KINDS = new Set(["profession", "achievement", "world", "classkit"]);

/** Выбор записи игры из готового списка (с фильтром по строке). */
async function pickFromList(kind, title) {
    let data;
    try {
        data = await api.importList(kind);
    } catch (error) {
        toast(error.message, "bad");
        return null;
    }
    return modal({
        title,
        body: (close) => {
            const list = h("div", { class: "result-list" });
            const search = h("input", { type: "text", placeholder: "Название или номер" });
            const draw = () => {
                const needle = search.value.trim().toLowerCase();
                const rows = (data.items ?? []).filter((item) => !needle || item.name.toLowerCase().includes(needle) || String(item.id).includes(needle));
                mount(
                    list,
                    rows.length === 0 ? h("div", { class: "muted" }, "Ничего не найдено.") : null,
                    ...rows.slice(0, 200).map((item) =>
                        h(
                            "div",
                            { class: "result-row", onClick: () => close(item) },
                            // Имя — из игры (без перевода), пояснение пишет студия (переводится).
                            h("div", { class: "grow" }, plain("div", {}, item.name), item.hint ? h("div", { class: "small muted" }, item.hint) : null),
                            h("div", { class: "id" }, `#${item.id}`),
                        ),
                    ),
                    rows.length > 200 ? h("div", { class: "small muted" }, t("Показано {1} — уточните запрос", { 1: 200 })) : null,
                );
            };
            search.addEventListener("input", debounce(draw, 150));
            draw();
            setTimeout(() => search.focus(), 30);
            return h("div", {}, data.note ? h("div", { class: "hint" }, data.note) : null, h("div", { class: "field" }, search), list);
        },
    });
}

async function importFromGame(kind) {
    if (!(await leaveDraft())) return;
    // Рецепт крафта — это заклинание, поэтому у него свой, привычный выбор.
    const recipe = state.draft?.recipe ?? "";
    const asRecipe = kind === "profession" && recipe === "craft";
    const picked = kind === "spell" || asRecipe
        ? await pickSpell(0, { title: asRecipe ? "Какой рецепт профессии взять из игры" : "Какое заклинание взять за основу" })
        : LIST_IMPORT_KINDS.has(kind)
          ? await pickFromList(kind, "Что взять из игры")
          : await pickDatabaseEntry(kind, 0);
    if (!picked) return;
    if (picked.local || typeof picked.id === "object") return toast("За основу берётся запись из игры — свои записи и так открываются в списке слева.", "bad");
    try {
        const { entity } = await api.importEntity(kind, picked.id, asRecipe ? "craft" : recipe);
        state.draft = {
            ...entity,
            id: slugify(`${entityName(entity) || kind}-${picked.id}`),
            enabled: true,
        };
        state.savedId = "";
        state.idTouched = false;
        state.dirty = true;
        state.validation = null;
        render();
        schedulePreview();
        toast(entity.note ?? "Черновик создан", "good");
    } catch (error) {
        toast(error.message, "bad");
    }
}

/**
 * Подпись записи для сообщений человеку. Собрана в одно место намеренно: когда
 * первичный язык контента перестанет быть русским, править придётся одну строку.
 */
function draftLabel(draft) {
    return String(entityLabel(draft)).trim() || t("без названия");
}

/**
 * Отпустить текущий черновик перед переходом. false — человек решил остаться.
 *
 * До этого любой переход (щелчок по соседней записи, «Новое», смена модуля,
 * «Из игры…», откат к версии) молча затирал несохранённое: единственный способ
 * потерять час работы одним движением мыши.
 */
async function leaveDraft() {
    if (!state.dirty || !state.draft) return true;
    const answer = await choiceDialog(
        "Есть несохранённые правки",
        t("«{1}» изменена. Сохранить перед переходом?", { 1: draftLabel(state.draft) }),
        [
            { key: "save", label: "Сохранить", kind: "primary" },
            { key: "drop", label: "Отбросить" },
        ],
    );
    if (answer === "cancel") return false;
    if (answer === "save") {
        await saveDraft();
        // Сохранение могло не пройти: нет названия, не выбран реестр, ошибка сервера.
        // Тогда уходить нельзя — правки всё ещё только в форме.
        return !state.dirty;
    }
    clearLocal(state.module);
    state.dirty = false;
    return true;
}

/**
 * Баннер «остался несохранённый черновик». Именно баннер, а не автоподстановка:
 * увидеть вместо ожидаемой записи вчерашнее состояние — худший вид сюрприза.
 */
function restoreBanner() {
    const pending = state.pendingDraft;
    if (!pending?.draft) return null;
    return h(
        "div",
        { class: "banner warn", style: { display: "flex", alignItems: "center", gap: "10px", marginBottom: "10px" } },
        h(
            "span",
            { class: "grow" },
            t("Остался несохранённый черновик «{1}» от {2}", { 1: draftLabel(pending.draft), 2: savedAtLabel(pending.savedAt) }),
        ),
        h(
            "button",
            {
                class: "btn small primary",
                onClick: async () => {
                    const draft = pending.draft;
                    state.pendingDraft = null;
                    if (!(await leaveDraft())) return;
                    state.draft = draft;
                    // Запись с таким идентификатором уже на диске — значит, это правка
                    // существующей, а не новая: иначе сохранение создало бы копию.
                    const exists = (state.entities[draft.kind] ?? []).some((entity) => entity.id === draft.id);
                    state.savedId = exists ? draft.id : "";
                    state.idTouched = true;
                    state.dirty = true;
                    state.validation = null;
                    render();
                    schedulePreview();
                },
            },
            "Восстановить",
        ),
        h(
            "button",
            {
                class: "btn small ghost",
                onClick: () => {
                    clearLocal(state.module);
                    state.pendingDraft = null;
                    render();
                },
            },
            "Отбросить",
        ),
    );
}

async function openEntity(entity) {
    if (!(await leaveDraft())) return;
    state.draft = JSON.parse(JSON.stringify(entity));
    state.draft.params = state.draft.params ?? {};
    state.savedId = state.draft.id ?? "";
    state.idTouched = true;
    state.dirty = false;
    state.validation = null;
    render();
    schedulePreview();
}

/**
 * Правка черновика.
 * options.silent — правка пришла из набора текста или числа: форму в этот момент
 * перерисовывать нельзя, иначе поле теряет фокус после первого же символа.
 */
function onDraftChange(options = {}) {
    state.dirty = true;
    if (!state.idTouched) {
        // Идентификатор тянется за названием только у новой, ещё не сохранённой записи.
        // Без названия он раньше становился общим «content» (запасной вариант slugify) —
        // и две безымянные записи дрались за один файл.
        const label = String(entityName(state.draft)).trim();
        state.draft.id = label ? slugify(label) : "";
        const idInput = document.querySelector('[data-role="entity-id"]');
        if (idInput) idInput.value = state.draft.id;
    }
    if (options.silent) {
        updateSaveButton();
    } else {
        render();
    }
    schedulePreview();
    scheduleAutosave();
}

/**
 * Черновик в localStorage. Задержка больше, чем у предпросмотра: сериализовать
 * всю запись на каждый символ незачем, а быстрее человек её потерять не успеет.
 */
const scheduleAutosave = debounce(() => {
    if (state.module && state.draft) saveLocal(state.module, state.draft);
}, 800);

/** Точечное обновление кнопки сохранения — вместо полной перерисовки. */
function updateSaveButton() {
    const button = document.querySelector('[data-role="save"]');
    if (button) button.textContent = t(state.dirty ? "Сохранить изменения" : "Сохранено");
}

const schedulePreview = debounce(async () => {
    if (!state.draft || !state.module) return;
    if (!state.draft.id || (state.draft.kind === "generic" && !state.draft.registry)) {
        state.preview = { code: "", warnings: [] };
        updatePreviewPane();
        return;
    }
    try {
        const result = await api.preview(state.module, state.draft);
        state.preview = { code: result.code, warnings: result.warnings ?? [] };
    } catch (error) {
        state.preview = { code: "", warnings: [error.message] };
    }
    updatePreviewPane();
}, 320);

function updatePreviewPane() {
    const pane = document.querySelector(".preview-pane");
    // Предпросмотр перерисовывается после каждой правки формы, а код в нём длинный:
    // без сохранения прокрутки читать его во время работы невозможно.
    if (pane) remount(pane, renderPreview());
}

function renderEditor() {
    if (!state.draft) {
        return h(
            "div",
            { class: "card" },
            h("h3", {}, "Начните с объекта"),
            h(
                "p",
                { class: "muted" },
                "Слева выберите раздел и нажмите «Новое», либо откройте уже созданный объект. " +
                    "Когда закончите — нажмите «Собрать код модуля»: студия запишет готовые датаскрипты, " +
                    "а «Проверить компиляцию» убедится, что они соберутся в tswow.",
            ),
        );
    }

    // Битая запись: её JSON не разобрался на сервере, вида контента у неё нет —
    // форму по такой записи не построить, поэтому объясняем, что чинить.
    if (state.draft.broken || !KINDS[state.draft.kind]) {
        return h(
            "div",
            { class: "card" },
            h("h3", {}, "Битая запись"),
            h("p", { class: "muted" }, "Файл этой записи не читается — открыть её в форме нельзя."),
            plain("div", { class: "small muted" }, state.draft.id ?? ""),
            state.draft.error ? plain("div", { class: "banner bad small" }, state.draft.error) : null,
            h("div", { class: "hint" }, "Поправьте JSON вручную в папке content модуля или удалите этот файл."),
        );
    }

    const ctx = { catalog: state.catalog, spellNames: state.spellNames, localEntities: state.entities };

    const idInput = h("input", {
        type: "text",
        value: state.draft.id ?? "",
        placeholder: "например: fire-arrow",
        dataset: { role: "entity-id" },
    });
    idInput.addEventListener("input", () => {
        state.idTouched = true;
        state.draft.id = slugify(idInput.value);
        state.dirty = true;
        updateSaveButton();
        schedulePreview();
    });

    if (state.draft.kind === "generic") return renderGenericEntity(idInput, ctx);
    if (state.draft.kind === "addon") {
        ensureScreen(state.draft);
        return [renderDesigner({ draft: state.draft, ctx, onChange: onDraftChange, idInput, moduleName: state.module }), editorActions()];
    }

    const kindRecipes = KIND_RECIPES[state.draft.kind];
    const recipes = kindRecipes?.recipes ?? [];
    const recipe = recipes.find((item) => item.id === state.draft.recipe) ?? recipes[0];
    const commonFields = kindRecipes?.common ?? [];
    const commonNames = new Set(commonFields.map((field) => field.name));

    return [
        h(
            "div",
            { class: "card" },
            h("h3", {}, `Что создаём: ${KINDS[state.draft.kind].icon} ${KINDS[state.draft.kind].one}`),
            h(
                "div",
                { class: "recipe-grid" },
                ...recipes.map((item) =>
                    h(
                        "button",
                        {
                            class: `recipe-card ${item.id === recipe.id ? "active" : ""}`,
                            onClick: () => {
                                if (item.id === state.draft.recipe) return;
                                const previous = recipes.find((entry) => entry.id === state.draft.recipe);
                                state.draft.recipe = item.id;
                                state.draft.params = { ...recipeDefaults(item), ...pickShared(state.draft.params, item) };
                                // Заклинание-основу подменяем, только если её не выбирал сам пользователь.
                                if (state.draft.parent === (previous?.defaults?.parent ?? 0)) {
                                    state.draft.parent = item.defaults?.parent ?? 0;
                                }
                                onDraftChange();
                            },
                        },
                        h("div", { class: "title" }, `${item.emoji ?? ""} ${item.label}`),
                        h("div", { class: "hint" }, item.hint),
                    ),
                ),
            ),
        ),

        h(
            "div",
            { class: "card" },
            h("h3", {}, "Основное"),
            modeSwitch(state.draft.kind, onDraftChange),
            // В режиме правки «запись-основа» не нужна: правим саму игровую запись.
            ...renderFields(
                state.draft.mode === "modify" ? commonFields.filter((field) => field.name !== "parent") : commonFields,
                state.draft,
                onDraftChange,
                ctx,
            ),
            state.draft.kind === "spell" && recipe.id !== "custom"
                ? h(
                      "button",
                      {
                          class: "btn small",
                          style: { marginTop: "-6px", marginBottom: "10px" },
                          title: "Собрать описание из настроек рецепта. $s1 и $d клиент заменит числами.",
                          onClick: () => {
                              const values = { ...recipeDefaults(recipe), ...(state.draft.params ?? {}) };
                              const ru = describeSpell(recipe.id, values);
                              if (!ru) return toast("Для этого рецепта автоописания нет", "bad");
                              state.draft.description = { ru, en: describeSpellEn(recipe.id, values) || state.draft.description?.en || "" };
                              onDraftChange();
                          },
                      },
                      "✍ Сгенерировать описание из настроек",
                  )
                : null,
            h(
                "div",
                { class: "field" },
                h("label", { class: "title" }, "Идентификатор в модуле"),
                idInput,
                h("div", { class: "hint" }, "Уникальное имя внутри модуля. По нему tswow закрепляет за объектом постоянный номер — менять его после сборки не стоит."),
            ),
        ),

        h(
            "div",
            { class: "card" },
            h("h3", {}, "Настройки: " + recipe.label),
            // Две колонки на широком экране: длинная простыня полей читается тяжело.
            h(
                "div",
                { class: "fields-grid" },
                ...renderFields(
                    recipe.fields.filter((field) => !commonNames.has(field.name)),
                    state.draft.params,
                    onDraftChange,
                    ctx,
                ),
            ),
        ),

        editorActions(),
    ];
}

/**
 * Панель действий под формой. На виду — сохранение и главное действие раздела,
 * остальное убрано в меню: восемь кнопок в ряд читались как приборная панель.
 */
function editorActions() {
    const isAddon = state.draft?.kind === "addon";
    return h(
        "div",
        { class: "action-bar" },
        h(
            "button",
            { class: "btn primary", disabled: state.busy, dataset: { role: "save" }, onClick: saveDraft },
            state.dirty ? "Сохранить изменения" : "Сохранено",
        ),
        isAddon ? h("button", { class: "btn", onClick: buildAddon, title: "Записать addon/generated/ui/*.ts и файл логики" }, "Собрать аддон") : null,
        h(
            "button",
            { class: "btn ghost", onClick: () => { state.showPreviewOnNarrow = !state.showPreviewOnNarrow; render(); } },
            state.showPreviewOnNarrow ? "Скрыть код" : "Показать код",
        ),
        h("div", { class: "spacer" }),
        menuButton(
            "Ещё…",
            [
                isAddon ? { label: "Проверить аддон (tsc)", onClick: validateAddon } : null,
                { label: "Дублировать запись", onClick: duplicateDraft },
                { label: "Скопировать в другой модуль…", onClick: copyToModule },
                { label: "История версий…", onClick: openHistory },
                { separator: true },
                { label: "Удалить запись", onClick: deleteDraft, danger: true },
            ].filter(Boolean),
            { title: "Остальные действия с записью" },
        ),
    );
}

async function buildAddon() {
    // Собирается ВЕСЬ раздел «Интерфейс» модуля, поэтому несохранённый экран без
    // названия молча не попадал бы в сборку — а человек ждёт обратного.
    if (state.dirty && !state.draft?.id) {
        return toast("Сначала укажите название экрана — без него запись не сохранить, и в сборку попадёт прежняя версия", "bad");
    }
    try {
        state.busy = true;
        if (state.dirty && state.draft?.id) {
            const entity = await persistDraft();
            if (entity.movedFrom) toast(t("Запись переименована: «{1}» → «{2}»", { 1: entity.movedFrom, 2: entity.id }), "good");
        }
        const result = await api.buildAddon(state.module);
        toast(`Аддон записан: ${result.files.length} файлов в ${result.directory}`, "good");
        for (const created of result.created ?? []) toast(`Создан файл: ${created}`, "good");
        for (const warning of result.warnings ?? []) toast(warning, "bad");
        state.validation = null;
    } catch (error) {
        toast(error.message, "bad");
    } finally {
        state.busy = false;
        render();
    }
}

async function validateAddon() {
    try {
        state.busy = true;
        render();
        const result = await api.validateAddon(state.module);
        state.validation = result;
        toast(result.summary, result.ok ? "good" : "bad");
        if (!result.ok && !state.showPreviewOnNarrow) {
            state.showPreviewOnNarrow = true;
        }
    } catch (error) {
        toast(error.message, "bad");
    } finally {
        state.busy = false;
        render();
    }
}

/** Вид ссылки для бейджа по реестру. */
const TARGET_KIND = { Spells: "spell", Items: "item", CreatureTemplates: "creature", Titles: "title", Factions: "faction", Achievements: "achievement", SkillLines: "skill" };
/** Пикер записи игры для режима «изменить» — по реестру. */
const TARGET_PICKERS = {
    Spells: "spell",
    Items: "item",
    CreatureTemplates: "creature",
};

/**
 * Виды записей, которые можно не только создавать, но и править прямо в игре:
 * значение — чем выбирать запись (пусто — только номером).
 *
 * tswow разрешает это у любого реестра (`std.X.load(номер)`), так что список
 * ограничен лишь тем, для чего у студии есть готовый выбор записи.
 */
const MODIFY_PICKERS = {
    spell: "spell",
    item: "item",
    creature: "creature",
    gameobject: "gameobject",
    quest: "quest",
    achievement: "",
    world: "",
    profession: "",
};

/** Рецепты, которые правку не поддерживают: у них своя процедура создания записи. */
const MODIFY_BLOCKED = {
    profession: ["craft"],
    world: ["fishing", "flight-path"],
};

/**
 * Переключатель «новая запись / правка того, что уже есть в игре».
 * В режиме правки код получается не create(), а load(номер): меняются только
 * заполненные поля, остальное у игровой записи остаётся как было.
 */
function modeSwitch(kind, onChange) {
    if (!(kind in MODIFY_PICKERS)) return null;
    // Эти рецепты правкой не занимаются: рецепт профессии добавляется в линию
    // навыка, рыбное место и маршрут полёта строятся своей процедурой. Предлагать
    // для них правку — значит обещать то, чего не будет.
    if ((MODIFY_BLOCKED[kind] ?? []).includes(state.draft.recipe)) return null;
    const modify = state.draft.mode === "modify";
    const picker = MODIFY_PICKERS[kind];
    const chip = (label, active, onClick) => h("button", { class: `chip ${active ? "active" : ""}`, onClick }, label);

    const target = h(
        "div",
        { class: "picker-value" },
        h("div", { class: "grow" }, refBadge(picker || kind, state.draft.target, { empty: "Запись не выбрана" })),
        h("input", {
            type: "number",
            min: 1,
            value: state.draft.target ?? "",
            placeholder: "номер",
            style: { width: "110px" },
            onInput: (event) => {
                state.draft.target = Number(event.target.value) || 0;
                onChange({ silent: true });
            },
        }),
        picker
            ? h(
                  "button",
                  {
                      class: "btn small",
                      onClick: async () => {
                          const picked = picker === "spell" ? await pickSpell(state.draft.target) : await pickDatabaseEntry(picker, state.draft.target, { preview: picker === "creature" || picker === "gameobject" || picker === "item" ? picker : "" });
                          if (!picked) return;
                          if (typeof picked.id === "object") return toast("Править можно записи игры; свои открывайте из списка слева.", "bad");
                          state.draft.target = picked.id;
                          if (!entityName(state.draft) && picked.name) state.draft.name = withPrimary(state.draft.name, picked.name);
                          onChange();
                      },
                  },
                  "Выбрать",
              )
            : null,
    );

    return h(
        "div",
        { class: "field", style: { marginBottom: "10px" } },
        h(
            "div",
            { class: "chip-row" },
            chip("Новая запись", !modify, () => {
                if (!modify) return;
                state.draft.mode = "create";
                onChange();
            }),
            chip("Править запись игры", modify, () => {
                if (modify) return;
                state.draft.mode = "modify";
                // Основа уже выбрана — её и правим: чаще всего этого и хотят.
                if (!state.draft.target && Number(state.draft.parent) > 0) state.draft.target = Number(state.draft.parent);
                onChange();
            }),
        ),
        modify ? target : null,
        modify
            ? h(
                  "label",
                  { class: "check" },
                  h("input", {
                      type: "checkbox",
                      checked: Boolean(state.draft.renameInGame),
                      onChange: (event) => {
                          state.draft.renameInGame = event.target.checked;
                          onChange();
                      },
                  }),
                  " Переименовать запись в игре",
              )
            : null,
        modify
            ? h(
                  "div",
                  { class: "hint" },
                  "Меняется только то, что вы тронули: остальное у записи остаётся как в игре. Название по умолчанию — подпись для списка студии, в игре оно не меняется. Правка видна всем, кто этой записью пользуется.",
              )
            : null,
    );
}

/** Редактор записи произвольного реестра. */
function renderGenericEntity(idInput, ctx) {
    const registry = state.registries.find((entry) => entry.name === state.draft.registry);
    const modify = state.draft.mode === "modify";
    const nameField = {
        name: "name",
        label: modify ? "Подпись (для списка в студии)" : "Название (для списка в студии)",
        type: "loc",
        required: true,
        hint: modify
            ? "Как эта правка будет называться в списке слева, например «Огненный шар сильнее»."
            : "Используется как подпись в списке и, если у записи есть поле «Название», подставляется в него при первом выборе.",
    };

    const modeToggle = h(
        "div",
        { class: "chip-row", style: { marginBottom: "10px" } },
        h(
            "button",
            {
                class: `chip ${modify ? "" : "active"}`,
                onClick: () => {
                    if (!modify) return;
                    state.draft.mode = "create";
                    onDraftChange();
                },
            },
            "Создать новую запись",
        ),
        h(
            "button",
            {
                class: `chip ${modify ? "active" : ""}`,
                onClick: () => {
                    if (modify) return;
                    state.draft.mode = "modify";
                    onDraftChange();
                },
            },
            "Изменить существующую",
        ),
    );

    const targetPicker = () => {
        const picker = registry ? TARGET_PICKERS[registry.name] ?? (registry.name.startsWith("GameObjectTemplates.") ? "gameobject" : "") : "";
        const caption = h("div", { class: "grow" }, refBadge(TARGET_KIND[registry?.name] ?? (registry?.name?.startsWith("GameObjectTemplates.") ? "gameobject" : ""), state.draft.target, { empty: "Не выбрана" }));
        const manual = h("input", { type: "number", value: state.draft.target ?? "", placeholder: "номер", style: { width: "120px" }, min: 1 });
        manual.addEventListener("input", () => {
            state.draft.target = Number(manual.value) || 0;
            onDraftChange({ silent: true });
        });
        return h(
            "div",
            { class: "field" },
            h("label", { class: "title" }, "Какую запись меняем"),
            h(
                "div",
                { class: "picker-value" },
                caption,
                manual,
                picker
                    ? h(
                          "button",
                          {
                              class: "btn small",
                              onClick: async () => {
                                  const picked = picker === "spell" ? await pickSpell(state.draft.target) : await pickDatabaseEntry(picker, state.draft.target);
                                  if (!picked) return;
                                  if (typeof picked.id === "object") return toast("Изменять можно только записи игры; свои открывайте из списка слева.", "bad");
                                  state.draft.target = picked.id;
                                  if (!entityName(state.draft) && picked.name) state.draft.name = withPrimary(state.draft.name, picked.name);
                                  onDraftChange();
                              },
                          },
                          "Выбрать из игры",
                      )
                    : null,
            ),
            h("div", { class: "hint" }, "Ниже заполните только то, что хотите поменять: пустые поля не трогаются."),
        );
    };

    return [
        h(
            "div",
            { class: "card" },
            h("h3", {}, modify ? "Что меняем" : "Что создаём"),
            modeToggle,
            h(
                "div",
                { class: "field" },
                renderRegistrySelect(state.registries, state.draft.registry, (name) => {
                    state.draft.registry = name;
                    state.draft.params = { createExtra: {}, values: {}, lists: {}, effectOverrides: [] };
                    // Первое удобство: название записи сразу идёт в поле Name, если оно есть.
                    const picked = state.registries.find((entry) => entry.name === name);
                    if (!modify && picked?.fields.some((field) => field.name === "Name" && field.kind === "loc") && entityName(state.draft)) {
                        state.draft.params.values.Name = { ...state.draft.name };
                    }
                    onDraftChange();
                }),
                registry?.hint ? h("div", { class: "hint" }, registry.hint) : null,
                registry
                    ? h("div", { class: "hint" }, `Класс tswow: ${registry.entity} · ${modify ? `загружается через ${registry.path}.load(номер)` : `создаётся через ${registry.path}.create(...)`}`)
                    : h("div", { class: "hint" }, `Доступно реестров: ${state.registries.length}. Все они прочитаны из типов установленной версии tswow.`),
            ),
            registry && modify ? targetPicker() : null,
            ...renderFields([nameField], state.draft, onDraftChange, ctx),
            !modify && registry?.createKind === "static"
                ? h(
                      "div",
                      { class: "field" },
                      h("label", { class: "title" }, "Идентификатор в модуле"),
                      idInput,
                      h("div", { class: "hint" }, "По нему tswow закрепляет постоянный номер записи."),
                  )
                : registry && !modify
                  ? h("div", { class: "hint" }, "Этот реестр выдаёт номера сам — идентификатор в модуле не нужен.")
                  : null,
            !modify && registry?.hasParent
                ? renderFields(
                      [{ name: "parent", label: "Запись-основа (номер)", type: "number", min: 0, hint: "Не обязательно. Новая запись создастся копией существующей." }],
                      state.draft,
                      onDraftChange,
                      ctx,
                  )
                : null,
        ),
        registry ? renderGenericEditor(registry, state.draft.params, onDraftChange, ctx, { modify }) : null,
        registry && modify && registry.name === "Spells" ? renderEffectOverrides(ctx) : null,
        editorActions(),
    ];
}

/** Правка эффектов существующего заклинания: величина или полная замена. */
function renderEffectOverrides(ctx) {
    const params = state.draft.params;
    params.effectOverrides = Array.isArray(params.effectOverrides) ? params.effectOverrides : [];
    const list = params.effectOverrides;

    return h(
        "div",
        { class: "card" },
        h("h3", {}, "Эффекты заклинания"),
        h(
            "div",
            { class: "hint", style: { marginBottom: "10px" } },
            "У заклинания до трёх эффектов (1, 2, 3). Можно поменять только число — например, урон или процент — " +
                "или задать эффект заново целиком.",
        ),
        ...list.map((override, index) => {
            const indexSelect = h(
                "select",
                {},
                ...[0, 1, 2].map((value) => h("option", { value, selected: Number(override.index) === value }, `Эффект ${value + 1}`)),
            );
            indexSelect.addEventListener("change", () => {
                override.index = Number(indexSelect.value);
                onDraftChange({ silent: true });
            });
            const modeSelect = h(
                "select",
                {},
                h("option", { value: "value", selected: override.mode !== "replace" }, "Поменять только величину"),
                h("option", { value: "replace", selected: override.mode === "replace" }, "Задать эффект заново"),
            );
            modeSelect.addEventListener("change", () => {
                override.mode = modeSelect.value;
                if (override.mode === "replace" && !override.effect) override.effect = { type: "SCHOOL_DAMAGE", targetA: "UNIT_TARGET_ENEMY", fields: {} };
                onDraftChange();
            });
            const valueInput = h("input", { type: "number", value: override.value ?? "", step: "any" });
            valueInput.addEventListener("input", () => {
                override.value = valueInput.value === "" ? undefined : Number(valueInput.value);
                onDraftChange({ silent: true });
            });
            const holder = { effects: override.mode === "replace" ? [override.effect ?? {}] : [] };
            return h(
                "div",
                { class: "effect-card" },
                h(
                    "div",
                    { class: "head" },
                    h("div", { class: "num" }, String(index + 1)),
                    h("div", { class: "grow" }, "Правка эффекта"),
                    h("button", { class: "btn small danger", onClick: () => { list.splice(index, 1); onDraftChange(); } }, "Удалить"),
                ),
                h(
                    "div",
                    { class: "field-row" },
                    h("div", { class: "field" }, h("label", { class: "title" }, "Какой эффект"), indexSelect),
                    h("div", { class: "field" }, h("label", { class: "title" }, "Что сделать"), modeSelect),
                ),
                override.mode === "replace"
                    ? renderFields([{ name: "effects", label: "Новое содержимое эффекта", type: "effects" }], holder, (options) => {
                          override.effect = holder.effects[0];
                          onDraftChange(options);
                      }, ctx)
                    : h(
                          "div",
                          { class: "field" },
                          h("label", { class: "title" }, "Новая величина"),
                          valueInput,
                          h("div", { class: "hint" }, "Для урона и лечения — очки; для процентных аур — проценты. Отрицательные значения уменьшают."),
                      ),
            );
        }),
        h("button", { class: "btn small", onClick: () => { list.push({ index: 0, mode: "value" }); onDraftChange(); } }, "+ Правка эффекта"),
    );
}

/** При смене рецепта сохраняем совпадающие по имени параметры. */
function pickShared(previous, recipe) {
    const shared = {};
    for (const field of recipe.fields) {
        if (previous && previous[field.name] !== undefined) shared[field.name] = previous[field.name];
    }
    return shared;
}

/**
 * Запись черновика на диск. Одна дверь для всех кнопок, которые сохраняют по пути
 * («Сохранить», «Собрать аддон», «Собрать код модуля», «Проверить компиляцию»):
 * сервер должен знать, под каким именем запись лежит сейчас (previousId), иначе
 * смена идентификатора оставляет на диске обе копии.
 */
async function persistDraft() {
    // Имя окна — это имя файла экрана и глобального фрейма в игре. У новой записи
    // оно ещё заводское (MyWindow): подставляем идентификатор, иначе все экраны
    // модуля называются одинаково, сборка нумерует их MyWindow2/MyWindow3, и в игре
    // получается несколько почти одинаковых окон.
    const screen = state.draft?.kind === "addon" && !state.draft.updated ? state.draft.params?.screen : null;
    if (screen && state.draft.id && (!screen.name || screen.name === "MyWindow")) screen.name = pascalCase(state.draft.id);
    const { entity } = await api.saveEntity(state.module, { ...state.draft, previousId: state.savedId || "" });
    state.draft = entity;
    state.savedId = entity.id;
    // У сохранённой записи идентификатор больше не бегает за названием: это её имя
    // на диске, и переименовывать её нужно осознанно — полем «Идентификатор».
    state.idTouched = true;
    state.dirty = false;
    // Запись легла на диск — отложенная копия больше не нужна и только запутает.
    clearLocal(state.module);
    state.pendingDraft = null;
    await reloadEntities();
    return entity;
}

async function saveDraft() {
    if (!state.draft?.id) return toast("Сначала укажите название", "bad");
    if (state.draft.kind === "generic" && !state.draft.registry) return toast("Выберите, что создаём", "bad");
    if (state.draft.mode === "modify" && !state.draft.target) return toast("Укажите номер изменяемой записи", "bad");
    try {
        state.busy = true;
        const entity = await persistDraft();
        // Сервер мог сдвинуть идентификатор, чтобы не затереть чужую запись с таким же
        if (entity.renamedFrom) toast(t("Запись «{1}» уже была — сохранено как «{2}»", { 1: entity.renamedFrom, 2: entity.id }), "good");
        else if (entity.movedFrom) toast(t("Запись переименована: «{1}» → «{2}»", { 1: entity.movedFrom, 2: entity.id }), "good");
        else toast("Сохранено", "good");
    } catch (error) {
        toast(error.message, "bad");
    } finally {
        state.busy = false;
        render();
    }
}

async function duplicateDraft() {
    if (!state.draft) return;
    const copy = JSON.parse(JSON.stringify(state.draft));
    copy.id = `${copy.id}-copy`;
    copy.name = withPrimary(copy.name, t("{1} (копия)", { 1: entityLabel(copy) }));
    delete copy.updated; // копия — новая запись, чужой файл она занять не должна
    state.draft = copy;
    state.savedId = "";
    state.idTouched = true;
    state.dirty = true;
    render();
    schedulePreview();
}

/** Строка списка «кто ссылается»: щелчок открывает ту запись, а не удаляет эту. */
function dependentRow(dependent, close) {
    return h(
        "div",
        { class: "result-row", onClick: () => close({ open: dependent }) },
        h(
            "div",
            { class: "grow" },
            // Имя записи ввёл человек — показываем как есть, без перевода.
            plain("div", {}, dependent.label || dependent.id),
            h("div", { class: "small muted" }, `${KINDS[dependent.kind]?.label ?? dependent.kind} · ${dependent.path}`),
        ),
        h("div", { class: "id" }, "открыть"),
    );
}

/** Стереть запись и разобраться с последствиями. */
async function removeEntity(kind, id, force) {
    try {
        const result = await api.deleteEntity(state.module, kind, id, { force });
        state.draft = null;
        state.savedId = "";
        state.dirty = false;
        clearLocal(state.module);
        state.pendingDraft = null;
        await reloadEntities();
        // Файл логики удалённого экрана отключён, а не стёрт: код в нём мог быть нужен
        if (result?.archived) toast(t("Файл логики отключён: {1}", { 1: result.archived }), "good");
        if (result?.cleaned?.length) toast(t("Ссылки обнулены в записях: {1}", { 1: result.cleaned.length }), "good");
        toast("Удалено");
        render();
    } catch (error) {
        toast(error.message, "bad");
    }
}

async function deleteDraft() {
    if (!state.draft?.id) return;
    const kind = state.draft.kind;
    const id = state.draft.id;
    const label = draftLabel(state.draft);

    // Сначала спрашиваем, кто на неё смотрит: удалять вслепую — способ сломать
    // половину модуля и узнать об этом через две сборки.
    let dependents = [];
    try {
        dependents = (await api.dependents(state.module, kind, id)).dependents ?? [];
    } catch (error) {
        // Спросить не вышло — врать, что зависимых нет, нельзя: честно предупреждаем.
        toast(t("Проверить ссылки не удалось: {1}", { 1: error.message }), "bad");
    }

    if (dependents.length === 0) {
        const ok = await confirmDialog(
            "Удалить объект?",
            t("«{1}» будет удалён из модуля. Код исчезнет после следующей сборки.", { 1: label }),
            "Удалить",
        );
        if (!ok) return;
        await removeEntity(kind, id, false);
        return;
    }

    const answer = await modal({
        title: "На запись ссылаются другие",
        body: (close) =>
            h(
                "div",
                {},
                h("div", { class: "hint" }, t("Что ссылается на «{1}» — щёлкните, чтобы открыть:", { 1: label })),
                ...dependents.map((dependent) => dependentRow(dependent, close)),
                h(
                    "div",
                    { class: "banner warn small", style: { marginTop: "8px" } },
                    "Если удалить, ссылки на эту запись в перечисленных местах обнулятся. Прежние значения останутся в истории каждой из них.",
                ),
            ),
        footer: (close) => [
            h("button", { class: "btn", onClick: () => close("cancel") }, "Отмена"),
            h("button", { class: "btn danger", onClick: () => close("force") }, "Удалить и обнулить ссылки"),
        ],
    });

    if (answer && typeof answer === "object" && answer.open) {
        const target = (state.entities[answer.open.kind] ?? []).find((entity) => entity.id === answer.open.id);
        if (target) openEntity(target);
        else toast("Записи с таким идентификатором в модуле уже нет", "bad");
        return;
    }
    if (answer !== "force") return;
    await removeEntity(kind, id, true);
}

// ── Предпросмотр и проверки ─────────────────────────────────────────────────

function renderPreview() {
    // Панель кода занимает место формы целиком (в дизайнере аддона — всегда),
    // а кнопка «Скрыть код» живёт под формой: без своей кнопки выйти было нечем.
    const back = state.showPreviewOnNarrow
        ? h(
              "button",
              {
                  class: "btn small",
                  onClick: () => {
                      state.showPreviewOnNarrow = false;
                      render();
                  },
              },
              state.draft?.kind === "addon" ? "← К дизайнеру" : "← К форме",
          )
        : null;
    const blocks = [
        h(
            "div",
            { style: { display: "flex", gap: "8px", alignItems: "center", justifyContent: "space-between" } },
            h("h3", { style: { margin: "0" } }, "Код, который получится"),
            back,
        ),
    ];

    for (const warning of state.preview.warnings ?? []) {
        blocks.push(h("div", { class: "banner warn small" }, warning));
    }

    if (state.validation) {
        const validation = state.validation;
        const refs = validation.references;
        if (refs) {
            if (refs.problems?.length) {
                blocks.push(
                    h(
                        "div",
                        { class: "banner bad small" },
                        h("div", { style: { marginBottom: "6px" } }, `Ссылки на несуществующие записи: ${refs.problems.length}. В игре эти поля окажутся пустыми.`),
                        ...refs.problems.slice(0, 15).map((problem) => h("div", {}, `«${problem.entity}» → ${problem.where}: ${problem.message}`)),
                    ),
                );
            } else if (refs.checked > 0) {
                blocks.push(h("div", { class: "banner good small" }, `Ссылки на игровые записи проверены: ${refs.checked}, все существуют.`));
            }
            if (refs.unavailable) {
                blocks.push(h("div", { class: "banner warn small" }, "Часть ссылок (предметы, существа, объекты) проверить нельзя: база данных не запущена. Запустите консоль tswow и повторите проверку."));
            } else if (refs.offline) {
                blocks.push(h("div", { class: "banner warn small" }, "Предметы, существа и объекты проверены по дампу TDB (консоль tswow не запущена): записи ваших модулей и правки базы там не видны."));
            }
        }
        if (validation.ok) blocks.push(h("div", { class: "banner good small" }, validation.summary));
        else {
            blocks.push(
                h(
                    "div",
                    { class: "banner bad small" },
                    h("div", { style: { marginBottom: "6px" } }, validation.summary),
                    ...(validation.errors ?? []).slice(0, 12).map((error) =>
                        h(
                            "div",
                            { style: { marginBottom: "6px" } },
                            h("div", {}, error.entity ? `«${error.entity}»` : error.file, ` — ${error.message}`),
                            error.hint ? h("div", { class: "muted" }, error.hint) : null,
                        ),
                    ),
                ),
            );
        }
    }

    const code = state.preview.code || "// Здесь появится код выбранного объекта";
    const pre = h("pre", { class: "code", dataset: { scrollKey: "preview-code" } });
    pre.innerHTML = highlight(code);
    blocks.push(pre);
    return blocks;
}

async function generateAll() {
    try {
        state.busy = true;
        render();
        if (state.dirty && state.draft?.id) {
            // «Не сохранено» снимает persistDraft и только после удачной записи: если
            // сервер ответил ошибкой, правки остаются несохранёнными и кнопка это покажет.
            await persistDraft();
        }
        const result = await api.generate(state.module);
        await reloadEntities();
        toast(`Код записан: ${result.files.length} файлов в ${result.directory}`, "good");
        for (const warning of result.warnings ?? []) toast(warning, "bad");
        showNextSteps(result);
    } catch (error) {
        toast(error.message, "bad");
    } finally {
        state.busy = false;
        render();
    }
}

async function validateModule() {
    try {
        state.busy = true;
        render();
        if (state.dirty && state.draft?.id) {
            // Только после удачного сохранения: иначе несохранённые правки
            // помечались бы сохранёнными и терялись при следующем открытии.
            await persistDraft();
        }
        await api.generate(state.module);
        state.validation = await api.validate(state.module);
        toast(state.validation.summary, state.validation.ok ? "good" : "bad");
    } catch (error) {
        toast(error.message, "bad");
    } finally {
        state.busy = false;
        render();
    }
}

// ── Экспорт / импорт / копирование / история ────────────────────────────────

async function exportImportMenu() {
    const choice = await modal({
        title: "Перенос контента",
        body: (close) =>
            h(
                "div",
                {},
                h("p", { class: "muted small" }, "Экспорт сохраняет все записи модуля в один JSON-файл. Импорт добавляет записи из такого файла (совпадающие идентификаторы по умолчанию не трогаются)."),
                h(
                    "div",
                    { style: { display: "flex", gap: "8px", flexWrap: "wrap" } },
                    h("button", { class: "btn primary", onClick: () => close("export") }, "Скачать экспорт модуля"),
                    h("button", { class: "btn", onClick: () => close("import") }, "Импортировать из файла…"),
                    h("button", { class: "btn", onClick: () => close("import-overwrite") }, "Импортировать с заменой…"),
                ),
            ),
    });
    if (!choice) return;
    if (choice === "export") {
        try {
            const payload = await api.exportModule(state.module);
            const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
            const link = document.createElement("a");
            link.href = URL.createObjectURL(blob);
            link.download = `${state.module}-content.json`;
            document.body.append(link);
            link.click();
            link.remove();
            setTimeout(() => URL.revokeObjectURL(link.href), 2000);
        } catch (error) {
            toast(error.message, "bad");
        }
        return;
    }
    const picker = document.createElement("input");
    picker.type = "file";
    picker.accept = "application/json,.json";
    picker.onchange = async () => {
        const file = picker.files?.[0];
        if (!file) return;
        try {
            const payload = JSON.parse(await file.text());
            const result = await api.importModule(state.module, payload, choice === "import-overwrite");
            await reloadEntities();
            toast(`Импорт: добавлено ${result.added}, заменено ${result.replaced}, пропущено ${result.skipped}`, "good");
            render();
        } catch (error) {
            toast(`Импорт не удался: ${error.message}`, "bad");
        }
    };
    picker.click();
}

async function copyToModule() {
    if (!state.draft?.id) return toast("Сначала сохраните запись", "bad");
    const targets = (state.server.modules ?? []).map((module) => module.name);
    const select = h("select", {}, ...targets.map((name) => h("option", { value: name, selected: name === state.module }, name)));
    const idInput = h("input", { type: "text", value: state.draft.id, placeholder: "Идентификатор в целевом модуле" });
    const ok = await modal({
        title: "Скопировать запись",
        body: () => h("div", {}, h("div", { class: "field" }, h("label", { class: "title" }, "В какой модуль"), select), h("div", { class: "field" }, h("label", { class: "title" }, "Идентификатор"), idInput)),
        footer: (close) => [h("button", { class: "btn", onClick: () => close(false) }, "Отмена"), h("button", { class: "btn primary", onClick: () => close(true) }, "Скопировать")],
    });
    if (!ok) return;
    try {
        if (state.dirty) await persistDraft();
        const { entity } = await api.copyEntity(state.module, state.draft.kind, state.draft.id, select.value, idInput.value.trim());
        state.server = await api.state();
        if (select.value === state.module) await reloadEntities();
        toast(`Скопировано в «${select.value}» как ${entity.id}`, "good");
        render();
    } catch (error) {
        toast(error.message, "bad");
    }
}

async function openHistory() {
    if (!state.draft?.id) return toast("У несохранённой записи истории ещё нет", "bad");
    if (!(await leaveDraft())) return;
    let versions = [];
    try {
        versions = (await api.history(state.module, state.draft.kind, state.draft.id)).versions ?? [];
    } catch (error) {
        return toast(error.message, "bad");
    }
    const picked = await modal({
        title: "История версий",
        body: (close) =>
            h(
                "div",
                {},
                versions.length === 0 ? h("div", { class: "muted" }, "Сохранённых версий пока нет — они появляются после каждого сохранения (хранится до 20).") : null,
                ...versions.map((version) =>
                    h(
                        "div",
                        { class: "result-row", onClick: () => close(version.stamp) },
                        h("div", { class: "grow" }, version.when.replace("T", " ").replace("Z", " UTC")),
                        h("div", { class: "id" }, "открыть"),
                    ),
                ),
            ),
    });
    if (!picked) return;
    try {
        const { entity } = await api.historyVersion(state.module, state.draft.kind, state.draft.id, picked);
        state.draft = { ...entity, id: state.draft.id };
        state.dirty = true;
        render();
        schedulePreview();
        toast("Версия загружена в форму. Нажмите «Сохранить», чтобы вернуть её.", "good");
    } catch (error) {
        toast(error.message, "bad");
    }
}

// ── Памятка «что дальше» ────────────────────────────────────────────────────

async function showNextSteps(result) {
    let info;
    try {
        info = await api.nextSteps(state.module);
    } catch {
        return;
    }
    await modal({
        title: "Код собран. Что дальше?",
        body: () =>
            h(
                "div",
                {},
                h("div", { class: "banner good small" }, `Файлы записаны в ${result.directory}`),
                info.attached === false
                    ? h(
                          "div",
                          { class: "banner bad small" },
                          `Модуль «${info.module}» НЕ подключён к датасету ${info.dataset}: в dataset.conf параметр Dataset.Modules = [${info.modulesSetting}] не содержит ни модуля, ни "all". Добавьте его, иначе build data модуль не увидит.`,
                      )
                    : info.attached === true
                      ? h("div", { class: "banner good small" }, `Модуль подключён к датасету ${info.dataset}.`)
                      : null,
                ...info.steps.map((step, index) =>
                    h(
                        "div",
                        { class: "effect-card" },
                        h("div", { class: "head" }, h("div", { class: "num" }, String(index + 1)), h("div", { class: "grow" }, step.title)),
                        step.command ? h("pre", { class: "code", style: { padding: "6px 10px", marginBottom: "6px" } }, step.command) : null,
                        h("div", { class: "hint" }, step.text),
                    ),
                ),
                info.idsFile ? h("div", { class: "hint" }, `Номера созданных записей после сборки — в файле ${info.idsFile}`) : null,
            ),
    });
}

// ── Распаковка иконок ───────────────────────────────────────────────────────

/**
 * Первый запуск: что студия достаёт из клиента сама.
 *
 * В репозитории лежит только код — ассеты игры распространять нельзя, поэтому
 * иконки, текстуры интерфейса и исходники FrameXML студия распаковывает при
 * первом старте. Здесь видно, что уже готово, и можно повторить распаковку.
 */
function firstRunBlock() {
    const box = h("div", { class: "field" }, h("label", { class: "title" }, "Данные из клиента"), h("div", { class: "muted small" }, "Загрузка…"));
    let timer = null;

    const draw = (status) => {
        const plan = status.plan ?? {};
        const waiting = [plan.icons && "иконки", plan.ui && "текстуры интерфейса", plan.framexml && "исходники FrameXML"].filter(Boolean);
        mount(
            box,
            h("label", { class: "title" }, "Данные из клиента"),
            h(
                "div",
                { class: "hint", style: { marginBottom: "6px" } },
                "Ассеты игры в репозитории не хранятся: студия достаёт их из вашего клиента при первом запуске. Повторный запуск только докачивает недостающее.",
            ),
            status.running
                ? h("div", { class: "banner small" }, t("Идёт распаковка: {1}", { 1: status.step || "…" }))
                : h(
                      "div",
                      { class: `banner small ${status.error ? "warn" : ""}` },
                      status.error
                          ? status.error
                          : waiting.length === 0
                            ? t("Всё на месте: иконок {1}.", { 1: plan.iconCount ?? 0 })
                            : t("Не распаковано: {1}.", { 1: waiting.join(", ") }),
                  ),
            (status.log ?? []).length
                ? h("pre", { class: "code", style: { maxHeight: "110px", fontSize: "11px", marginTop: "8px" } }, status.log.slice(-8).join("\n"))
                : null,
            h(
                "button",
                {
                    class: "btn small",
                    style: { marginTop: "8px" },
                    disabled: status.running,
                    onClick: async () => {
                        try {
                            draw(await api.startFirstRun(waiting.length === 0));
                            poll();
                        } catch (error) {
                            toast(error.message, "bad");
                        }
                    },
                },
                waiting.length === 0 ? "Распаковать заново" : "Распаковать сейчас",
            ),
        );
    };

    const poll = async () => {
        try {
            const status = await api.firstRun();
            draw(status);
            clearTimeout(timer);
            if (status.running) timer = setTimeout(poll, 1500);
        } catch (error) {
            mount(box, h("div", { class: "banner warn small" }, error.message));
        }
    };
    poll();
    return box;
}

function iconExtractorBlock() {
    const box = h("div", { class: "field" }, h("label", { class: "title" }, "Иконки из клиента одной кнопкой"), h("div", { class: "muted small" }, "Загрузка…"));
    let timer = null;

    const draw = (status) => {
        const clientInput = h("input", { type: "text", value: status.client ?? "", placeholder: "Папка клиента игры (в ней есть Data)" });
        const logNode = h("pre", { class: "code", style: { maxHeight: "140px", fontSize: "11px", marginTop: "8px" } }, (status.log ?? []).slice(-12).join("\n") || "—");
        const ready = status.tools?.extractor && status.tools?.converter;
        mount(
            box,
            h("label", { class: "title" }, "Иконки из клиента одной кнопкой"),
            h(
                "div",
                { class: "hint", style: { marginBottom: "6px" } },
                ready
                    ? "Студия прочитает архивы клиента и сложит PNG всех иконок в свою папку icons/. Это занимает пару минут и делается один раз; повторный запуск только докачивает недостающее. То же самое без студии: unpack.bat icons в её папке."
                    : `Не хватает инструментов: ${!status.tools?.extractor ? "tools/mpqextractor.exe рядом со студией; " : ""}${!status.tools?.converter ? "bin/BLPConverter/blpconverter.exe в tswow" : ""}`,
            ),
            status.counts?.catalog
                ? h(
                      "div",
                      { class: "small muted", style: { marginBottom: "6px" } },
                      t("Иконок в каталоге: {1}, с картинкой: {2}, без картинки: {3}", {
                          1: status.counts.catalog,
                          2: status.counts.png,
                          3: status.counts.missing,
                      }),
                  )
                : null,
            h("div", { style: { display: "flex", gap: "8px" } },
                clientInput,
                h(
                    "button",
                    {
                        class: "btn primary",
                        disabled: !ready || status.running,
                        onClick: async () => {
                            try {
                                await fetch("/api/icons/extract", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ clientPath: clientInput.value.trim() }) })
                                    .then(async (response) => { if (!response.ok) throw new Error((await response.json()).error); });
                                poll();
                            } catch (error) {
                                toast(error.message, "bad");
                            }
                        },
                    },
                    status.running ? `Идёт… ${status.done}/${status.total}` : "Распаковать иконки",
                ),
            ),
            status.log?.length ? logNode : null,
            status.finished && !status.error ? h("div", { class: "banner good small", style: { marginTop: "8px" } }, "Готово. Перезагрузите страницу, чтобы увидеть картинки в выборе иконки.") : null,
        );
    };

    const poll = async () => {
        try {
            const status = await (await fetch("/api/icons/status")).json();
            draw(status);
            if (status.running) timer = setTimeout(poll, 1500);
        } catch (error) {
            mount(box, h("div", { class: "banner bad small" }, error.message));
        }
    };
    poll();
    // Останавливаем опрос, когда блок исчезает вместе с окном настроек.
    const observer = new MutationObserver(() => {
        if (!document.body.contains(box)) {
            clearTimeout(timer);
            observer.disconnect();
        }
    });
    setTimeout(() => observer.observe(document.body, { childList: true, subtree: true }), 0);
    return box;
}

// ── Настройки ───────────────────────────────────────────────────────────────

async function openSettings() {
    const config = state.server.config;
    const installInput = h("input", { type: "text", value: config.installPath });
    const iconsInput = h("input", { type: "text", value: config.iconsPath ?? "", placeholder: "необязательно" });
    const languageSelect = h("select", {}, ...LANGUAGES.map((entry) => h("option", { value: entry.code, selected: (config.lang === "en" ? "en" : "ru") === entry.code }, entry.label)));
    // Язык контента: на нём заполняется обязательное поле записи. Подписи языков
    // написаны на них самих, поэтому идут через plain — переводить их некуда.
    const primarySelect = h("select", {}, ...LOCALES.map((locale) => plain("option", { value: locale.code, selected: locale.code === primaryLocale() }, locale.label)));
    const visibleBoxes = LOCALES.map((locale) => {
        const box = h("input", { type: "checkbox", checked: formLocales().includes(locale.code) });
        return { code: locale.code, box, node: h("label", { style: { display: "inline-flex", alignItems: "center", gap: "5px", cursor: "pointer" } }, box, plain("span", {}, locale.label)) };
    });
    const datasetSelect = h(
        "select",
        {},
        ...(state.server.datasets ?? []).map((dataset) =>
            h("option", { value: dataset.id, selected: dataset.id === config.dataset }, `${dataset.id}${dataset.hasDbc ? "" : " (без DBC)"}`),
        ),
    );

    const saved = await modal({
        title: "Настройки студии",
        body: () =>
            h(
                "div",
                {},
                h("div", { class: "field" }, h("label", { class: "title" }, "Язык интерфейса"), languageSelect,
                    h("div", { class: "hint" }, "Переводятся интерфейс, сообщения и комментарии в сгенерированном коде; ваши тексты (названия, описания) не трогаются.")),
                h("div", { class: "field" }, h("label", { class: "title" }, "Язык игрового контента"), primarySelect,
                    h("div", { class: "hint" }, "На нём заполняется обязательное поле названия, по нему запись подписана в списке. Это не язык студии: можно работать в английском интерфейсе и писать контент по-русски.")),
                h("div", { class: "field" }, h("label", { class: "title" }, "Языки в форме записи"),
                    h("div", { style: { display: "flex", flexWrap: "wrap", gap: "10px" } }, ...visibleBoxes.map((entry) => entry.node)),
                    h("div", { class: "hint" }, "Клиент 3.3.5a понимает восемь языков. Пустые языки в код не попадают.")),
                h("div", { class: "field" }, h("label", { class: "title" }, "Папка инсталяции tswow"), installInput),
                h("div", { class: "field" }, h("label", { class: "title" }, "Датасет для справочников"), datasetSelect,
                    h("div", { class: "hint" }, "Из него берутся списки заклинаний и иконок.")),
                h("div", { class: "field" }, h("label", { class: "title" }, "Папка PNG-иконок"), iconsInput,
                    h("div", { class: "hint" }, "Если распакуете иконки клиента в PNG (имя файла — номер иконки), студия покажет их в выборе.")),
                firstRunBlock(),
                iconExtractorBlock(),
                h(
                    "div",
                    { class: "banner small" },
                    t("Справочник: аур {a}, типов эффектов {e}, перечислений {n}.", { a: state.catalog?.stats?.auras ?? "?", e: state.catalog?.stats?.effects ?? "?", n: state.catalog?.stats?.enums ?? "?" }),
                ),
            ),
        footer: (close) => [
            h("button", { class: "btn", onClick: () => close(false) }, "Отмена"),
            h("button", { class: "btn primary", onClick: () => close(true) }, "Сохранить"),
        ],
    });

    if (saved !== true) return;
    try {
        const languageChanged = languageSelect.value !== (config.lang === "en" ? "en" : "ru");
        const localesChanged =
            primarySelect.value !== primaryLocale() ||
            visibleBoxes.filter((entry) => entry.box.checked).map((entry) => entry.code).join(",") !== formLocales().join(",");
        state.server = await api.saveConfig({
            installPath: installInput.value.trim(),
            dataset: datasetSelect.value,
            iconsPath: iconsInput.value.trim(),
            lang: languageSelect.value,
            primaryLocale: primarySelect.value,
            locales: visibleBoxes.filter((entry) => entry.box.checked).map((entry) => entry.code),
        });
        // Смена языка контента меняет и форму, и все списки: перерисовать проще перезагрузкой.
        if (languageChanged || localesChanged) {
            location.reload();
            return;
        }
        setIconsAvailable(state.server.icons);
        state.catalog = await api.catalog();
        toast("Настройки сохранены", "good");
        render();
    } catch (error) {
        toast(error.message, "bad");
    }
}

// Горячие клавиши: Ctrl+S — сохранить, Ctrl+Enter — проверить компиляцию.
document.addEventListener("keydown", (event) => {
    if (!(event.ctrlKey || event.metaKey)) return;
    if (event.key === "s" || event.key === "ы") {
        event.preventDefault();
        if (state.draft) saveDraft();
    } else if (event.key === "Enter") {
        event.preventDefault();
        if (state.module) validateModule();
    }
});

// Подсказка при уходе со страницы с несохранёнными правками.
window.addEventListener("beforeunload", (event) => {
    if (!state.dirty) return;
    event.preventDefault();
    event.returnValue = "";
});

boot();
pollJobs();
