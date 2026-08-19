// «Взять существующее как черновик»: читаем запись игры и превращаем её
// в заполненную форму экспертного рецепта. Дальше человек правит и сохраняет
// как новую запись (основа = исходный id, чтобы визуал и звук сохранились).

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { buildCatalog } from "./catalog/index.mjs";
import { installPaths } from "./config.mjs";
import { openDbc } from "./dbc.mjs";
import { worldRow } from "./sql.mjs";

// ── Заклинания (DBC) ────────────────────────────────────────────────────────

/** Имена битов Attributes по порядку — из SpellAttributes.js (`get NAME() { return this.bit(N); }`). */
let attributeBits = null;
function attributeNames() {
    if (attributeBits) return attributeBits;
    const text = readFileSync(join(installPaths().std, "Spell", "SpellAttributes.js"), "utf8");
    const map = new Map();
    for (const match of text.matchAll(/get ([A-Z_0-9]+)\(\)\s*\{\s*return this\.bit\((\d+)\)/g)) map.set(Number(match[2]), match[1]);
    attributeBits = map;
    return map;
}

function rowByID(dbc, id) {
    // Spell.dbc большой — линейный поиск по ID (~78k строк) занимает миллисекунды.
    for (let row = 0; row < dbc.rowCount; row++) if (dbc.number(row, "ID") === id) return row;
    return -1;
}

const SCHOOL_BITS = ["PHYSICAL", "HOLY", "FIRE", "NATURE", "FROST", "SHADOW", "ARCANE"];

export function importSpell(id) {
    const spell = openDbc("Spell");
    const row = rowByID(spell, id);
    if (row < 0) throw new Error(`Заклинание №${id} не найдено в датасете.`);
    const catalog = buildCatalog();
    const effectName = (value) => catalog.effects.find((entry) => entry.value === value)?.name;
    const auraName = (value) => catalog.auras.find((entry) => entry.value === value)?.name;
    const targetName = (value) => catalog.enums.SpellImplicitTarget?.values.find((entry) => entry.value === value)?.key;
    const mechanicName = (value) => catalog.enums.SpellEffectMechanic?.values.find((entry) => entry.value === value)?.key;
    const dispelName = (value) => catalog.enums.DispelType?.values.find((entry) => entry.value === value)?.key;

    const lookupRow = (name, targetId, column) => {
        if (!targetId) return 0;
        const dbc = openDbc(name);
        for (let index = 0; index < dbc.rowCount; index++) if (dbc.number(index, "ID") === targetId) return dbc.number(index, column);
        return 0;
    };

    const schoolMask = spell.number(row, "SchoolMask");
    const schools = SCHOOL_BITS.filter((_, index) => schoolMask & (1 << index));
    const castMs = lookupRow("SpellCastTimes", spell.number(row, "CastingTimeIndex"), "Base");
    const durationMs = lookupRow("SpellDuration", spell.number(row, "DurationIndex"), "Duration");
    const rangeMax = lookupRow("SpellRange", spell.number(row, "RangeIndex"), "RangeMax");
    const rangeMin = lookupRow("SpellRange", spell.number(row, "RangeIndex"), "RangeMin");

    // Флаги: восемь uint32 подряд, имена битов — из tswow.
    const names = attributeNames();
    const attributes = [];
    const columns = ["Attributes", "AttributesEx", "AttributesExB", "AttributesExC", "AttributesExD", "AttributesExE", "AttributesExF", "AttributesExG"];
    columns.forEach((column, group) => {
        const value = spell.number(row, column);
        for (let bit = 0; bit < 32; bit++) {
            if (!(value & (1 << bit))) continue;
            const name = names.get(group * 32 + bit);
            if (name && !/^UNK\d*$/.test(name)) attributes.push(name);
        }
    });

    const effects = [];
    for (let index = 0; index < 3; index++) {
        const type = spell.number(row, "Effect", index);
        if (!type) continue;
        const aura = spell.number(row, "EffectAura", index);
        const base = spell.number(row, "EffectBasePoints", index) + 1;
        const radiusIndex = spell.number(row, "EffectRadiusIndex", index);
        const period = spell.number(row, "EffectAuraPeriod", index);
        const trigger = spell.number(row, "EffectTriggerSpell", index);
        const misc = spell.number(row, "EffectMiscValue", index);
        const miscB = spell.number(row, "EffectMiscValueB", index);
        const mechanic = spell.number(row, "EffectMechanic", index);
        const auraKey = aura ? auraName(aura) : undefined;
        const fields = {};
        if (period && auraKey) {
            const info = catalog.auras.find((entry) => entry.name === auraKey);
            const periodField = info?.fields.find((field) => /Period$/.test(field.name));
            if (periodField) fields[periodField.name] = period;
        }
        if (trigger) fields.TriggeredSpell = trigger;
        effects.push({
            comment: "",
            type: effectName(type) ?? `#${type}`,
            aura: auraKey,
            targetA: targetName(spell.number(row, "ImplicitTargetA", index)),
            targetB: targetName(spell.number(row, "ImplicitTargetB", index)),
            value: base,
            radius: radiusIndex ? lookupRow("SpellRadius", radiusIndex, "Radius") : undefined,
            mechanic: mechanic ? mechanicName(mechanic) : undefined,
            miscValueA: misc || undefined,
            miscValueB: miscB || undefined,
            triggerSpell: trigger || undefined,
            fields,
        });
    }

    const icons = openDbc("SpellIcon");
    const iconId = spell.number(row, "SpellIconID");
    let icon = "";
    for (let index = 0; index < icons.rowCount; index++) {
        if (icons.number(index, "ID") === iconId) {
            const path = icons.string(index, "TextureFilename");
            icon = path.slice(path.lastIndexOf("\\") + 1).replace(/^.*\//, "");
            break;
        }
    }

    const name = spell.loc(row, "Name");
    const dispel = spell.number(row, "DispelType");
    return {
        kind: "spell",
        recipe: "custom",
        name: { ru: name, en: spell.loc(row, "Name", ["enGB"], { strict: true }) },
        description: { ru: spell.loc(row, "Description"), en: spell.loc(row, "Description", ["enGB"], { strict: true }) },
        icon,
        parent: id,
        params: {
            schools: schools.length ? schools : ["PHYSICAL"],
            castTime: castMs / 1000,
            cooldown: spell.number(row, "RecoveryTime") / 1000,
            gcd: spell.number(row, "StartRecoveryTime") / 1000,
            mana: spell.number(row, "ManaCost"),
            manaPercent: spell.number(row, "ManaCostPct"),
            rangeMin,
            rangeMax,
            duration: durationMs < 0 ? -1 : durationMs / 1000,
            stacks: spell.number(row, "CumulativeAura"),
            maxTargets: spell.number(row, "MaxTargets"),
            level: spell.number(row, "SpellLevel") || 1,
            dispelType: dispel ? dispelName(dispel) : "DISPEL_NONE",
            attributes,
            effects,
        },
        note: `Черновик по заклинанию «${name}» (#${id}). Основа = #${id}, поэтому визуальные эффекты и звук сохранятся.`,
    };
}

// ── Предметы и существа (мировая база: живой MySQL или дамп TDB) ────────────

let itemClassValues = null;
function itemClassName(cls, subclass) {
    if (!itemClassValues) {
        const text = readFileSync(join(installPaths().std, "Item", "ItemClass.js"), "utf8");
        itemClassValues = new Map();
        for (const match of text.matchAll(/get ([A-Z_0-9]+)\(\)\s*\{\s*return this\.value\((\d+),\s*(\d+)\)/g)) {
            itemClassValues.set(`${match[2]}:${match[3]}`, match[1]);
        }
    }
    return itemClassValues.get(`${cls}:${subclass}`) ?? "MISC";
}

const QUALITY = ["GRAY", "WHITE", "GREEN", "BLUE", "PURPLE", "ORANGE", "HEIRLOOM"];
const BONDING = ["NO_BOUNDS", "BINDS_ON_PICKUP", "BINDS_ON_EQUIP", "BINDS_ON_USE", "QUEST_ITEM"];
const INVENTORY = ["NON_EQUIPPABLE", "HEAD", "NECK", "SHOULDER", "SHIRT", "CHEST", "WAIST", "LEGS", "FEET", "WRISTS", "HANDS", "FINGER", "TRINKET", "WEAPON", "SHIELD", "RANGED", "BACK", "TWOHAND", "BAG", "TABARD", "ROBE", "MAINHAND", "OFFHAND", "TOME", "AMMO", "THROWN", "WAND_GUN", "QUIVER", "RELIC"];
const STAT_BY_ID = { 0: "MANA", 1: "HEALTH", 3: "AGILITY", 4: "STRENGTH", 5: "INTELLECT", 6: "SPIRIT", 7: "STAMINA", 12: "DEFENSE_SKILL_RATING", 13: "DODGE_RATING", 14: "PARRY_RATING", 15: "BLOCK_RATING", 31: "HIT_RATING", 32: "CRIT_RATING", 35: "RESILIENCE_RATING", 36: "HASTE_RATING", 37: "EXPERTISE_RATING", 38: "ATTACK_POWER", 39: "RANGED_ATTACK_POWER", 41: "SPELL_HEALING_DONE", 42: "SPELL_DAMAGE_DONE", 43: "MANA_REGENERATION", 44: "ARMOR_PENETRATION_RATING", 45: "SPELL_POWER" };
const TRIGGER = ["ON_USE", "ON_EQUIP", "CHANCE_ON_HIT", "", "SOULSTONE", "USE_NO_DELAY", "ON_LEARN"];

/** Строка шаблона по номеру; понятная ошибка, если ни базы, ни дампа. */
async function templateRow(kind, id, label) {
    let answer;
    try {
        answer = await worldRow(kind, id);
    } catch (error) {
        throw new Error(`${label} можно брать за основу, когда запущена консоль tswow или в инсталяции есть дамп TDB. ${error.message}`);
    }
    if (!answer?.row) throw new Error(`${label} №${id} не найден(а).`);
    return answer;
}

export async function importItem(id) {
    const { row: r, localizedName, note } = await templateRow("item", id, "Предмет");
    const n = (column) => Number(r[column]) || 0;
    const stats = [];
    for (let index = 1; index <= 10; index++) {
        const type = n(`stat_type${index}`);
        const value = n(`stat_value${index}`);
        if (value && STAT_BY_ID[type]) stats.push({ stat: STAT_BY_ID[type], value });
    }
    const spells = [];
    for (let index = 1; index <= 5; index++) {
        const spell = n(`spellid_${index}`);
        if (spell > 0) spells.push({ spell, trigger: TRIGGER[n(`spelltrigger_${index}`)] || "ON_USE", cooldownSeconds: Math.max(0, n(`spellcooldown_${index}`)) / 1000 });
    }
    const socketColors = { 1: "META", 2: "RED", 4: "YELLOW", 8: "BLUE" };
    const sockets = [n("socketColor_1"), n("socketColor_2"), n("socketColor_3")].map((color) => socketColors[color]).filter(Boolean);
    const nameEn = r.name ?? "";
    const name = localizedName || nameEn;
    return {
        kind: "item",
        recipe: "custom",
        name: { ru: name, en: localizedName ? nameEn : "" },
        description: { ru: r.description ?? "", en: "" },
        icon: "",
        parent: Number(id),
        params: {
            itemClass: itemClassName(n("class"), n("subclass")),
            inventoryType: INVENTORY[n("InventoryType")] ?? "NON_EQUIPPABLE",
            quality: QUALITY[n("Quality")] ?? "WHITE",
            itemLevel: n("ItemLevel"),
            requiredLevel: n("RequiredLevel"),
            bonding: BONDING[n("bonding")] ?? "NO_BOUNDS",
            maxStack: n("stackable") || 1,
            durability: n("MaxDurability"),
            armor: n("armor"),
            block: n("block"),
            damageMin: n("dmg_min1"),
            damageMax: n("dmg_max1"),
            speed: n("delay") / 1000,
            stats: stats.slice(0, 10),
            spells: spells.slice(0, 5),
            sockets,
            sellPrice: n("SellPrice"),
            buyPrice: n("BuyPrice"),
        },
        note: `Черновик по предмету «${name}» (#${id}). Основа = #${id}: модель и иконка возьмутся оттуда.${note ? ` ${note}` : ""}`,
    };
}

const RANKS = ["NORMAL", "ELITE", "RARE_ELITE", "BOSS", "RARE"];
const CREATURE_TYPES = { 1: "BEAST", 2: "DRAGONKIN", 3: "DEMON", 4: "ELEMENTAL", 5: "GIANT", 6: "UNDEAD", 7: "HUMANOID", 8: "CRITTER", 9: "MECHANICAL", 10: "NOT_SPECIFIED", 11: "TOTEM", 12: "NON_COMBAT_PET", 13: "GAS_CLOUD" };
const MOVEMENT = ["IDLE", "RANDOM_MOVEMENT", "WAYPOINT"];
const NPC_FLAGS = [[1, "GOSSIP"], [2, "QUEST_GIVER"], [16, "TRAINER"], [128, "VENDOR"], [4096, "REPAIRER"], [8192, "FLIGHT_MASTER"], [16384, "SPIRIT_HEALER"], [65536, "INNKEEPER"], [131072, "BANKER"], [524288, "TABARD_DESIGNER"], [1048576, "BATTLEMASTER"], [2097152, "AUCTIONEER"], [4194304, "STABLE_MASTER"], [67108864, "MAILBOX"]];

export async function importCreature(id) {
    const { row: r, localizedName, note } = await templateRow("creature", id, "Существо");
    const n = (column) => Number(r[column]) || 0;
    const npcFlags = NPC_FLAGS.filter(([bit]) => n("npcflag") & bit).map(([, name]) => name);
    const nameEn = r.name ?? "";
    const name = localizedName || nameEn;
    return {
        kind: "creature",
        recipe: "custom",
        name: { ru: name, en: localizedName ? nameEn : "" },
        subname: { ru: r.subname ?? "", en: "" },
        model: n("modelid1"),
        parent: Number(id),
        params: {
            npcFlags,
            factionRaw: n("faction"),
            unitClass: "WARRIOR",
            immuneToPlayers: false,
            levelMin: n("minlevel"),
            levelMax: n("maxlevel"),
            faction: n("faction"),
            type: CREATURE_TYPES[n("type")] ?? "HUMANOID",
            rank: RANKS[n("rank")] ?? "NORMAL",
            healthMod: Number(r.HealthModifier) || 1,
            damageMod: Number(r.DamageModifier) || 1,
            armorMod: Number(r.ArmorModifier) || 1,
            scale: Number(r.scale) || 1,
            attackSpeed: n("BaseAttackTime") / 1000 || 2,
            goldMin: n("mingold"),
            goldMax: n("maxgold"),
            movement: MOVEMENT[n("MovementType")] ?? "IDLE",
            spawns: [],
            loot: [],
            behaviors: [],
        },
        note: `Черновик по существу «${name}» (#${id}). Основа = #${id}: модель, добыча и прочее возьмутся оттуда.${note ? ` ${note}` : ""}`,
    };
}

/** Тип объекта из gameobject_template → рецепт студии с его полями. */
const GAMEOBJECT_RECIPE_BY_TYPE = {
    0: "door",
    2: "questgiver",
    3: "chest",
    6: "trap",
    7: "chair",
    8: "spell-focus",
    9: "text",
    10: "button",
    16: "ritual",
    17: "mailbox",
    21: "meeting-stone",
    23: "fishing-hole",
};

export async function importGameObject(id) {
    const { row: r, localizedName, note } = await templateRow("gameobject", id, "Объект");
    const n = (column) => Number(r[column]) || 0;
    const data = (index) => n(`Data${index}`);
    const type = n("type");
    const recipe = GAMEOBJECT_RECIPE_BY_TYPE[type] ?? "custom";
    const nameEn = r.name ?? "";
    const name = localizedName || nameEn;

    // Поля data у каждого типа значат своё. Раскладку берём из самого tswow
    // (std/GameObject/GameObjectTemplate.js: там у каждого именованного поля
    // указана своя колонка Data), чтобы черновик совпадал с оригиналом.
    const params = { size: Number(r.size) || 1, spawns: [] };
    if (recipe === "chest") Object.assign(params, { level: data(9), restockSeconds: data(2), consumable: data(3) === 1, loot: [] });
    else if (recipe === "door") Object.assign(params, { startOpen: data(0) === 1, autoCloseSeconds: Math.round(data(2) / 1000) });
    else if (recipe === "button") Object.assign(params, { spell: data(10), cooldownSeconds: data(6), castBarCaption: r.castBarCaption ?? "" });
    else if (recipe === "trap") Object.assign(params, { spell: data(3), diameter: data(2), cooldownSeconds: data(5), startDelaySeconds: data(7), level: data(1), stealthed: data(9) === 1 });
    else if (recipe === "chair") Object.assign(params, { slots: data(0), height: data(1), onlyCreatorUse: data(2) === 1 });
    else if (recipe === "spell-focus") Object.assign(params, { focus: data(0), distance: data(1), large: data(5) === 1 });
    else if (recipe === "text") Object.assign(params, { page: data(0), allowMounted: data(3) === 1 });
    else if (recipe === "fishing-hole") Object.assign(params, { radius: data(0), minSuccess: data(2), maxSuccess: data(3), loot: [] });
    else if (recipe === "meeting-stone") Object.assign(params, { minLevel: data(0), maxLevel: data(1), area: data(2) });
    else if (recipe === "ritual") Object.assign(params, { spell: data(1), participants: data(0), persistent: data(3) === 1 });
    else {
        // Незнакомый тип — экспертный режим: отдаём поля как есть.
        const raw = [];
        for (let index = 0; index <= 23; index++) if (data(index)) raw.push({ index, value: data(index) });
        Object.assign(params, { goType: type, faction: n("faction"), icon: r.IconName ?? "", castBarCaption: r.castBarCaption ?? "", data: raw });
    }

    return {
        kind: "gameobject",
        recipe,
        name: { ru: name, en: localizedName ? nameEn : "" },
        display: n("displayId"),
        parent: Number(id),
        params,
        note: `Черновик по объекту «${name}» (#${id}), тип ${type}. Основа = #${id}: модель и незаданные поля возьмутся оттуда.${note ? ` ${note}` : ""}`,
    };
}

export async function importQuest(id) {
    const { row: r, localizedName, note } = await templateRow("quest", id, "Задание");
    const n = (column) => Number(r[column]) || 0;
    const titleEn = r.LogTitle ?? r.Title ?? "";
    const title = localizedName || titleEn;

    // Цели задания лежат в четырёх парах колонок: кого убить или что принести.
    const killTargets = [];
    const collectItems = [];
    for (let index = 1; index <= 4; index++) {
        const target = n(`RequiredNpcOrGo${index}`);
        const targetCount = n(`RequiredNpcOrGoCount${index}`);
        if (target > 0 && targetCount > 0) killTargets.push({ creature: target, count: targetCount });
        const item = n(`RequiredItemId${index}`);
        const itemCount = n(`RequiredItemCount${index}`);
        if (item > 0 && itemCount > 0) collectItems.push({ item, count: itemCount });
    }
    const rewardItems = [];
    for (let index = 1; index <= 4; index++) {
        const item = n(`RewardItem${index}`);
        if (item > 0) rewardItems.push({ item, count: Math.max(1, n(`RewardAmount${index}`)) });
    }
    const choiceItems = [];
    for (let index = 1; index <= 6; index++) {
        const item = n(`RewardChoiceItemID${index}`);
        if (item > 0) choiceItems.push({ item, count: Math.max(1, n(`RewardChoiceItemQuantity${index}`)) });
    }

    // Простые задания раскладываются в свои рецепты, остальное — в экспертный.
    let recipe = "custom";
    const params = {
        questLevel: n("QuestLevel"),
        minLevel: n("MinLevel"),
        starter: 0,
        ender: 0,
        money: n("RewardMoney"),
        rewardItems,
        choiceItems,
        repeatable: n("Flags") % 2 === 1,
        killTargets,
        collectItems,
        timeLimit: n("LimitTime"),
    };
    if (killTargets.length === 1 && collectItems.length === 0) {
        recipe = "kill";
        params.target = killTargets[0].creature;
        params.count = killTargets[0].count;
    } else if (collectItems.length === 1 && killTargets.length === 0) {
        recipe = "collect";
        params.item = collectItems[0].item;
        params.count = collectItems[0].count;
    } else if (killTargets.length === 0 && collectItems.length === 0) {
        recipe = "talk";
    }

    return {
        kind: "quest",
        recipe,
        name: { ru: title, en: localizedName ? titleEn : "" },
        description: { ru: r.LogDescription ?? "", en: "" },
        objectiveText: { ru: r.QuestDescription ?? "", en: "" },
        completeText: { ru: r.QuestCompletionLog ?? "", en: "" },
        parent: Number(id),
        params,
        note: `Черновик по заданию «${title}» (#${id}).${note ? ` ${note}` : ""}`,
    };
}

export async function importEntity(kind, id, recipe = "") {
    switch (kind) {
        case "spell":
            return importSpell(Number(id));
        case "item":
            return await importItem(Number(id));
        case "creature":
            return await importCreature(Number(id));
        case "gameobject":
            return await importGameObject(Number(id));
        case "quest":
            return await importQuest(Number(id));
        default: {
            // Профессии, достижения, события и ветки талантов живут в отдельном
            // файле: у них своя выборка и свои источники (DBC + мировая база).
            const { importExtraEntity } = await import("./importers-extra.mjs");
            return await importExtraEntity(kind, Number(id), recipe);
        }
    }
}
