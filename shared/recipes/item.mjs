// Рецепты предметов: оружие, броня, украшения, расходники, материалы.

import { hasRef, numberOr, numberRefOr, recipeDefaults, refOr, withNotes } from "./common.mjs";

export const QUALITY_OPTIONS = [
    { value: "GRAY", label: "Серое (мусор)" },
    { value: "WHITE", label: "Белое (обычное)" },
    { value: "GREEN", label: "Зелёное (необычное)" },
    { value: "BLUE", label: "Синее (редкое)" },
    { value: "PURPLE", label: "Эпическое" },
    { value: "ORANGE", label: "Легендарное" },
    { value: "HEIRLOOM", label: "Наследуемое" },
];

export const BONDING_OPTIONS = [
    { value: "NO_BOUNDS", label: "Не привязывается" },
    { value: "BINDS_ON_PICKUP", label: "Привязывается при получении" },
    { value: "BINDS_ON_EQUIP", label: "Привязывается при надевании" },
    { value: "BINDS_ON_USE", label: "Привязывается при использовании" },
    { value: "QUEST_ITEM", label: "Предмет задания" },
];

/** Виды оружия: класс предмета, слот и то, как оно висит за спиной. */
export const WEAPON_TYPES = [
    { value: "SWORD_1H", label: "Меч (одноручный)", inventory: "WEAPON", sheath: "ONE_HANDED", material: "METAL", icon: "INV_Sword_04" },
    { value: "SWORD_2H", label: "Меч (двуручный)", inventory: "TWOHAND", sheath: "TWO_HANDED_WEAPON", material: "METAL", icon: "INV_Sword_39" },
    { value: "AXE_1H", label: "Топор (одноручный)", inventory: "WEAPON", sheath: "ONE_HANDED", material: "METAL", icon: "INV_Axe_01" },
    { value: "AXE_2H", label: "Топор (двуручный)", inventory: "TWOHAND", sheath: "TWO_HANDED_WEAPON", material: "METAL", icon: "INV_Axe_09" },
    { value: "MACE_1H", label: "Булава (одноручная)", inventory: "WEAPON", sheath: "ONE_HANDED", material: "METAL", icon: "INV_Mace_01" },
    { value: "MACE_2H", label: "Булава (двуручная)", inventory: "TWOHAND", sheath: "TWO_HANDED_WEAPON", material: "METAL", icon: "INV_Mace_14" },
    { value: "DAGGER", label: "Кинжал", inventory: "WEAPON", sheath: "ONE_HANDED", material: "METAL", icon: "INV_Weapon_ShortBlade_05" },
    { value: "FIST_WEAPON", label: "Кистевое оружие", inventory: "WEAPON", sheath: "ONE_HANDED", material: "METAL", icon: "INV_Gauntlets_04" },
    { value: "POLEARM", label: "Древковое оружие", inventory: "TWOHAND", sheath: "TWO_HANDED_WEAPON", material: "METAL", icon: "INV_Spear_06" },
    { value: "STAFF", label: "Посох", inventory: "TWOHAND", sheath: "STAFF", material: "WOOD", icon: "INV_Staff_08" },
    { value: "BOW", label: "Лук", inventory: "RANGED", sheath: "NONE", material: "WOOD", icon: "INV_Weapon_Bow_08" },
    { value: "GUN", label: "Ружьё", inventory: "RANGED", sheath: "NONE", material: "METAL", icon: "INV_Weapon_Rifle_01" },
    { value: "CROSSBOW", label: "Арбалет", inventory: "RANGED", sheath: "NONE", material: "WOOD", icon: "INV_Weapon_Crossbow_01" },
    { value: "THROWN", label: "Метательное", inventory: "THROWN", sheath: "NONE", material: "METAL", icon: "INV_ThrowingKnife_02" },
    { value: "WAND", label: "Жезл", inventory: "WAND_GUN", sheath: "NONE", material: "WOOD", icon: "INV_Wand_01" },
    { value: "FISHING_POLE", label: "Удочка", inventory: "TWOHAND", sheath: "TWO_HANDED_WEAPON", material: "WOOD", icon: "INV_Fishingpole_02" },
];

export const ARMOR_SLOTS = [
    { value: "HEAD", label: "Голова", icon: "INV_Helmet_08" },
    { value: "SHOULDER", label: "Плечи", icon: "INV_Shoulder_14" },
    { value: "CHEST", label: "Грудь", icon: "INV_Chest_Chain_05" },
    { value: "WAIST", label: "Пояс", icon: "INV_Belt_09" },
    { value: "LEGS", label: "Ноги", icon: "INV_Pants_08" },
    { value: "FEET", label: "Ступни", icon: "INV_Boots_05" },
    { value: "WRISTS", label: "Запястья", icon: "INV_Bracer_07" },
    { value: "HANDS", label: "Кисти рук", icon: "INV_Gauntlets_05" },
];

export const ARMOR_TYPES = [
    { value: "CLOTH_EQUIP", label: "Ткань", material: "CLOTH" },
    { value: "LEATHER_EQUIP", label: "Кожа", material: "LEATHER" },
    { value: "MAIL_EQUIP", label: "Кольчуга", material: "CHAIN" },
    { value: "PLATE_EQUIP", label: "Латы", material: "PLATE" },
];

export const ACCESSORY_SLOTS = [
    { value: "NECK", label: "Шея", itemClass: "MISC", icon: "INV_Jewelry_Necklace_07" },
    { value: "FINGER", label: "Кольцо", itemClass: "MISC", icon: "INV_Jewelry_Ring_03" },
    { value: "TRINKET", label: "Аксессуар", itemClass: "MISC", icon: "INV_Jewelry_Talisman_08" },
    { value: "BACK", label: "Плащ", itemClass: "CLOTH_EQUIP", icon: "INV_Misc_Cape_02" },
    { value: "SHIELD", label: "Щит", itemClass: "SHIELD_EQUIP", icon: "INV_Shield_04" },
];

export const STAT_LIST = [
    { value: "STRENGTH", label: "Сила" },
    { value: "AGILITY", label: "Ловкость" },
    { value: "STAMINA", label: "Выносливость" },
    { value: "INTELLECT", label: "Интеллект" },
    { value: "SPIRIT", label: "Дух" },
    { value: "HEALTH", label: "Здоровье" },
    { value: "MANA", label: "Мана" },
    { value: "SPELL_POWER", label: "Сила заклинаний" },
    { value: "ATTACK_POWER", label: "Сила атаки" },
    { value: "RANGED_ATTACK_POWER", label: "Сила дальнего боя" },
    { value: "CRIT_RATING", label: "Рейтинг крита" },
    { value: "HIT_RATING", label: "Рейтинг меткости" },
    { value: "HASTE_RATING", label: "Рейтинг скорости" },
    { value: "EXPERTISE_RATING", label: "Рейтинг опыта боя" },
    { value: "RESILIENCE_RATING", label: "Устойчивость" },
    { value: "ARMOR_PENETRATION_RATING", label: "Пробивание брони" },
    { value: "DEFENSE_SKILL_RATING", label: "Рейтинг защиты" },
    { value: "DODGE_RATING", label: "Рейтинг уклонения" },
    { value: "PARRY_RATING", label: "Рейтинг парирования" },
    { value: "BLOCK_RATING", label: "Рейтинг блокирования" },
    { value: "MANA_REGENERATION", label: "Восстановление маны" },
    { value: "SPELL_HEALING_DONE", label: "Сила лечения" },
];

export const SPELL_TRIGGERS = [
    { value: "ON_USE", label: "При использовании" },
    { value: "ON_EQUIP", label: "Пока надет" },
    { value: "CHANCE_ON_HIT", label: "С шансом при ударе" },
    { value: "USE_NO_DELAY", label: "При использовании (без задержки)" },
    { value: "ON_LEARN", label: "При изучении" },
];

export const ITEM_COMMON_FIELDS = [
    { name: "name", label: "Название", type: "loc", required: true, hint: "Русское название видно игроку." },
    { name: "description", label: "Описание («жёлтый» текст)", type: "locLong", hint: "Необязательная строка внизу подсказки предмета." },
    { name: "icon", label: "Иконка", type: "icon", hint: "Для предмета создаётся собственная запись отображения с этой иконкой." },
    {
        name: "parent",
        label: "Предмет-основа",
        type: "item",
        // preview — показать модель основы: свою модель предмет как раз от неё и получит.
        preview: "item",
        hint: "Не обязателен. Если указать существующий предмет, новый получит его модель и незаданные свойства.",
    },
];

function base(entity) {
    // notes — предупреждения рецепта; buildItemIR допишет их в комментарий записи.
    const notes = [];
    return {
        kind: "item",
        id: entity.id,
        // Основа печатается числом (std.Items.create(MODULE, id, parent)) — ссылку на
        // предмет модуля сюда подставить нечем, поэтому предупреждаем.
        parent: numberRefOr(entity.parent, 0, notes, "Предмет-основа"),
        name: entity.name ?? { ru: "", en: "" },
        description: entity.description ?? { ru: "", en: "" },
        icon: entity.icon ?? "",
        stats: [],
        spells: [],
        sockets: [],
        flags: [],
        notes,
    };
}

function cleanStats(list) {
    return (Array.isArray(list) ? list : [])
        .filter((entry) => entry && entry.stat && numberOr(entry.value, 0) !== 0)
        .slice(0, 10)
        .map((entry) => ({ stat: entry.stat, value: numberOr(entry.value, 0) }));
}

function cleanSpells(list) {
    return (Array.isArray(list) ? list : [])
        .filter((entry) => entry && hasRef(entry.spell))
        .slice(0, 5)
        .map((entry) => ({
            spell: refOr(entry.spell, 0),
            trigger: entry.trigger ?? "ON_EQUIP",
            cooldownMs: Math.round(numberOr(entry.cooldownSeconds, 0) * 1000),
            charges: numberOr(entry.charges, 0),
        }));
}

const equipFields = (defaults = {}) => [
    { name: "quality", label: "Качество", type: "select", options: QUALITY_OPTIONS, default: defaults.quality ?? "GREEN" },
    { name: "itemLevel", label: "Уровень предмета", type: "number", default: defaults.itemLevel ?? 20, min: 1, max: 300 },
    { name: "requiredLevel", label: "Требуемый уровень персонажа", type: "number", default: defaults.requiredLevel ?? 15, min: 0, max: 80 },
    { name: "bonding", label: "Привязка", type: "select", options: BONDING_OPTIONS, default: defaults.bonding ?? "BINDS_ON_EQUIP" },
    { name: "durability", label: "Прочность", type: "number", default: defaults.durability ?? 60, min: 0 },
    // Поле ничего не хранит: показывает модель персонажа, чтобы внешний вид
    // выбирался глазами, а не номером вслепую. В код не попадает.
    { name: "dressUp", label: "Примерочная", type: "dressUp", default: "" },
    { name: "stats", label: "Характеристики", type: "statList", default: [] },
    { name: "spells", label: "Заклинания предмета", type: "itemSpells", default: [] },
    { name: "sockets", label: "Сокеты для камней", type: "sockets", default: [] },
    { name: "sellPrice", label: "Цена продажи, медь", type: "number", default: defaults.sellPrice ?? 0, min: 0 },
    { name: "buyPrice", label: "Цена покупки, медь", type: "number", default: defaults.buyPrice ?? 0, min: 0 },
    { name: "randomProps", label: "Случайные свойства («…Медведя», «…Орла»)", type: "randomProps", default: [] },
];

/** Варианты случайных свойств: суффикс + до двух прибавок. */
function cleanRandomProps(list) {
    return (Array.isArray(list) ? list : [])
        .filter((row) => row && (row.name || "").trim() && ((row.stat1 && numberOr(row.value1, 0) > 0) || (row.stat2 && numberOr(row.value2, 0) > 0)))
        .slice(0, 8)
        .map((row, index) => ({
            index: index + 1,
            name: String(row.name).trim(),
            stats: [
                row.stat1 && numberOr(row.value1, 0) > 0 ? { stat: row.stat1, value: numberOr(row.value1, 0) } : null,
                row.stat2 && numberOr(row.value2, 0) > 0 ? { stat: row.stat2, value: numberOr(row.value2, 0) } : null,
            ].filter(Boolean),
            chance: Math.max(1, numberOr(row.chance, 50)),
        }));
}

export const ITEM_RECIPES = [
    {
        id: "weapon",
        label: "Оружие",
        hint: "Меч, посох, лук и всё, чем бьют.",
        emoji: "⚔️",
        fields: [
            { name: "weaponType", label: "Вид оружия", type: "select", options: WEAPON_TYPES, default: "SWORD_1H" },
            { name: "damageMin", label: "Урон, минимум", type: "number", default: 20, min: 0 },
            { name: "damageMax", label: "Урон, максимум", type: "number", default: 34, min: 0 },
            { name: "speed", label: "Скорость атаки, с", type: "seconds", default: 2.6, step: 0.1 },
            { name: "offhand", label: "Только в левую руку", type: "bool", default: false },
            ...equipFields({ durability: 75 }),
        ],
        build(entity, values) {
            const ir = base(entity);
            const weapon = WEAPON_TYPES.find((type) => type.value === values.weaponType) ?? WEAPON_TYPES[0];
            ir.comment = `Рецепт: оружие (${weapon.label.toLowerCase()})`;
            ir.itemClass = weapon.value;
            ir.inventoryType = values.offhand && weapon.inventory === "WEAPON" ? "OFFHAND" : weapon.inventory;
            ir.sheath = weapon.sheath;
            ir.material = weapon.material;
            ir.defaultIcon = weapon.icon;
            ir.damage = { school: "PHYSICAL", min: numberOr(values.damageMin, 1), max: numberOr(values.damageMax, 2) };
            ir.delayMs = Math.round(numberOr(values.speed, 2.6) * 1000);
            applyEquip(ir, values);
            return ir;
        },
    },
    {
        id: "armor",
        label: "Броня",
        hint: "Шлем, нагрудник, поножи и прочая экипировка.",
        emoji: "🛡️",
        fields: [
            { name: "slot", label: "Слот", type: "select", options: ARMOR_SLOTS, default: "CHEST" },
            { name: "armorType", label: "Тип брони", type: "select", options: ARMOR_TYPES, default: "MAIL_EQUIP" },
            { name: "armor", label: "Броня", type: "number", default: 120, min: 0 },
            ...equipFields({}),
        ],
        build(entity, values) {
            const ir = base(entity);
            const slot = ARMOR_SLOTS.find((option) => option.value === values.slot) ?? ARMOR_SLOTS[0];
            const type = ARMOR_TYPES.find((option) => option.value === values.armorType) ?? ARMOR_TYPES[0];
            ir.comment = `Рецепт: броня (${type.label.toLowerCase()}, ${slot.label.toLowerCase()})`;
            ir.itemClass = type.value;
            ir.inventoryType = slot.value;
            ir.material = type.material;
            ir.defaultIcon = slot.icon;
            ir.armor = numberOr(values.armor, 0);
            applyEquip(ir, values);
            return ir;
        },
    },
    {
        id: "accessory",
        label: "Украшение, плащ, щит",
        hint: "Кольца, ожерелья, аксессуары, плащи и щиты.",
        emoji: "💍",
        fields: [
            { name: "slot", label: "Слот", type: "select", options: ACCESSORY_SLOTS, default: "FINGER" },
            { name: "armor", label: "Броня (для щита и плаща)", type: "number", default: 0, min: 0 },
            { name: "block", label: "Блок щита", type: "number", default: 0, min: 0 },
            ...equipFields({ durability: 0 }),
        ],
        build(entity, values) {
            const ir = base(entity);
            const slot = ACCESSORY_SLOTS.find((option) => option.value === values.slot) ?? ACCESSORY_SLOTS[0];
            ir.comment = `Рецепт: ${slot.label.toLowerCase()}`;
            ir.itemClass = slot.itemClass;
            ir.inventoryType = slot.value;
            ir.defaultIcon = slot.icon;
            if (numberOr(values.armor, 0) > 0) ir.armor = numberOr(values.armor, 0);
            if (numberOr(values.block, 0) > 0) ir.block = numberOr(values.block, 0);
            applyEquip(ir, values);
            return ir;
        },
    },
    {
        id: "consumable",
        label: "Расходник",
        hint: "Зелье, свиток, еда — применяется и тратится.",
        emoji: "🧪",
        fields: [
            {
                name: "subtype",
                label: "Вид",
                type: "select",
                default: "POTION",
                options: [
                    { value: "POTION", label: "Зелье" },
                    { value: "ELIXIR", label: "Эликсир" },
                    { value: "FLASK", label: "Настой" },
                    { value: "SCROLL", label: "Свиток" },
                    { value: "FOOD_DRINK", label: "Еда и напитки" },
                    { value: "BANDAGE", label: "Бинт" },
                    { value: "CONSUMABLE", label: "Прочий расходник" },
                ],
            },
            { name: "spell", label: "Что делает при использовании", type: "spell", required: true },
            { name: "cooldownSeconds", label: "Перезарядка, с", type: "seconds", default: 0, step: 1 },
            { name: "charges", label: "Зарядов (0 — предмет тратится за раз)", type: "number", default: 0, min: 0 },
            { name: "maxStack", label: "Максимум в стопке", type: "number", default: 20, min: 1, max: 1000 },
            { name: "quality", label: "Качество", type: "select", options: QUALITY_OPTIONS, default: "WHITE" },
            { name: "requiredLevel", label: "Требуемый уровень", type: "number", default: 1, min: 0, max: 80 },
            { name: "sellPrice", label: "Цена продажи, медь", type: "number", default: 100, min: 0 },
            { name: "buyPrice", label: "Цена покупки, медь", type: "number", default: 500, min: 0 },
        ],
        build(entity, values) {
            const ir = base(entity);
            ir.comment = "Рецепт: расходник";
            ir.itemClass = values.subtype;
            ir.inventoryType = "NON_EQUIPPABLE";
            ir.material = "CONSUMABLES";
            ir.defaultIcon = "INV_Potion_51";
            ir.quality = values.quality;
            ir.requiredLevel = numberOr(values.requiredLevel, 1);
            ir.maxStack = numberOr(values.maxStack, 20);
            ir.bonding = "NO_BOUNDS";
            ir.price = { sell: numberOr(values.sellPrice, 0), buy: numberOr(values.buyPrice, 0) };
            if (hasRef(values.spell)) {
                ir.spells.push({
                    spell: refOr(values.spell, 0),
                    trigger: "ON_USE",
                    cooldownMs: Math.round(numberOr(values.cooldownSeconds, 0) * 1000),
                    charges: numberOr(values.charges, 0) > 0 ? numberOr(values.charges, 0) : -1,
                });
            }
            return ir;
        },
    },
    {
        id: "misc",
        label: "Материал или предмет задания",
        hint: "Ресурсы, детали, ключи, письма — то, что просто лежит в сумке.",
        emoji: "📦",
        fields: [
            { name: "maxStack", label: "Максимум в стопке", type: "number", default: 20, min: 1, max: 1000 },
            { name: "quality", label: "Качество", type: "select", options: QUALITY_OPTIONS, default: "WHITE" },
            { name: "bonding", label: "Привязка", type: "select", options: BONDING_OPTIONS, default: "NO_BOUNDS" },
            { name: "questItem", label: "Предмет задания (нельзя продать)", type: "bool", default: false },
            { name: "startsQuest", label: "Начинает задание (ID)", type: "number", default: 0, min: 0 },
            { name: "sellPrice", label: "Цена продажи, медь", type: "number", default: 50, min: 0 },
            { name: "buyPrice", label: "Цена покупки, медь", type: "number", default: 200, min: 0 },
        ],
        build(entity, values) {
            const ir = base(entity);
            ir.comment = "Рецепт: обычный предмет";
            ir.itemClass = values.questItem ? "OTHER" : "MISC";
            ir.inventoryType = "NON_EQUIPPABLE";
            ir.defaultIcon = "INV_Misc_Gem_Variety_01";
            ir.quality = values.quality;
            ir.maxStack = numberOr(values.maxStack, 20);
            ir.bonding = values.questItem ? "QUEST_ITEM" : values.bonding;
            if (numberOr(values.startsQuest, 0) > 0) ir.startsQuest = numberOr(values.startsQuest, 0);
            ir.price = { sell: numberOr(values.sellPrice, 0), buy: numberOr(values.buyPrice, 0) };
            return ir;
        },
    },
    {
        id: "key",
        label: "Ключ",
        hint: "Предмет-ключ: открывает дверь или сундук с замком (у объекта выберите замок «Ключ-предмет» и этот ключ).",
        emoji: "🗝️",
        fields: [
            { name: "quality", label: "Качество", type: "select", options: QUALITY_OPTIONS, default: "WHITE" },
            { name: "bonding", label: "Привязка", type: "select", options: BONDING_OPTIONS, default: "BINDS_ON_PICKUP" },
            { name: "charges", label: "Число использований (0 — бесконечно; иначе ключ исчезает, когда они кончатся)", type: "number", default: 0, min: 0, max: 100 },
        ],
        build(entity, values) {
            const ir = base(entity);
            ir.comment = "Рецепт: ключ (предмет + заклинание открытия замка)";
            ir.key = { charges: Math.max(0, numberOr(values.charges, 0)) };
            ir.quality = values.quality ?? "WHITE";
            ir.bonding = values.bonding ?? "BINDS_ON_PICKUP";
            ir.defaultIcon = "INV_Misc_Key_03";
            return ir;
        },
    },
    {
        id: "book",
        label: "Книга или письмо",
        hint: "Предмет, который открывается и читается: страницы текста.",
        emoji: "📖",
        fields: [
            { name: "pages", label: "Страницы текста", type: "pages", default: [] },
            { name: "quality", label: "Качество", type: "select", options: QUALITY_OPTIONS, default: "WHITE" },
            { name: "maxStack", label: "Максимум в стопке", type: "number", default: 1, min: 1 },
            { name: "bonding", label: "Привязка", type: "select", options: BONDING_OPTIONS, default: "NO_BOUNDS" },
            { name: "sellPrice", label: "Цена продажи, медь", type: "number", default: 10, min: 0 },
        ],
        build(entity, values) {
            const ir = base(entity);
            ir.comment = "Рецепт: читаемый предмет";
            ir.itemClass = "MISC";
            ir.inventoryType = "NON_EQUIPPABLE";
            ir.defaultIcon = "INV_Misc_Book_09";
            ir.quality = values.quality;
            ir.maxStack = numberOr(values.maxStack, 1);
            ir.bonding = values.bonding;
            ir.price = { sell: numberOr(values.sellPrice, 0), buy: 0 };
            ir.pages = (Array.isArray(values.pages) ? values.pages : [])
                .map((page) => (typeof page === "string" ? { ru: page, en: "" } : page))
                .filter((page) => page?.ru || page?.en);
            return ir;
        },
    },
    {
        id: "custom",
        label: "Экспертный режим",
        hint: "Все поля предмета вручную.",
        emoji: "🛠️",
        expert: true,
        fields: [
            {
                name: "itemClass",
                label: "Класс предмета",
                type: "select",
                default: "MISC",
                options: [
                    ...WEAPON_TYPES.map((type) => ({ value: type.value, label: `Оружие: ${type.label}` })),
                    ...ARMOR_TYPES.map((type) => ({ value: type.value, label: `Броня: ${type.label}` })),
                    { value: "SHIELD_EQUIP", label: "Щит" },
                    { value: "MISC", label: "Разное" },
                    { value: "OTHER", label: "Прочее (квестовое)" },
                    { value: "POTION", label: "Зелье" },
                    { value: "FOOD_DRINK", label: "Еда и напитки" },
                    { value: "BAG", label: "Сумка" },
                    { value: "RED_GEM", label: "Камень (красный)" },
                    { value: "BLUE_GEM", label: "Камень (синий)" },
                    { value: "YELLOW_GEM", label: "Камень (жёлтый)" },
                    { value: "PRISMATIC_GEM", label: "Камень (радужный)" },
                ],
            },
            { name: "inventoryType", label: "Слот", type: "enumOne", enumName: "ItemInventoryType", default: "NON_EQUIPPABLE" },
            { name: "quality", label: "Качество", type: "select", options: QUALITY_OPTIONS, default: "GREEN" },
            { name: "itemLevel", label: "Уровень предмета", type: "number", default: 1, min: 0 },
            { name: "requiredLevel", label: "Требуемый уровень", type: "number", default: 0, min: 0, max: 80 },
            { name: "bonding", label: "Привязка", type: "select", options: BONDING_OPTIONS, default: "NO_BOUNDS" },
            { name: "maxStack", label: "Максимум в стопке", type: "number", default: 1, min: 1 },
            { name: "maxCount", label: "Максимум у игрока (0 — без предела)", type: "number", default: 0, min: 0 },
            { name: "durability", label: "Прочность", type: "number", default: 0, min: 0 },
            { name: "armor", label: "Броня", type: "number", default: 0, min: 0 },
            { name: "block", label: "Блок", type: "number", default: 0, min: 0 },
            { name: "damageMin", label: "Урон, минимум", type: "number", default: 0, min: 0 },
            { name: "damageMax", label: "Урон, максимум", type: "number", default: 0, min: 0 },
            { name: "speed", label: "Скорость атаки, с", type: "seconds", default: 0, step: 0.1 },
            { name: "stats", label: "Характеристики", type: "statList", default: [] },
            { name: "spells", label: "Заклинания предмета", type: "itemSpells", default: [] },
            { name: "sockets", label: "Сокеты для камней", type: "sockets", default: [] },
            { name: "duration", label: "Живёт после получения, с (0 — вечно)", type: "seconds", default: 0, step: 60 },
            { name: "sellPrice", label: "Цена продажи, медь", type: "number", default: 0, min: 0 },
            { name: "buyPrice", label: "Цена покупки, медь", type: "number", default: 0, min: 0 },
        ],
        build(entity, values) {
            const ir = base(entity);
            ir.comment = "Экспертный режим: свойства заданы вручную";
            ir.itemClass = values.itemClass;
            ir.inventoryType = values.inventoryType;
            ir.defaultIcon = "INV_Misc_QuestionMark";
            applyEquip(ir, values);
            ir.maxStack = numberOr(values.maxStack, 1);
            if (numberOr(values.maxCount, 0) > 0) ir.maxCount = numberOr(values.maxCount, 0);
            if (numberOr(values.armor, 0) > 0) ir.armor = numberOr(values.armor, 0);
            if (numberOr(values.block, 0) > 0) ir.block = numberOr(values.block, 0);
            if (numberOr(values.damageMax, 0) > 0) {
                ir.damage = { school: "PHYSICAL", min: numberOr(values.damageMin, 0), max: numberOr(values.damageMax, 0) };
            }
            if (numberOr(values.speed, 0) > 0) ir.delayMs = Math.round(values.speed * 1000);
            if (numberOr(values.duration, 0) > 0) ir.durationSeconds = Math.round(values.duration);
            return ir;
        },
    },
];

/** Общая часть экипировки: качество, уровни, статы, заклинания, сокеты, цена. */
function applyEquip(ir, values) {
    ir.quality = values.quality ?? "GREEN";
    ir.itemLevel = numberOr(values.itemLevel, 1);
    ir.requiredLevel = numberOr(values.requiredLevel, 0);
    ir.bonding = values.bonding ?? "NO_BOUNDS";
    if (numberOr(values.durability, 0) > 0) ir.durability = numberOr(values.durability, 0);
    ir.stats = cleanStats(values.stats);
    ir.spells = cleanSpells(values.spells);
    ir.sockets = (Array.isArray(values.sockets) ? values.sockets : []).filter(Boolean).slice(0, 3);
    ir.price = { sell: numberOr(values.sellPrice, 0), buy: numberOr(values.buyPrice, 0) };
    ir.randomProps = cleanRandomProps(values.randomProps);
    return ir;
}

export function findItemRecipe(id) {
    return ITEM_RECIPES.find((recipe) => recipe.id === id);
}

export function buildItemIR(entity) {
    const recipe = findItemRecipe(entity.recipe) ?? findItemRecipe("misc");
    const values = { ...recipeDefaults(recipe), ...(entity.params ?? {}) };
    const ir = recipe.build(entity, values);
    ir.recipeId = recipe.id;
    ir.recipeLabel = recipe.label;
    return withNotes(ir, ir.notes);
}
