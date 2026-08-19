// Подсказки предпросмотра штатного интерфейса: то, что в игре задаёт Lua, а не XML.
//
// Дерево фрейма из FrameXML описывает геометрию и файлы текстур, но портреты,
// иконки на кнопках, цвета полос, тексты имён/уровней и видимость многих частей
// клиент выставляет кодом. Здесь — правдоподобные «демо-данные», чтобы схема
// выглядела как настоящий экран персонажа 80 уровня в городе.

/** Иконки для кнопок панелей (Interface\Icons\…, берутся из распакованных иконок). */
const ACTION_ICONS = [
    "Spell_Holy_HolyBolt", "Ability_Warrior_Charge", "Spell_Fire_FlameBolt", "Spell_Nature_HealingTouch",
    "Ability_Rogue_Sprint", "Spell_Shadow_ShadowBolt", "INV_Potion_54", "Ability_Marksmanship",
    "Spell_Frost_FrostBolt02", "Spell_Holy_PowerWordShield", "INV_Misc_Food_15", "Ability_Hunter_Pet_Bear",
];
const BOTTOM_LEFT_ICONS = ["Spell_Nature_Lightning", "Ability_Warrior_Cleave", "Spell_Holy_Renew", "INV_Drink_05", "Ability_Stealth", "Spell_Fire_Fireball02", "Spell_Frost_IceStorm", "Ability_Warrior_Sunder", "Spell_Holy_FlashHeal", "INV_Misc_Bandage_12", "Spell_Arcane_Blink", "Ability_Mount_RidingHorse"];
const BOTTOM_RIGHT_ICONS = ["Spell_Nature_ThunderClap", "Ability_Warrior_Revenge", "Spell_Holy_GreaterHeal", "INV_Misc_Herb_Felweed", "Ability_BackStab", "Spell_Fire_SoulBurn", "Spell_Frost_FrostNova", "Ability_Warrior_Rampage", "Spell_Holy_Heal", "INV_Misc_Bag_10", "Spell_Nature_Polymorph", "Ability_Mount_Drake_Bronze"];
const SIDE_ICONS = ["INV_Hammer_20", "INV_Sword_27", "INV_Axe_09", "INV_Staff_13", "INV_Wand_07", "INV_ThrowingKnife_04", "INV_Misc_Gem_01", "INV_Potion_51", "INV_Scroll_03", "INV_Misc_Rune_01", "INV_Fishingpole_02", "INV_Misc_Book_09"];
const PET_ICONS = ["Ability_Hunter_Pet_Bear", "Ability_Druid_Maul", "Ability_Hunter_BeastCall", "Ability_Racial_BloodRage", "Ability_Druid_Dash", "Ability_Hunter_AspectOfTheHawk", "Ability_Hunter_Pet_Wolf", "Ability_Hunter_Pet_Cat", "Ability_Hunter_MendPet", "Ability_Hunter_Pet_Boar"];
const STANCE_ICONS = ["Ability_Warrior_OffensiveStance", "Ability_Warrior_DefensiveStance", "Ability_Racial_Avatar"];
const BUFF_ICONS = ["Spell_Holy_WordFortitude", "Spell_Nature_Regeneration", "Spell_Magic_MageArmor", "INV_Misc_Food_15", "Spell_Holy_PrayerofSpirit", "Ability_Warrior_BattleShout", "Spell_Holy_GreaterBlessingofKings", "Spell_Nature_StrengthOfEarthTotem02", "INV_Potion_54", "Spell_Holy_Renew"];
const BUFF_DURATIONS = ["28 м", "1 ч", "12 м", "45 м", "9 м", "2 ч", "8 м", "3 м", "56 с", "14 м"];
const TOTEM_ICONS = ["Spell_Nature_StrengthOfEarthTotem02", "Spell_Fire_SearingTotem", "Spell_Nature_ManaRegenTotem", "Spell_Nature_Windfury"];
const HOTKEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0", "-", "="];

/** Кнопки микроменю: текстуры ставит LoadMicroButtonTextures в Lua. */
const MICRO_BUTTONS = {
    CharacterMicroButton: "Interface\\Buttons\\UI-MicroButtonCharacter-Up",
    SpellbookMicroButton: "Interface\\Buttons\\UI-MicroButton-Spellbook-Up",
    TalentMicroButton: "Interface\\Buttons\\UI-MicroButton-Talents-Up",
    AchievementMicroButton: "Interface\\Buttons\\UI-MicroButton-Achievement-Up",
    QuestLogMicroButton: "Interface\\Buttons\\UI-MicroButton-Quest-Up",
    SocialsMicroButton: "Interface\\Buttons\\UI-MicroButton-Socials-Up",
    LFDMicroButton: "Interface\\Buttons\\UI-MicroButton-LFG-Up",
    MainMenuMicroButton: "Interface\\Buttons\\UI-MicroButton-MainMenu-Up",
    HelpMicroButton: "Interface\\Buttons\\UI-MicroButton-Help-Up",
};

/** Тексты по точному имени элемента. */
const TEXTS = {
    PlayerName: "Игрок",
    PlayerLevelText: "80",
    TargetFrameTextureFrameName: "Цель",
    TargetFrameTextureFrameLevelText: "80",
    FocusFrameTextureFrameName: "Фокус",
    FocusFrameTextureFrameLevelText: "80",
    PartyMemberFrame1Name: "Соратник",
    PartyMemberFrame2Name: "Целитель",
    PartyMemberFrame3Name: "Танк",
    PartyMemberFrame4Name: "Разбойник",
    MinimapZoneText: "Штормград",
    MainMenuBarPageNumber: "1",
    CastingBarFrameText: "Огненный шар",
    MirrorTimer1Text: "Дыхание",
    ZoneTextString: "Штормград",
    SubZoneTextString: "Торговый квартал",
    PVPInfoTextString: "",
    PVPArenaTextString: "",
    ChatFrame1TabText: "Общий",
    ChatFrame2TabText: "Журнал боя",
    WatchFrameTitle: "Задания",
    MainMenuExpBarText: "",
    GameTimeFrameText: String(new Date().getDate()),
    RaidWarningFrameSlot1: "Внимание! Босс готовит мощный удар!",
    RaidWarningFrameSlot2: "",
    UIErrorsFrame: "Недостаточно маны",
};

/** Тексты по шаблону имени: [regex, (match) => text]. */
const TEXT_PATTERNS = [
    [/^ActionButton(\d+)HotKey$/, (m) => HOTKEYS[Number(m[1]) - 1] ?? ""],
    [/^BonusActionButton(\d+)HotKey$/, (m) => HOTKEYS[Number(m[1]) - 1] ?? ""],
    [/^(MultiBar\w+Button|PetActionButton|ShapeshiftButton)\d+HotKey$/, () => ""],
    [/^\w+Button\d+Name$/, () => ""],
    [/^\w+Button\d+Count$/, () => ""],
    [/^BuffButton(\d+)Duration$/, (m) => BUFF_DURATIONS[(Number(m[1]) - 1) % BUFF_DURATIONS.length]],
    [/^TempEnchant(\d+)Duration$/, () => "1 ч"],
    [/^TotemFrameTotem(\d+)Duration$/, (m) => `${5 - Number(m[1])} м`],
    [/HitIndicator$/, () => ""],
    [/^\w+HealthBarText$/, () => ""],
    [/^\w+ManaBarText$/, () => ""],
    [/^GameTime\w*Text$/, () => String(new Date().getDate())],
    [/^ChatFrame\d+TabText$/, () => "Чат"],
];

/** Текстуры по точному имени (то, что в XML без файла или переопределяется Lua). */
const TEXTURES = {
    PlayerPortrait: "Interface\\CharacterFrame\\TemporaryPortrait-Male-Human",
    TargetFramePortrait: "Interface\\CharacterFrame\\TemporaryPortrait-Monster",
    FocusFramePortrait: "Interface\\CharacterFrame\\TemporaryPortrait-Female-NightElf",
    PartyMemberFrame1Portrait: "Interface\\CharacterFrame\\TemporaryPortrait-Male-Dwarf",
    PartyMemberFrame2Portrait: "Interface\\CharacterFrame\\TemporaryPortrait-Female-Draenei",
    PartyMemberFrame3Portrait: "Interface\\CharacterFrame\\TemporaryPortrait-Male-NightElf",
    PartyMemberFrame4Portrait: "Interface\\CharacterFrame\\TemporaryPortrait-Female-Gnome",
    MicroButtonPortrait: "Interface\\CharacterFrame\\TemporaryPortrait-Male-Human",
    MainMenuBarBackpackButtonIconTexture: "Interface\\Buttons\\Button-Backpack-Up",
    CharacterBag0SlotIconTexture: "Interface\\Icons\\INV_Misc_Bag_08",
    CharacterBag1SlotIconTexture: "Interface\\Icons\\INV_Misc_Bag_10_Blue",
    CharacterBag2SlotIconTexture: "Interface\\Icons\\INV_Misc_Bag_09_Green",
    CharacterBag3SlotIconTexture: "Interface\\Icons\\INV_Misc_Bag_11",
    TempEnchant1Icon: "Interface\\Icons\\INV_Sword_04",
    TempEnchant2Icon: "Interface\\Icons\\INV_Shield_06",
    TargetFrameNameBackground: "Interface\\TargetingFrame\\UI-StatusBar",
    FocusFrameNameBackground: "Interface\\TargetingFrame\\UI-StatusBar",
    CastingBarFrameIcon: "Interface\\Icons\\Spell_Fire_FlameBolt",
    MiniMapMailIcon: "Interface\\Icons\\INV_Letter_15",
};

/** Текстуры по шаблону имени. */
const TEXTURE_PATTERNS = [
    [/^ActionButton(\d+)Icon$/, (m) => `Interface\\Icons\\${ACTION_ICONS[(Number(m[1]) - 1) % ACTION_ICONS.length]}`],
    [/^BonusActionButton(\d+)Icon$/, (m) => `Interface\\Icons\\${ACTION_ICONS[(Number(m[1]) - 1) % ACTION_ICONS.length]}`],
    [/^MultiBarBottomLeftButton(\d+)Icon$/, (m) => `Interface\\Icons\\${BOTTOM_LEFT_ICONS[(Number(m[1]) - 1) % 12]}`],
    [/^MultiBarBottomRightButton(\d+)Icon$/, (m) => `Interface\\Icons\\${BOTTOM_RIGHT_ICONS[(Number(m[1]) - 1) % 12]}`],
    [/^MultiBar(Right|Left)Button(\d+)Icon$/, (m) => `Interface\\Icons\\${SIDE_ICONS[(Number(m[2]) - 1) % 12]}`],
    [/^PetActionButton(\d+)Icon$/, (m) => `Interface\\Icons\\${PET_ICONS[(Number(m[1]) - 1) % PET_ICONS.length]}`],
    [/^ShapeshiftButton(\d+)Icon$/, (m) => `Interface\\Icons\\${STANCE_ICONS[(Number(m[1]) - 1) % STANCE_ICONS.length]}`],
    [/^BuffButton(\d+)Icon$/, (m) => `Interface\\Icons\\${BUFF_ICONS[(Number(m[1]) - 1) % BUFF_ICONS.length]}`],
    [/^TotemFrameTotem(\d+)Icon(Texture)?$/, (m) => `Interface\\Icons\\${TOTEM_ICONS[(Number(m[1]) - 1) % TOTEM_ICONS.length]}`],
    [/^RuneButtonIndividual([12])Rune$/, () => "Interface\\PlayerFrame\\UI-PlayerFrame-Deathknight-Blood"],
    [/^RuneButtonIndividual([34])Rune$/, () => "Interface\\PlayerFrame\\UI-PlayerFrame-Deathknight-Unholy"],
    [/^RuneButtonIndividual([56])Rune$/, () => "Interface\\PlayerFrame\\UI-PlayerFrame-Deathknight-Frost"],
    [/Portrait$/, () => "Interface\\CharacterFrame\\TempPortrait"],
];

/** Прозрачность текстур, которую ставит Lua (фон и рамка чата по умолчанию полупрозрачны). */
const ALPHA_PATTERNS = [
    [/^ChatFrame\d+Background$/, 0.3],
    [/^ChatFrame\d+(TopLeft|TopRight|BottomLeft|BottomRight|Left|Right|Top|Bottom)Texture$/, 0.3],
    [/^ChatFrame\d+Tab(Left|Middle|Right)$/, 0.6],
];
export function hintAlpha(name, fallback = 1) {
    for (const [re, alpha] of ALPHA_PATTERNS) if (re.test(name || "")) return alpha;
    return fallback;
}

/** Цвет вершин текстуры (SetVertexColor в Lua). */
const TEXTURE_COLORS = {
    TargetFrameNameBackground: [1, 0, 0, 1],
    FocusFrameNameBackground: [0, 1, 0, 1],
};

/** Полосы: цвет и заполнение (SetStatusBarColor / SetValue в Lua). */
const BAR_PATTERNS = [
    [/^TargetFrameHealthBar$/, { color: [0, 1, 0, 1], fill: 0.82 }],
    [/HealthBar$/, { color: [0, 1, 0, 1], fill: 1 }],
    [/ManaBar$/, { color: [0, 0, 1, 1], fill: 0.72 }],
    [/^MainMenuExpBar$/, { color: [0.58, 0, 0.55, 1], fill: 0.35 }],
    [/^ReputationWatchStatusBar$/, { color: [0, 0.6, 0.1, 1], fill: 0.5 }],
    [/^MirrorTimer\d+StatusBar$/, { color: [0, 0.5, 1, 1], fill: 0.7 }],
    [/^CastingBarFrame$/, { color: [1, 0.7, 0, 1], fill: 0.55 }],
    [/^TargetFrameSpellBar$/, { color: [1, 0.7, 0, 1], fill: 0.4 }],
    [/^PlayerFrameAlternateManaBar$/, { color: [0, 0, 1, 1], fill: 0.5 }],
    [/^ExhaustionTick$/, { color: [1, 1, 1, 1], fill: 1 }],
];

/** Кнопки: normal-текстура, которую ставит Lua (микроменю, календарь). */
const BUTTON_TEXTURES = {
    ...MICRO_BUTTONS,
    GameTimeFrame: "Interface\\Calendar\\UI-Calendar-Button",
};
const BUTTON_TEXCOORDS = { GameTimeFrame: [0, 0.390625, 0, 0.78125] };

/** Штатные окна, спрятанные в XML, но обычно видимые в игре (или нужные для наглядности). */
const FORCE_SHOWN = new Set([
    "TargetFrame", "FocusFrame", "PartyMemberFrame1", "PartyMemberFrame2", "PartyMemberFrame3", "PartyMemberFrame4",
    "CastingBarFrame", "MultiBarBottomLeft", "MultiBarBottomRight", "MultiBarRight", "MultiBarLeft",
    "PetActionBarFrame", "ShapeshiftBarFrame", "RaidWarningFrame", "MirrorTimer1", "TotemFrame", "RuneFrame",
    "TemporaryEnchantFrame", "TempEnchant1", "TotemFrameTotem1", "TotemFrameTotem2", "TotemFrameTotem3", "TotemFrameTotem4",
    "MiniMapMailFrame", "PlayerRestIcon", "RaidWarningFrameSlot1", "KeyRingButton",
]);
const FORCE_SHOWN_PATTERNS = [/^ShapeshiftButton[1-3]$/, /^PetActionButton\d+$/, /^MultiBar\w+Button\d+$/, /^BuffButton\d+$/, /^BuffButton\d+Duration$/, /^TotemFrameTotem\d+\w*$/, /^ChatFrame1\w*$/, /^ChatFrame\d+Tab$/, /^ChatFrame1(Background|TopLeftTexture|TopRightTexture|BottomLeftTexture|BottomRightTexture|LeftTexture|RightTexture|TopTexture|BottomTexture)$/];

/** Части, видимые в XML, но в игре обычно скрытые (мешают картинке). */
const FORCE_HIDDEN = new Set([
    "PlayerFrameFlash", "PlayerStatusTexture", "PlayerFrameVehicleTexture", "PlayerAttackBackground", "PlayerHitIndicator",
    "TargetFrameFlash", "TargetFrameNumericalThreat", "PetFrame", "PartyMemberFrame1PetFrame", "PartyMemberFrame2PetFrame",
    "PartyMemberFrame3PetFrame", "PartyMemberFrame4PetFrame", "MainMenuBarMaxLevelBar", "MainMenuBarPerformanceBarFrame",
    "ReputationWatchBar", "TargetFrameSpellBar", "FocusFrameSpellBar", "MinimapPing", "MiniMapBattlefieldFrame",
    "MiniMapLFGFrame", "MiniMapVoiceChatFrame", "MinimapZoomHitArea", "MainMenuBarVehicleFrame", "VehicleMenuBar",
    "MultiBarBottomLeftButton13", "TargetFrameToT", "FocusFrameToT", "TargetFrameDropDown", "FocusFrameDropDown", "PlayerFrameDropDown",
    // MiniMapMailFrame отсюда убран: он есть в FORCE_SHOWN, а скрытие проверяется первым —
    // значок почты не рисовался вовсе, хотя для него заведена демо-текстура.
    "PlayerFrameGroupIndicator", "TemporaryEnchant2", "TempEnchant2", "TotemFrameTotem5",
]);
const FORCE_HIDDEN_PATTERNS = [/Highlight$/, /Highlight(Left|Middle|Right)$/, /DeadText$/, /UnconsciousText$/, /^ChatFrame[2-7]$/, /^ChatFrame[2-9]Tab/, /Ping/, /^BuffButton(1[1-9]|[2-9]\d)/, /^MultiBar\w+Button1[3-9]/, /Vehicle/i, /Cooldown$/, /Flash$/, /Shine$/, /Glow$/, /^ChatFrame1Resize/];

/**
 * Показывать ли элемент в предпросмотре: hidden из XML + принудительные списки.
 * @param {{name: string, hidden: boolean}} node
 */
export function hintVisible(node) {
    const name = node.name || "";
    if (name && (FORCE_HIDDEN.has(name) || FORCE_HIDDEN_PATTERNS.some((re) => re.test(name)))) return false;
    if (name && (FORCE_SHOWN.has(name) || FORCE_SHOWN_PATTERNS.some((re) => re.test(name)))) return true;
    return !node.hidden;
}

/** Текст надписи: подсказка, иначе текст из XML (или ""), для неизвестных динамических — "". */
export function hintText(name, fallback = "") {
    if (name && Object.prototype.hasOwnProperty.call(TEXTS, name)) return TEXTS[name];
    for (const [re, make] of TEXT_PATTERNS) {
        const match = re.exec(name || "");
        if (match) return make(match);
    }
    return fallback;
}

/** Файл текстуры для текстуры без файла (или переопределение Lua). */
export function hintTextureFile(name, fallback = "") {
    if (name && TEXTURES[name]) return TEXTURES[name];
    if (fallback) return fallback;
    for (const [re, make] of TEXTURE_PATTERNS) {
        const match = re.exec(name || "");
        if (match) return make(match);
    }
    return "";
}

export function hintTextureColor(name) {
    return TEXTURE_COLORS[name] ?? null;
}

/** Цвет и заполнение полосы. */
export function hintBar(name) {
    for (const [re, spec] of BAR_PATTERNS) if (re.test(name || "")) return spec;
    return null;
}

/** normal-текстура кнопки, если её ставит Lua. */
export function hintButtonTexture(name) {
    const file = BUTTON_TEXTURES[name];
    return file ? { file, texCoords: BUTTON_TEXCOORDS[name] ?? null } : null;
}

/** Строки чата для ChatFrame1. */
export const CHAT_LINES = [
    { text: "[1. Общий] [Игрок]: Всем привет!", color: [1, 0.75, 0.75] },
    { text: "[Гильдия] [Соратник]: Кто в подземелье?", color: [0.25, 1, 0.25] },
    { text: "Вы получаете предмет: [Меч новичка].", color: [1, 1, 1] },
    { text: "[Группа] [Целитель]: Иду.", color: [0.67, 0.67, 1] },
    { text: "Ваши навыки владения Мечами повысились до 400.", color: [1, 1, 1] },
];

/** Строки отслеживания заданий для WatchFrame. */
export const WATCH_LINES = [
    { text: "Пропавший дневник", header: true },
    { text: "Дневник Гриззла: 0/1" },
    { text: "Волчья угроза", header: true },
    { text: "Убито волков: 4/8" },
    { text: "Собрано шкур: 2/5" },
];

/** Баффы для BuffFrame: сколько показать и как раскладывать (BuffFrame_UpdateAllBuffAnchors). */
export const BUFF_LAYOUT = { count: 6, perRow: 8, size: 30, horizontalSpacing: 5, rowSpacing: 15 };

/** Демонстрационные сообщения. */
export const MESSAGES = {
    UIErrorsFrame: "Недостаточно маны",
    RaidWarningFrame: "Внимание! Босс готовит мощный удар!",
};
