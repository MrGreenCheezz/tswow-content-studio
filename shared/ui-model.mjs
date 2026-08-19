// Модель интерфейса аддона (дизайнер «Интерфейс»): типы виджетов, якоря,
// шрифты и бэкдропы клиента 3.3.5. Общая для дизайнера в браузере и
// генератора tswow-аддона на сервере.
//
// Экран = дерево виджетов. Каждый виджет: { id, type, name?, width, height,
// anchor: { point, relativeTo: "parent" | <id брата>, relativePoint, x, y },
// … свойства типа …, children: [] }. Координаты — как в WoW: y растёт вверх.

export const ANCHOR_POINTS = ["TOPLEFT", "TOP", "TOPRIGHT", "LEFT", "CENTER", "RIGHT", "BOTTOMLEFT", "BOTTOM", "BOTTOMRIGHT"];
export const ANCHOR_RU = {
    TOPLEFT: "верх-лево", TOP: "верх", TOPRIGHT: "верх-право", LEFT: "лево", CENTER: "центр",
    RIGHT: "право", BOTTOMLEFT: "низ-лево", BOTTOM: "низ", BOTTOMRIGHT: "низ-право",
};

export const STRATA = ["BACKGROUND", "LOW", "MEDIUM", "HIGH", "DIALOG", "FULLSCREEN", "FULLSCREEN_DIALOG", "TOOLTIP"];
export const LAYERS = ["BACKGROUND", "BORDER", "ARTWORK", "OVERLAY", "HIGHLIGHT"];

/** Стандартные шрифт-объекты клиента: размер и цвет для предпросмотра. */
export const FONT_OBJECTS = [
    { name: "GameFontNormal", label: "Обычный (золотой, 12)", size: 12, color: [1, 0.82, 0], font: "FRIZQT" },
    { name: "GameFontHighlight", label: "Светлый (белый, 12)", size: 12, color: [1, 1, 1], font: "FRIZQT" },
    { name: "GameFontDisable", label: "Серый (12)", size: 12, color: [0.5, 0.5, 0.5], font: "FRIZQT" },
    { name: "GameFontGreen", label: "Зелёный (12)", size: 12, color: [0.1, 1, 0.1], font: "FRIZQT" },
    { name: "GameFontRed", label: "Красный (12)", size: 12, color: [1, 0.1, 0.1], font: "FRIZQT" },
    { name: "GameFontNormalSmall", label: "Обычный мелкий (золотой, 10)", size: 10, color: [1, 0.82, 0], font: "FRIZQT" },
    { name: "GameFontHighlightSmall", label: "Светлый мелкий (белый, 10)", size: 10, color: [1, 1, 1], font: "FRIZQT" },
    { name: "GameFontDisableSmall", label: "Серый мелкий (10)", size: 10, color: [0.5, 0.5, 0.5], font: "FRIZQT" },
    { name: "GameFontNormalLarge", label: "Крупный (золотой, 16)", size: 16, color: [1, 0.82, 0], font: "FRIZQT" },
    { name: "GameFontHighlightLarge", label: "Крупный светлый (16)", size: 16, color: [1, 1, 1], font: "FRIZQT" },
    { name: "GameFontNormalHuge", label: "Огромный (золотой, 20)", size: 20, color: [1, 0.82, 0], font: "FRIZQT" },
    { name: "NumberFontNormal", label: "Числа (белый, 14, ARIALN)", size: 14, color: [1, 1, 1], font: "ARIALN" },
    { name: "NumberFontNormalSmall", label: "Числа мелкие (12, ARIALN)", size: 12, color: [1, 1, 1], font: "ARIALN" },
    { name: "GameTooltipText", label: "Текст подсказки (белый, 12)", size: 12, color: [1, 1, 1], font: "FRIZQT" },
    { name: "GameTooltipHeaderText", label: "Заголовок подсказки (белый, 14)", size: 14, color: [1, 1, 1], font: "FRIZQT" },
    { name: "QuestFontNormalSmall", label: "Пергамент (тёмный, 12)", size: 12, color: [0.19, 0.12, 0.05], font: "FRIZQT" },
    { name: "QuestTitleFont", label: "Заголовок задания (18, MORPHEUS)", size: 18, color: [0, 0, 0], font: "MORPHEUS" },
    { name: "SystemFont_Shadow_Med1", label: "Системный (белый, 12)", size: 12, color: [1, 1, 1], font: "FRIZQT" },
];

/** Файлы шрифтов клиента (для @font-face в предпросмотре). Кириллица — в *_CYR. */
export const FONT_FILES = {
    FRIZQT: ["Fonts\\FRIZQT__.TTF", "Fonts\\FRIZQT___CYR.TTF"],
    ARIALN: ["Fonts\\ARIALN.TTF"],
    MORPHEUS: ["Fonts\\MORPHEUS.TTF", "Fonts\\MORPHEUS_CYR.TTF"],
    SKURRI: ["Fonts\\skurri.TTF", "Fonts\\SKURRI_CYR.TTF"],
};

/** Пресеты бэкдропа (фон + рамка), как их задают в SetBackdrop. */
export const BACKDROP_PRESETS = {
    none: { label: "Без фона", bgFile: "", edgeFile: "" },
    dialog: {
        label: "Диалог (тёмный фон, золотая рамка)",
        bgFile: "Interface\\DialogFrame\\UI-DialogBox-Background",
        edgeFile: "Interface\\DialogFrame\\UI-DialogBox-Border",
        tile: true, tileSize: 32, edgeSize: 32, insets: { left: 11, right: 12, top: 12, bottom: 11 },
    },
    dialogGold: {
        label: "Диалог, золотой фон",
        bgFile: "Interface\\DialogFrame\\UI-DialogBox-Gold-Background",
        edgeFile: "Interface\\DialogFrame\\UI-DialogBox-Gold-Border",
        tile: true, tileSize: 32, edgeSize: 32, insets: { left: 11, right: 12, top: 12, bottom: 11 },
    },
    tooltip: {
        label: "Подсказка (тёмный фон, тонкая рамка)",
        bgFile: "Interface\\Tooltips\\UI-Tooltip-Background",
        edgeFile: "Interface\\Tooltips\\UI-Tooltip-Border",
        tile: true, tileSize: 16, edgeSize: 16, insets: { left: 4, right: 4, top: 4, bottom: 4 },
    },
    tooltipThin: {
        label: "Подсказка, рамка 12",
        bgFile: "Interface\\Tooltips\\UI-Tooltip-Background",
        edgeFile: "Interface\\Tooltips\\UI-Tooltip-Border",
        tile: true, tileSize: 16, edgeSize: 12, insets: { left: 3, right: 3, top: 3, bottom: 3 },
    },
    parchment: {
        label: "Пергамент (свиток задания)",
        bgFile: "Interface\\AchievementFrame\\UI-Achievement-Parchment-Horizontal",
        edgeFile: "Interface\\DialogFrame\\UI-DialogBox-Border",
        tile: false, tileSize: 0, edgeSize: 32, insets: { left: 11, right: 12, top: 12, bottom: 11 },
    },
    chat: {
        label: "Чат (полупрозрачный чёрный)",
        bgFile: "Interface\\ChatFrame\\ChatFrameBackground",
        edgeFile: "Interface\\Tooltips\\UI-Tooltip-Border",
        tile: true, tileSize: 16, edgeSize: 16, insets: { left: 4, right: 4, top: 4, bottom: 4 },
    },
    solid: {
        label: "Сплошной чёрный (без рамки)",
        bgFile: "Interface\\ChatFrame\\ChatFrameBackground",
        edgeFile: "",
        tile: true, tileSize: 16, edgeSize: 0, insets: { left: 0, right: 0, top: 0, bottom: 0 },
    },
    custom: { label: "Свои файлы…", bgFile: "", edgeFile: "", tile: true, tileSize: 32, edgeSize: 32, insets: { left: 8, right: 8, top: 8, bottom: 8 } },
};

/** Шаблоны кнопок клиента. */
export const BUTTON_TEMPLATES = [
    { value: "UIPanelButtonTemplate", label: "Обычная кнопка (красная панель)" },
    { value: "UIPanelButtonTemplate2", label: "Кнопка панели 2 (растягивается)" },
    { value: "OptionsButtonTemplate", label: "Кнопка настроек" },
    { value: "GameMenuButtonTemplate", label: "Кнопка главного меню" },
    { value: "UIPanelCloseButton", label: "Крестик закрытия" },
    { value: "custom", label: "Свои текстуры (обычная/нажатая/подсветка)" },
];

/** Часто нужные текстуры — чтобы новичок не искал по 7000 файлов. */
export const POPULAR_TEXTURES = [
    { path: "Interface\\DialogFrame\\UI-DialogBox-Background", label: "Фон диалога (тёмный)" },
    { path: "Interface\\DialogFrame\\UI-DialogBox-Border", label: "Рамка диалога" },
    { path: "Interface\\DialogFrame\\UI-DialogBox-Header", label: "Шапка диалога (заголовок)" },
    { path: "Interface\\Tooltips\\UI-Tooltip-Background", label: "Фон подсказки" },
    { path: "Interface\\Tooltips\\UI-Tooltip-Border", label: "Рамка подсказки" },
    { path: "Interface\\ChatFrame\\ChatFrameBackground", label: "Чёрный фон (сплошной)" },
    { path: "Interface\\Buttons\\UI-Panel-Button-Up", label: "Кнопка: обычная" },
    { path: "Interface\\Buttons\\UI-Panel-Button-Down", label: "Кнопка: нажатая" },
    { path: "Interface\\Buttons\\UI-Panel-Button-Highlight", label: "Кнопка: подсветка" },
    { path: "Interface\\Buttons\\UI-Panel-MinimizeButton-Up", label: "Крестик закрытия" },
    { path: "Interface\\Buttons\\UI-CheckBox-Up", label: "Флажок: рамка" },
    { path: "Interface\\Buttons\\UI-CheckBox-Check", label: "Флажок: галочка" },
    { path: "Interface\\Buttons\\WHITE8X8", label: "Белый квадрат (для заливки цветом)" },
    { path: "Interface\\TargetingFrame\\UI-StatusBar", label: "Полоса состояния" },
    { path: "Interface\\PaperDollInfoFrame\\UI-Character-Skills-Bar", label: "Полоса навыка" },
    { path: "Interface\\Common\\Common-Input-Border", label: "Рамка поля ввода" },
    { path: "Interface\\AchievementFrame\\UI-Achievement-Parchment", label: "Пергамент (вертикальный)" },
    { path: "Interface\\QuestFrame\\UI-QuestLog-BookIcon", label: "Иконка книги заданий" },
    { path: "Interface\\Spellbook\\Spellbook-Icon", label: "Иконка книги заклинаний" },
    { path: "Interface\\MoneyFrame\\UI-GoldIcon", label: "Монета: золото" },
    { path: "Interface\\MoneyFrame\\UI-SilverIcon", label: "Монета: серебро" },
    { path: "Interface\\MoneyFrame\\UI-CopperIcon", label: "Монета: медь" },
    { path: "Interface\\GossipFrame\\AvailableQuestIcon", label: "Знак «!» задания" },
    { path: "Interface\\GossipFrame\\ActiveQuestIcon", label: "Знак «?» задания" },
    { path: "Interface\\CharacterFrame\\TemporaryPortrait", label: "Портрет-заглушка" },
    { path: "Interface\\Minimap\\MiniMap-TrackingBorder", label: "Круглая рамка (миникарта)" },
    { path: "Interface\\AchievementFrame\\UI-Achievement-Parchment-Horizontal", label: "Пергамент (горизонтальный)" },
    { path: "Interface\\PVPFrame\\Icons\\PVP-Banner-Emblem-1", label: "Эмблема гильдии 1" },
];

/** Действия кнопки без кода. */
export const BUTTON_ACTIONS = [
    { value: "custom", label: "Свой код (обработчик в файле логики)" },
    { value: "close", label: "Закрыть это окно" },
    { value: "toggleWidget", label: "Показать/скрыть виджет этого окна" },
    { value: "showScreen", label: "Открыть/закрыть другой экран" },
    { value: "chat", label: "Написать сообщение в чат" },
    { value: "castSpell", label: "Применить заклинание (по названию)" },
    { value: "useItem", label: "Использовать предмет (по названию)" },
    { value: "macro", label: "Выполнить текст макроса (/cast, /say…)" },
    { value: "sendPacket", label: "Отправить пакет серверу (число)" },
];

/** Источники живых данных для полос и текстов. */
export const BINDING_OPTIONS = [
    { value: "none", label: "— нет (значение из настроек) —", bar: true, text: true },
    { value: "playerHealth", label: "Здоровье игрока", bar: true, text: true },
    { value: "playerPower", label: "Ресурс игрока (мана/ярость/энергия)", bar: true, text: true },
    { value: "targetHealth", label: "Здоровье цели", bar: true, text: true },
    { value: "targetPower", label: "Ресурс цели", bar: true, text: true },
    { value: "playerXP", label: "Опыт игрока", bar: true, text: true },
    { value: "playerName", label: "Имя игрока", bar: false, text: true },
    { value: "playerLevel", label: "Уровень игрока", bar: false, text: true },
    { value: "targetName", label: "Имя цели", bar: false, text: true },
    { value: "zone", label: "Зона / подзона", bar: false, text: true },
    { value: "money", label: "Деньги (с монетами)", bar: false, text: true },
    { value: "time", label: "Время (часы:минуты)", bar: false, text: true },
];

/** Условия показа/оформления (в духе WeakAuras): когда → что сделать. */
export const CONDITION_WHEN = [
    { value: "inCombat", label: "игрок в бою" },
    { value: "outOfCombat", label: "игрок вне боя" },
    { value: "hasTarget", label: "есть цель" },
    { value: "noTarget", label: "нет цели" },
    { value: "targetHostile", label: "цель враждебна" },
    { value: "healthBelow", label: "здоровье игрока ниже, %", number: true },
    { value: "healthAbove", label: "здоровье игрока выше, %", number: true },
    { value: "powerBelow", label: "ресурс игрока ниже, %", number: true },
    { value: "targetHealthBelow", label: "здоровье цели ниже, %", number: true },
    { value: "hasBuff", label: "на игроке есть бафф (название)", text: true },
    { value: "hasDebuff", label: "на игроке есть дебафф (название)", text: true },
    { value: "inZone", label: "зона называется", text: true },
    { value: "mounted", label: "игрок верхом" },
    { value: "resting", label: "игрок отдыхает (город/таверна)" },
    { value: "dead", label: "игрок мёртв" },
    { value: "inGroup", label: "в группе" },
    { value: "inRaid", label: "в рейде" },
    { value: "inInstance", label: "в подземелье/рейде (инстанс)" },
];
export const CONDITION_THEN = [
    { value: "show", label: "показать (иначе скрыть)" },
    { value: "hide", label: "скрыть (иначе показать)" },
    { value: "color", label: "перекрасить" },
    { value: "alpha", label: "прозрачность" },
];

/** Частые события игры для окна (handlers.onEvent). */
export const COMMON_EVENTS = [
    ["PLAYER_ENTERING_WORLD", "вход в мир / загрузка"],
    ["PLAYER_LOGIN", "вход в игру"],
    ["PLAYER_TARGET_CHANGED", "смена цели"],
    ["PLAYER_REGEN_DISABLED", "вход в бой"],
    ["PLAYER_REGEN_ENABLED", "выход из боя"],
    ["PLAYER_LEVEL_UP", "новый уровень"],
    ["PLAYER_MONEY", "изменились деньги"],
    ["PLAYER_XP_UPDATE", "получен опыт"],
    ["UNIT_HEALTH", "изменилось здоровье"],
    ["UNIT_AURA", "изменились ауры"],
    ["BAG_UPDATE", "изменились сумки"],
    ["ZONE_CHANGED_NEW_AREA", "новая зона"],
    ["CHAT_MSG_SAY", "сообщение в /say"],
    ["CHAT_MSG_WHISPER", "шёпот"],
    ["QUEST_ACCEPTED", "принято задание"],
    ["QUEST_LOG_UPDATE", "обновился журнал заданий"],
    ["LOOT_OPENED", "открыта добыча"],
    ["MERCHANT_SHOW", "открыт торговец"],
    ["GOSSIP_SHOW", "открыт диалог NPC"],
    ["SPELL_UPDATE_COOLDOWN", "перезарядки"],
    ["UPDATE_MOUSEOVER_UNIT", "наведение на юнита"],
];

/** Типы виджетов дизайнера. */
export const WIDGET_TYPES = {
    Frame: {
        label: "Панель", icon: "▭", container: true,
        defaults: { width: 200, height: 120, backdrop: "tooltip", backdropColor: [0, 0, 0, 0.8], borderColor: [1, 1, 1, 1], mouse: false, movable: false },
    },
    Texture: {
        label: "Картинка", icon: "🖼", container: false,
        defaults: { width: 64, height: 64, texture: "Interface\\Icons\\INV_Misc_QuestionMark", texCoords: [0, 1, 0, 1], color: [1, 1, 1, 1], layer: "ARTWORK", solid: false },
    },
    Text: {
        label: "Текст", icon: "T", container: false,
        defaults: { width: 160, height: 16, text: { ru: "Текст", en: "" }, font: "GameFontNormal", size: 0, color: null, justifyH: "CENTER", justifyV: "MIDDLE", outline: "", shadow: true, wrap: true },
    },
    Button: {
        label: "Кнопка", icon: "🔘", container: false,
        defaults: { width: 100, height: 22, text: { ru: "Кнопка", en: "" }, template: "UIPanelButtonTemplate", tooltip: { ru: "", en: "" }, textures: { normal: "", pushed: "", highlight: "", disabled: "" }, enabled: true },
    },
    CheckButton: {
        label: "Флажок", icon: "☑", container: false,
        defaults: { width: 24, height: 24, text: { ru: "Флажок", en: "" }, checked: false, font: "GameFontNormalSmall" },
    },
    EditBox: {
        label: "Поле ввода", icon: "▤", container: false,
        defaults: { width: 150, height: 20, text: { ru: "", en: "" }, numeric: false, maxLetters: 0, multiline: false, autoFocus: false, font: "ChatFontNormal", template: "InputBoxTemplate" },
    },
    StatusBar: {
        label: "Полоса", icon: "▬", container: false,
        defaults: { width: 150, height: 16, texture: "Interface\\TargetingFrame\\UI-StatusBar", color: [0.2, 0.8, 0.2, 1], background: [0, 0, 0, 0.5], min: 0, max: 100, value: 65, showText: true, font: "GameFontHighlightSmall" },
    },
    Slider: {
        label: "Ползунок", icon: "⟷", container: false,
        defaults: { width: 150, height: 17, min: 0, max: 100, step: 1, value: 50, label: { ru: "Ползунок", en: "" }, showValue: true },
    },
    ScrollFrame: {
        label: "Прокручиваемая область", icon: "⇕", container: true,
        defaults: { width: 200, height: 150, contentHeight: 400 },
    },
    ItemButton: {
        label: "Ячейка предмета", icon: "◆", container: false,
        defaults: { width: 37, height: 37, icon: "Interface\\Icons\\INV_Misc_QuestionMark", itemId: 0, spellId: 0, count: 0, tooltip: true },
    },
    DropDown: {
        label: "Выпадающий список", icon: "▾", container: false,
        defaults: { width: 160, height: 32, options: "Первый\nВторой\nТретий", selected: 1, label: { ru: "", en: "" } },
    },
    Model: {
        label: "3D-модель", icon: "🧍", container: false,
        defaults: { width: 200, height: 220, unit: "player", creature: 0, rotation: 0 },
    },
};

/** Заготовки: набор виджетов, который вставляется одним щелчком. */
export const SNIPPETS = [
    {
        id: "list-row", label: "Строка списка (иконка · название · число)",
        build: (id) => ({ ...newWidget("Frame", id), width: 300, height: 30, backdrop: "tooltipThin", backdropColor: [0, 0, 0, 0.5], mouse: true, children: [
            { ...newWidget("Texture", `${id}-icon`), width: 22, height: 22, texture: "Interface\\Icons\\INV_Misc_QuestionMark", texCoords: [0.08, 0.92, 0.08, 0.92], anchor: { point: "LEFT", relativeTo: "parent", relativePoint: "LEFT", x: 6, y: 0 } },
            { ...newWidget("Text", `${id}-name`), width: 190, height: 14, text: { ru: "Название", en: "" }, justifyH: "LEFT", anchor: { point: "LEFT", relativeTo: `${id}-icon`, relativePoint: "RIGHT", x: 6, y: 0 } },
            { ...newWidget("Text", `${id}-count`), width: 60, height: 14, text: { ru: "×1", en: "" }, font: "GameFontHighlight", justifyH: "RIGHT", anchor: { point: "RIGHT", relativeTo: "parent", relativePoint: "RIGHT", x: -8, y: 0 } },
        ] }),
    },
    {
        id: "section", label: "Заголовок раздела с линией",
        build: (id) => ({ ...newWidget("Frame", id), width: 300, height: 24, backdrop: "none", children: [
            { ...newWidget("Text", `${id}-title`), width: 300, height: 16, text: { ru: "Раздел", en: "" }, font: "GameFontNormalLarge", justifyH: "LEFT", anchor: { point: "TOPLEFT", relativeTo: "parent", relativePoint: "TOPLEFT", x: 0, y: 0 } },
            { ...newWidget("Texture", `${id}-line`), width: 300, height: 1, solid: true, color: [1, 0.82, 0, 0.7], anchor: { point: "BOTTOMLEFT", relativeTo: "parent", relativePoint: "BOTTOMLEFT", x: 0, y: 0 } },
        ] }),
    },
    {
        id: "buttons", label: "Панель из трёх кнопок",
        build: (id) => ({ ...newWidget("Frame", id), width: 320, height: 26, backdrop: "none", children: [0, 1, 2].map((index) => ({ ...newWidget("Button", `${id}-btn-${index + 1}`), width: 100, height: 22, text: { ru: ["Принять", "Отмена", "Справка"][index], en: "" }, anchor: { point: "LEFT", relativeTo: "parent", relativePoint: "LEFT", x: index * 108, y: 0 } })) }),
    },
    {
        id: "labeled-bar", label: "Полоса здоровья игрока",
        build: (id) => ({ ...newWidget("Frame", id), width: 220, height: 34, backdrop: "none", children: [
            { ...newWidget("Text", `${id}-label`), width: 220, height: 12, text: { ru: "Здоровье", en: "" }, font: "GameFontNormalSmall", justifyH: "LEFT", anchor: { point: "TOPLEFT", relativeTo: "parent", relativePoint: "TOPLEFT", x: 0, y: 0 } },
            { ...newWidget("StatusBar", `${id}-bar`), width: 220, height: 16, bind: "playerHealth", showText: true, anchor: { point: "BOTTOMLEFT", relativeTo: "parent", relativePoint: "BOTTOMLEFT", x: 0, y: 0 } },
        ] }),
    },
    {
        id: "item-slots", label: "Ряд из 5 ячеек предметов",
        build: (id) => ({ ...newWidget("Frame", id), width: 205, height: 41, backdrop: "none", children: [0, 1, 2, 3, 4].map((index) => ({ ...newWidget("ItemButton", `${id}-slot-${index + 1}`), anchor: { point: "LEFT", relativeTo: "parent", relativePoint: "LEFT", x: index * 41, y: 0 } })) }),
    },
    {
        id: "input-row", label: "Подпись + поле ввода + кнопка",
        build: (id) => ({ ...newWidget("Frame", id), width: 320, height: 24, backdrop: "none", children: [
            { ...newWidget("Text", `${id}-label`), width: 90, height: 14, text: { ru: "Количество", en: "" }, justifyH: "LEFT", anchor: { point: "LEFT", relativeTo: "parent", relativePoint: "LEFT", x: 0, y: 0 } },
            { ...newWidget("EditBox", `${id}-input`), width: 100, height: 20, numeric: true, anchor: { point: "LEFT", relativeTo: `${id}-label`, relativePoint: "RIGHT", x: 12, y: 0 } },
            { ...newWidget("Button", `${id}-ok`), width: 80, height: 22, text: { ru: "Готово", en: "" }, anchor: { point: "LEFT", relativeTo: `${id}-input`, relativePoint: "RIGHT", x: 8, y: 0 } },
        ] }),
    },
];

export const WIDGET_ORDER = ["Frame", "Text", "Texture", "Button", "CheckButton", "EditBox", "StatusBar", "Slider", "ScrollFrame", "ItemButton", "DropDown", "Model"];

/**
 * Штатные фреймы интерфейса 3.3.5, которые студия умеет двигать/прятать/масштабировать.
 * Положение — как у клиента по умолчанию (UIParent, y вверх), размеры примерные;
 * при наличии каталога FrameXML они уточняются оттуда.
 */
export const BLIZZARD_FRAMES = [
    { name: "PlayerFrame", label: "Портрет игрока", group: "Юниты", size: [232, 100], point: "TOPLEFT", x: -19, y: -4, bars: ["PlayerFrameHealthBar", "PlayerFrameManaBar"] },
    { name: "TargetFrame", label: "Портрет цели", group: "Юниты", size: [232, 100], point: "TOPLEFT", x: 250, y: -4, bars: ["TargetFrameHealthBar", "TargetFrameManaBar"] },
    { name: "FocusFrame", label: "Фокус", group: "Юниты", size: [232, 100], point: "TOPLEFT", x: 250, y: -240, bars: ["FocusFrameHealthBar", "FocusFrameManaBar"] },
    { name: "PartyMemberFrame1", label: "Группа: 1-й", group: "Юниты", size: [128, 53], point: "TOPLEFT", x: 10, y: -160, bars: ["PartyMemberFrame1HealthBar", "PartyMemberFrame1ManaBar"] },
    { name: "PartyMemberFrame2", label: "Группа: 2-й", group: "Юниты", size: [128, 53], point: "TOPLEFT", x: 10, y: -220, bars: ["PartyMemberFrame2HealthBar", "PartyMemberFrame2ManaBar"] },
    { name: "PartyMemberFrame3", label: "Группа: 3-й", group: "Юниты", size: [128, 53], point: "TOPLEFT", x: 10, y: -280, bars: ["PartyMemberFrame3HealthBar", "PartyMemberFrame3ManaBar"] },
    { name: "PartyMemberFrame4", label: "Группа: 4-й", group: "Юниты", size: [128, 53], point: "TOPLEFT", x: 10, y: -340, bars: ["PartyMemberFrame4HealthBar", "PartyMemberFrame4ManaBar"] },
    { name: "RuneFrame", label: "Руны (рыцарь смерти)", group: "Юниты", size: [110, 20], point: "TOPLEFT", x: 60, y: -96 },
    { name: "TotemFrame", label: "Тотемы", group: "Юниты", size: [128, 40], point: "TOPLEFT", x: 60, y: -96 },
    { name: "MinimapCluster", label: "Миникарта", group: "Карта", size: [192, 192], point: "TOPRIGHT", x: 0, y: 0 },
    { name: "BuffFrame", label: "Баффы", group: "Ауры", size: [240, 80], point: "TOPRIGHT", x: -205, y: -13 },
    { name: "TemporaryEnchantFrame", label: "Временные чары оружия", group: "Ауры", size: [80, 40], point: "TOPRIGHT", x: -180, y: -13 },
    { name: "MainMenuBar", label: "Главная панель действий", group: "Панели", size: [1024, 53], point: "BOTTOM", x: 0, y: 0 },
    { name: "MultiBarBottomLeft", label: "Панель: низ-лево", group: "Панели", size: [498, 38], point: "BOTTOMLEFT", x: 8, y: 60 },
    { name: "MultiBarBottomRight", label: "Панель: низ-право", group: "Панели", size: [498, 38], point: "BOTTOMLEFT", x: 518, y: 60 },
    { name: "MultiBarRight", label: "Панель: справа (вертикальная)", group: "Панели", size: [38, 498], point: "TOPRIGHT", x: -6, y: -110 },
    { name: "MultiBarLeft", label: "Панель: справа-2 (вертикальная)", group: "Панели", size: [38, 498], point: "TOPRIGHT", x: -46, y: -110 },
    { name: "PetActionBarFrame", label: "Панель питомца", group: "Панели", size: [509, 43], point: "BOTTOM", x: -60, y: 96 },
    { name: "ShapeshiftBarFrame", label: "Панель стоек/форм", group: "Панели", size: [300, 40], point: "BOTTOMLEFT", x: 30, y: 96 },
    { name: "ChatFrame1", label: "Чат", group: "Чат", size: [430, 120], point: "BOTTOMLEFT", x: 32, y: 96 },
    { name: "CastingBarFrame", label: "Полоса применения", group: "Индикаторы", size: [195, 13], point: "BOTTOM", x: 0, y: 120, bars: ["CastingBarFrame"] },
    { name: "MirrorTimer1", label: "Таймер (дыхание/усталость)", group: "Индикаторы", size: [206, 26], point: "TOP", x: 0, y: -96 },
    { name: "UIErrorsFrame", label: "Сообщения об ошибках (красные)", group: "Индикаторы", size: [512, 60], point: "TOP", x: 0, y: -122 },
    { name: "RaidWarningFrame", label: "Рейдовые предупреждения", group: "Индикаторы", size: [512, 70], point: "TOP", x: 0, y: -160 },
    { name: "ZoneTextFrame", label: "Название зоны при входе", group: "Индикаторы", size: [512, 80], point: "TOP", x: 0, y: -80 },
    { name: "DurabilityFrame", label: "Прочность (человечек)", group: "Индикаторы", size: [60, 75], point: "TOPRIGHT", x: -100, y: -230 },
    { name: "WatchFrame", label: "Отслеживание заданий", group: "Задания", size: [204, 400], point: "TOPRIGHT", x: -30, y: -300 },
    // Окна, которых на экране обычно нет: рисуются на схеме только когда выбраны,
    // иначе перекрыли бы половину HUD. Правки и свои элементы у них обычные.
    { name: "GameMenuFrame", label: "Меню по Esc", group: "Окна по требованию", onDemand: true, size: [195, 240], point: "CENTER", x: 0, y: 0 },
    { name: "CharacterFrame", label: "Окно персонажа", group: "Окна по требованию", onDemand: true, size: [384, 512], point: "TOPLEFT", x: 30, y: -104 },
    { name: "SpellBookFrame", label: "Книга заклинаний", group: "Окна по требованию", onDemand: true, size: [384, 512], point: "TOPLEFT", x: 30, y: -104 },
];

/** Экран и мир: сдвинуть или спрятать их — значит убить весь интерфейс, поэтому в выбор они не попадают. */
export const BLIZZARD_FRAME_BLOCK = new Set(["UIParent", "WorldFrame"]);

/**
 * Запись добавленного окна клиента — к тому же виду, что у зашитых BLIZZARD_FRAMES.
 *
 * Зашитый список покрывает три десятка привычных окон, а в клиенте их 271: торговец,
 * банк, почта, журнал заданий и прочее человек добавляет сам. Хранится такая запись
 * в самом черновике (params.frames), чтобы выбор пережил перезапуск студии, а вид для
 * редактора собирается здесь — вместе со ссылкой на исходную запись (raw), потому что
 * поля формы пишутся именно в неё: нормализованная копия пересобирается на каждой
 * перерисовке и правки в ней бы терялись.
 *
 * @param {object} raw запись из params.frames
 * @returns {object|null} запись в формате BLIZZARD_FRAMES или null, если имя пустое
 */
export function normalizeBlizzardFrame(raw) {
    const name = String(raw?.name ?? "").trim();
    if (!name || BLIZZARD_FRAME_BLOCK.has(name)) return null;
    const size = Array.isArray(raw.size) && raw.size.length === 2 ? raw.size.map((value) => Number(value) || 0) : [200, 100];
    return {
        name,
        label: String(raw.label || name),
        group: "Добавленные окна",
        size,
        point: raw.point || "TOPLEFT",
        x: Number(raw.x) || 0,
        y: Number(raw.y) || 0,
        bars: Array.isArray(raw.bars) ? raw.bars : [],
        // Добавленные окна показываем на схеме только выбранными: почти все они
        // открываются по действию игрока и в обычной игре экран не занимают.
        onDemand: raw.onDemand !== false,
        addon: String(raw.addon || ""),
        unknownSize: Boolean(raw.unknownSize),
        custom: true,
        raw,
    };
}

/** Зашитые окна плюс добавленные человеком — единый список для редактора. */
export function blizzardFramesOf(params) {
    const added = Array.isArray(params?.frames) ? params.frames : [];
    const known = new Set(BLIZZARD_FRAMES.map((frame) => frame.name.toLowerCase()));
    const extra = [];
    for (const raw of added) {
        const frame = normalizeBlizzardFrame(raw);
        if (!frame || known.has(frame.name.toLowerCase())) continue;
        known.add(frame.name.toLowerCase());
        extra.push(frame);
    }
    return [...BLIZZARD_FRAMES, ...extra];
}

/**
 * Свои элементы поверх штатного окна (tweak.additions): то, чего в клиенте нет —
 * своя кнопка в микроменю, свой кусок задника, своя надпись. Студия создаёт их
 * кодом внутри чужого фрейма, поэтому у элемента есть родитель (часть окна или
 * само окно), якорь к любой части окна, размер и действие.
 *
 * { id, type, label, name, parent, anchor: {point, relativeTo, relativePoint, x, y},
 *   width, height, template, textures: {normal, pushed, highlight}, texture, texCoords,
 *   color, layer, text: {ru,en}, font, tooltip: {ru,en}, strata, action: {type, …} }
 */
export const BLIZZARD_ADDITION_TYPES = {
    Button: { label: "Кнопка", icon: "🔘", width: 28, height: 58 },
    Texture: { label: "Картинка (в том числе задник)", icon: "🖼", width: 128, height: 43 },
    FontString: { label: "Надпись", icon: "🔤", width: 120, height: 14 },
};

/** Что делает щелчок по своей кнопке на штатном окне. */
export const BLIZZARD_ADDITION_ACTIONS = [
    { value: "none", label: "Ничего (обработчик повешу сам)" },
    { value: "builtin", label: "Штатное действие клиента (открыть окно игры)" },
    { value: "openScreen", label: "Открыть/закрыть моё окно (экран этого модуля)" },
    { value: "toggleFrame", label: "Показать/скрыть фрейм по имени" },
    { value: "macro", label: "Выполнить текст макроса (/cast, /say, своя команда)" },
    { value: "packet", label: "Отправить пакет серверу (число)" },
];

/**
 * Штатные действия клиента 3.3.5. call — имя функции в _G и её аргумент: вызываем
 * через _G, потому что в типах WoW описаны не все глобальные функции клиента, а
 * несуществующее имя иначе уронило бы компиляцию аддона.
 */
export const BLIZZARD_BUILTIN_ACTIONS = [
    { value: "character", label: "Окно персонажа", call: ["ToggleCharacter", "PaperDollFrame"] },
    { value: "spellbook", label: "Книга заклинаний", call: ["ToggleSpellBook", "spell"] },
    { value: "talents", label: "Таланты", call: ["ToggleTalentFrame"] },
    { value: "achievements", label: "Достижения", call: ["ToggleAchievementFrame"] },
    { value: "questlog", label: "Журнал заданий", call: ["ToggleFrame", "@QuestLogFrame"] },
    { value: "socials", label: "Друзья / гильдия", call: ["ToggleFriendsFrame"] },
    { value: "pvp", label: "PvP", call: ["TogglePVPFrame"] },
    { value: "lfd", label: "Поиск подземелий", call: ["ToggleLFDParentFrame"] },
    { value: "worldmap", label: "Карта мира", call: ["ToggleFrame", "@WorldMapFrame"] },
    { value: "calendar", label: "Календарь", call: ["ToggleCalendar"] },
    { value: "bags", label: "Рюкзак", call: ["ToggleBackpack"] },
    { value: "gamemenu", label: "Главное меню (Esc)", call: ["ToggleGameMenu"] },
    { value: "help", label: "Помощь", call: ["ToggleHelpFrame"] },
];

/** Текстуры микрокнопки: как их ставит LoadMicroButtonTextures в клиенте. */
export const MICRO_BUTTON_TEXTURES = ["MainMenu", "Achievement", "Talents", "Socials", "Quest", "LFG", "Help", "Spellbook"];
export const MICRO_BUTTON_HIGHLIGHT = "Interface\\Buttons\\UI-MicroButton-Hilight";
const microTexture = (name, state) => `Interface\\Buttons\\UI-MicroButton-${name}-${state}`;

/**
 * Рецепты своих элементов: заготовка со всеми полями под частую задачу. Якоря и
 * размеры взяты из FrameXML клиента (микрокнопки — 28×58, цепочка BOTTOMLEFT к
 * BOTTOMRIGHT предыдущей со сдвигом −3; кусок задника — 256×43 от UI-MainMenuBar-Dwarf).
 */
export const BLIZZARD_ADDITION_PRESETS = [
    {
        value: "microButton",
        label: "Кнопка в микроменю",
        frames: ["MainMenuBar"],
        hint: "Встаёт справа от кнопки помощи, как штатные микрокнопки: тот же шаблон, размер и текстуры.",
        make: () => ({
            type: "Button",
            label: "Своя микрокнопка",
            parent: "MainMenuBarArtFrame",
            template: "MainMenuBarMicroButton",
            anchor: { point: "BOTTOMLEFT", relativeTo: "HelpMicroButton", relativePoint: "BOTTOMRIGHT", x: -3, y: 0 },
            width: 28, height: 58,
            textures: { normal: microTexture("MainMenu", "Up"), pushed: microTexture("MainMenu", "Down"), highlight: MICRO_BUTTON_HIGHLIGHT },
            tooltip: { ru: "Моя кнопка", en: "" },
            action: { type: "none" },
        }),
    },
    {
        value: "barPiece",
        label: "Кусок задника панели",
        frames: ["MainMenuBar"],
        hint: "Ещё один сегмент арта главной панели — им продлевают задник вправо под новые кнопки.",
        make: () => ({
            type: "Texture",
            label: "Задник: продолжение",
            parent: "MainMenuBarArtFrame",
            layer: "BORDER",
            anchor: { point: "BOTTOMLEFT", relativeTo: "MainMenuBarTexture3", relativePoint: "BOTTOMRIGHT", x: 0, y: 0 },
            width: 128, height: 43,
            texture: "Interface\\MainMenuBar\\UI-MainMenuBar-Dwarf",
            texCoords: [0, 0.5, 0.08203125, 0.25],
        }),
    },
    {
        value: "iconButton",
        label: "Круглая кнопка с иконкой",
        frames: [],
        hint: "Кнопка 32×32 с иконкой заклинания и рамкой — годится для любого окна.",
        make: () => ({
            type: "Button",
            label: "Кнопка с иконкой",
            anchor: { point: "TOPLEFT", relativeTo: "", relativePoint: "TOPRIGHT", x: 4, y: 0 },
            width: 32, height: 32,
            textures: { normal: "Interface\\Icons\\INV_Misc_QuestionMark", pushed: "Interface\\Buttons\\UI-Quickslot-Depress", highlight: "Interface\\Buttons\\ButtonHilight-Square" },
            tooltip: { ru: "Моя кнопка", en: "" },
            action: { type: "none" },
        }),
    },
    {
        value: "label",
        label: "Надпись",
        frames: [],
        hint: "Текст штатным шрифтом клиента поверх окна.",
        make: () => ({
            type: "FontString",
            label: "Надпись",
            anchor: { point: "TOP", relativeTo: "", relativePoint: "TOP", x: 0, y: -4 },
            width: 120, height: 14,
            font: "GameFontNormal",
            text: { ru: "Мой текст", en: "" },
        }),
    },
];

/** Свободный id своего элемента внутри одной правки окна. */
export function newAdditionId(additions) {
    const taken = new Set((Array.isArray(additions) ? additions : []).map((item) => item?.id));
    for (let index = 1; index < 1000; index++) {
        const id = `own${index}`;
        if (!taken.has(id)) return id;
    }
    return `own${taken.size + 1}`;
}

/** Свой элемент по рецепту (или пустой заготовкой нужного типа). */
export function newAddition(additions, presetValue = "") {
    const preset = BLIZZARD_ADDITION_PRESETS.find((item) => item.value === presetValue);
    const type = preset ? preset.make().type : BLIZZARD_ADDITION_TYPES[presetValue] ? presetValue : "Button";
    const base = {
        id: newAdditionId(additions),
        type,
        label: BLIZZARD_ADDITION_TYPES[type]?.label ?? "Свой элемент",
        name: "",
        parent: "",
        anchor: { point: "CENTER", relativeTo: "", relativePoint: "CENTER", x: 0, y: 0 },
        width: BLIZZARD_ADDITION_TYPES[type]?.width ?? 32,
        height: BLIZZARD_ADDITION_TYPES[type]?.height ?? 32,
    };
    if (type === "Button") Object.assign(base, { template: "", textures: { normal: "", pushed: "", highlight: "" }, text: { ru: "", en: "" }, tooltip: { ru: "", en: "" }, action: { type: "none" } });
    if (type === "Texture") Object.assign(base, { texture: "", layer: "ARTWORK" });
    if (type === "FontString") Object.assign(base, { font: "GameFontNormal", text: { ru: "Мой текст", en: "" } });
    return preset ? { ...base, ...preset.make(), id: base.id } : base;
}

/** Человеческие подписи частей штатных окон: в FrameXML они называются по-английски. */
const ELEMENT_LABELS = {
    MainMenuBarArtFrame: "Арт главной панели (всё её оформление)",
    MainMenuBarLeftEndCap: "Наконечник панели слева (грифон)",
    MainMenuBarRightEndCap: "Наконечник панели справа (грифон)",
    MainMenuBarBackpackButton: "Сумки: рюкзак",
    MainMenuBarPageNumber: "Номер страницы панели",
    MainMenuExpBar: "Полоса опыта",
    ReputationWatchBar: "Полоса репутации",
    ActionBarUpButton: "Панель: страница вверх",
    ActionBarDownButton: "Панель: страница вниз",
    CharacterMicroButton: "Микроменю: персонаж",
    SpellbookMicroButton: "Микроменю: книга заклинаний",
    TalentMicroButton: "Микроменю: таланты",
    AchievementMicroButton: "Микроменю: достижения",
    QuestLogMicroButton: "Микроменю: журнал заданий",
    SocialsMicroButton: "Микроменю: друзья",
    PVPMicroButton: "Микроменю: PvP",
    LFDMicroButton: "Микроменю: поиск подземелий",
    MainMenuMicroButton: "Микроменю: главное меню",
    HelpMicroButton: "Микроменю: помощь (последняя в ряду)",
    MicroButtonPortrait: "Микроменю: портрет на кнопке персонажа",
    GameTimeFrame: "Календарь у миникарты",
    MiniMapTracking: "Миникарта: слежение",
    MinimapZoneText: "Миникарта: название зоны",
};
const ELEMENT_LABEL_PATTERNS = [
    [/^MainMenuBarTexture(\d)$/, (match) => `Задник панели, часть ${Number(match[1]) + 1} из 4`],
    [/^MainMenuMaxLevelBar(\d)$/, (match) => `Задник панели на макс. уровне, часть ${Number(match[1]) + 1}`],
    [/^CharacterBag(\d)Slot$/, (match) => `Сумки: ячейка ${Number(match[1]) + 1}`],
    [/^ActionButton(\d+)$/, (match) => `Панель действий: ячейка ${match[1]}`],
    [/^MultiBar(\w+?)Button(\d+)$/, (match) => `Доп. панель: ячейка ${match[2]}`],
    [/^(\w+)HealthBar$/, () => "Полоса здоровья"],
    [/^(\w+)ManaBar$/, () => "Полоса маны/энергии"],
];

/** Подпись части окна для списков студии: «Микроменю: помощь» вместо HelpMicroButton. */
export function blizzardElementLabel(name) {
    if (!name) return "";
    if (ELEMENT_LABELS[name]) return ELEMENT_LABELS[name];
    for (const [pattern, make] of ELEMENT_LABEL_PATTERNS) {
        const match = pattern.exec(name);
        if (match) return make(match);
    }
    return "";
}

/** Корневой экран по умолчанию. */
export function defaultScreen(id = "my-window") {
    return {
        id: "root",
        type: "Frame",
        name: pascalCase(id),
        width: 384,
        height: 288,
        anchor: { point: "CENTER", relativeTo: "parent", relativePoint: "CENTER", x: 0, y: 0 },
        backdrop: "dialog",
        backdropColor: [1, 1, 1, 1],
        borderColor: [1, 1, 1, 1],
        strata: "DIALOG",
        movable: true,
        mouse: true,
        hidden: true,
        closeButton: true,
        escClose: true,
        title: { ru: "Моё окно", en: "" },
        titleTexture: true,
        children: [],
    };
}

/**
 * Имя для кода аддона: «моё окно» → MoeOkno. Результат идёт в TypeScript как
 * идентификатор, поэтому он не может начинаться с цифры («2 окна» → Ui2Okna):
 * иначе сгенерированный аддон просто не компилируется.
 */
export function pascalCase(text) {
    const name =
        String(text || "Screen")
            .split(/[^A-Za-z0-9А-Яа-яЁё]+/)
            .filter(Boolean)
            .map((part) => translit(part).replace(/^./, (char) => char.toUpperCase()))
            .join("")
            .replace(/[^A-Za-z0-9]/g, "") || "Screen";
    return /^[0-9]/.test(name) ? `Ui${name}` : name;
}

const CYR = { а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "h", ц: "c", ч: "ch", ш: "sh", щ: "sch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya" };
function translit(text) {
    return [...text].map((char) => {
        const lower = char.toLowerCase();
        if (CYR[lower] === undefined) return char;
        const out = CYR[lower];
        return char === lower ? out : out.replace(/^./, (c) => c.toUpperCase());
    }).join("");
}

/** Новый виджет заданного типа. */
export function newWidget(type, id) {
    const spec = WIDGET_TYPES[type];
    if (!spec) throw new Error(`Неизвестный тип виджета: ${type}`);
    return {
        id,
        type,
        name: "",
        ...structuredClone(spec.defaults),
        anchor: { point: "TOPLEFT", relativeTo: "parent", relativePoint: "TOPLEFT", x: 16, y: -16 },
        children: spec.container ? [] : undefined,
    };
}

/** Обход дерева: callback(widget, parent, depth). */
export function walkWidgets(widget, callback, parent = null, depth = 0) {
    callback(widget, parent, depth);
    for (const child of widget.children ?? []) walkWidgets(child, callback, widget, depth + 1);
}

/** Все виджеты плоским списком. */
export function flattenWidgets(root) {
    const list = [];
    walkWidgets(root, (widget, parent, depth) => list.push({ widget, parent, depth }));
    return list;
}

/**
 * Даёт всей ветке свежие id и переносит на них внутренние якоря.
 *
 * Нужно при копировании и вставке: без переноса копия цепляется за оригинал —
 * вставленная «строка списка» подпирается иконкой той строки, с которой её скопировали,
 * и восемь нажатий Ctrl+D дают восемь строк со съехавшими подписями. Занятые id
 * передаются снаружи, потому что копии в дереве ещё нет, а два её узла с одинаковой
 * основой иначе получили бы один и тот же id.
 *
 * @param {object} branch корень копируемой ветки (меняется на месте)
 * @param {Set<string>} taken id, уже занятые на экране
 */
export function renameBranchIds(branch, taken = new Set()) {
    const moved = new Map();
    for (const entry of flattenWidgets(branch)) {
        const base = entry.widget.id.replace(/(-\d+)+$/, "");
        let counter = 1;
        while (taken.has(`${base}-${counter}`)) counter++;
        const fresh = `${base}-${counter}`;
        taken.add(fresh);
        moved.set(entry.widget.id, fresh);
        entry.widget.id = fresh;
    }
    // Второй проход: якоря хранят прежние id, а опоры за пределами ветки не трогаем.
    for (const entry of flattenWidgets(branch)) {
        const target = moved.get(entry.widget.anchor?.relativeTo);
        if (target) entry.widget.anchor.relativeTo = target;
    }
    return moved;
}

/** Найти виджет и его родителя по id. */
export function findWidget(root, id) {
    let found = null;
    walkWidgets(root, (widget, parent) => {
        if (widget.id === id) found = { widget, parent };
    });
    return found;
}

/**
 * Прямоугольник виджета в «экранных» координатах предпросмотра (x вправо, y вниз,
 * начало — левый верх экрана 1024×768). Родитель уже вычислен.
 */
export function anchorRect(widget, parentRect, siblingRects) {
    const anchor = widget.anchor ?? { point: "CENTER", relativeTo: "parent", relativePoint: "CENTER", x: 0, y: 0 };
    const relative = anchor.relativeTo && anchor.relativeTo !== "parent" ? siblingRects?.[anchor.relativeTo] ?? parentRect : parentRect;
    const target = pointOf(relative, anchor.relativePoint || anchor.point);
    const width = Number(widget.width) || 0;
    const height = Number(widget.height) || 0;
    // Смещение по WoW: +y вверх → на экране вниз со знаком минус
    const px = target.x + (Number(anchor.x) || 0);
    const py = target.y - (Number(anchor.y) || 0);
    const own = pointOffset(anchor.point, width, height);
    return { x: px - own.x, y: py - own.y, width, height };
}

function pointOf(rect, point) {
    const offset = pointOffset(point, rect.width, rect.height);
    return { x: rect.x + offset.x, y: rect.y + offset.y };
}

/** Смещение точки якоря от левого верхнего угла прямоугольника. */
export function pointOffset(point, width, height) {
    const horizontal = /LEFT/.test(point) ? 0 : /RIGHT/.test(point) ? width : width / 2;
    const vertical = /TOP/.test(point) ? 0 : /BOTTOM/.test(point) ? height : height / 2;
    return { x: horizontal, y: vertical };
}

/** Экран клиента для предпросмотра (UI-единицы при масштабе 1). */
export const SCREEN = { width: 1024, height: 768 };
