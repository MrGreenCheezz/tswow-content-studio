// Карточка заклинания «как в Spell Editor»: всё, что о заклинании знают DBC,
// в человеческом виде — плюс описание с раскрытыми макросами клиента
// ($s1, $d, $t1, $o1, ${...}, $12345s1, $<переменная> и т.д.), чтобы было
// видно, что заклинание делает на самом деле, а не «$s1 ед. урона».
//
// Всё читается из DBC датасета (server/dbc.mjs), база данных не нужна.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AURA_RU, EFFECT_RU, ENUM_RU, humanize } from "../shared/labels.ru.mjs";
import { helpFor } from "../shared/effect-help.mjs";
import { buildCatalog } from "./catalog/index.mjs";
import { installPaths } from "./config.mjs";
import { openDbc, spellIconIndex } from "./dbc.mjs";

// ── Индексы DBC (строятся лениво, живут до сброса) ──────────────────────────

const indexes = new Map();

/** id → номер строки в DBC. */
function rowIndex(name) {
    const key = `rows:${name}`;
    if (indexes.has(key)) return indexes.get(key);
    const dbc = openDbc(name);
    const map = new Map();
    for (let row = 0; row < dbc.rowCount; row++) map.set(dbc.number(row, "ID"), row);
    indexes.set(key, map);
    return map;
}

function rowOf(name, id) {
    if (!id) return -1;
    try {
        return rowIndex(name).get(id) ?? -1;
    } catch {
        return -1;
    }
}

function numberOf(name, id, column, index = 0) {
    const row = rowOf(name, id);
    return row < 0 ? 0 : openDbc(name).number(row, column, index);
}

/** SkillLineAbility: заклинание → навык (первый). */
function skillOfSpell(spellId) {
    const key = "skillBySpell";
    if (!indexes.has(key)) {
        const map = new Map();
        try {
            const dbc = openDbc("SkillLineAbility");
            for (let row = 0; row < dbc.rowCount; row++) {
                const spell = dbc.number(row, "Spell");
                if (spell && !map.has(spell)) map.set(spell, dbc.number(row, "SkillLine"));
            }
        } catch {
            /* нет DBC — нет и навыков */
        }
        indexes.set(key, map);
    }
    return indexes.get(key).get(spellId) ?? 0;
}

let attributeBits = null;
function attributeNames() {
    if (attributeBits) return attributeBits;
    const map = new Map();
    try {
        const text = readFileSync(join(installPaths().std, "Spell", "SpellAttributes.js"), "utf8");
        for (const match of text.matchAll(/get ([A-Z_0-9]+)\(\)\s*\{\s*return this\.bit\((\d+)\)/g)) map.set(Number(match[2]), match[1]);
    } catch {
        /* без имён атрибутов карточка всё равно работает */
    }
    attributeBits = map;
    return map;
}

// ── Форматирование ──────────────────────────────────────────────────────────

const SCHOOL_BITS = ["PHYSICAL", "HOLY", "FIRE", "NATURE", "FROST", "SHADOW", "ARCANE"];
const POWER_TYPES = { 0: "MANA", 1: "RAGE", 2: "FOCUS", 3: "ENERGY", 4: "HAPPINESS", 5: "RUNES", 6: "RUNIC_POWER", 7: "HEALTH", [-2]: "HEALTH" };
const POWER_RU = { MANA: "мана", RAGE: "ярость", FOCUS: "фокус", ENERGY: "энергия", HAPPINESS: "счастье", RUNES: "руны", RUNIC_POWER: "рунная сила", HEALTH: "здоровье" };

const number = (value) => (Number.isInteger(value) ? String(value) : String(Math.round(value * 100) / 100));
const round = (value) => Math.round(value * 1000) / 1000;

/** Длительность как в клиенте: 10 сек / 2 мин / 1 ч. */
export function formatDuration(ms) {
    if (ms < 0) return "постоянно";
    if (ms === 0) return "0 сек";
    const seconds = ms / 1000;
    if (seconds < 60) return `${number(seconds)} сек`;
    const minutes = seconds / 60;
    if (minutes < 60) return `${number(minutes)} мин`;
    const hours = minutes / 60;
    if (hours < 24) return `${number(hours)} ч`;
    return `${number(hours / 24)} дн.`;
}

// ── Значения эффектов для макросов ──────────────────────────────────────────

/** Сырые числа заклинания, нужные макросам описания. */
function spellNumbers(id) {
    const row = rowOf("Spell", id);
    if (row < 0) return undefined;
    const spell = openDbc("Spell");
    const durationMs = numberOf("SpellDuration", spell.number(row, "DurationIndex"), "Duration");
    const effects = [0, 1, 2].map((index) => {
        const base = spell.number(row, "EffectBasePoints", index);
        const die = spell.number(row, "EffectDieSides", index);
        const min = die >= 1 ? base + 1 : base;
        const max = die >= 1 ? base + die : base;
        return {
            min,
            max,
            period: spell.number(row, "EffectAuraPeriod", index),
            radius: round(numberOf("SpellRadius", spell.number(row, "EffectRadiusIndex", index), "Radius")),
            chain: spell.number(row, "EffectChainTargets", index),
            multiplier: round(spell.number(row, "EffectMultipleValue", index)),
            misc: spell.number(row, "EffectMiscValue", index),
            miscB: spell.number(row, "EffectMiscValueB", index),
            combo: spell.number(row, "EffectPointsPerCombo", index),
            trigger: spell.number(row, "EffectTriggerSpell", index),
            perLevel: round(spell.number(row, "EffectRealPointsPerLevel", index)),
            chainAmplitude: round(spell.number(row, "EffectChainAmplitude", index)),
        };
    });
    return {
        id,
        durationMs,
        procChance: spell.number(row, "ProcChance"),
        procCharges: spell.number(row, "ProcCharges"),
        stacks: spell.number(row, "CumulativeAura"),
        maxTargets: spell.number(row, "MaxTargets"),
        maxTargetLevel: spell.number(row, "MaxTargetLevel"),
        rangeMax: numberOf("SpellRange", spell.number(row, "RangeIndex"), "RangeMax"),
        manaCost: spell.number(row, "ManaCost"),
        variablesId: spell.number(row, "SpellDescriptionVariableID"),
        effects,
    };
}

/** Текст переменных ($name=выражение) из SpellDescriptionVariables. */
function descriptionVariables(variablesId) {
    const map = new Map();
    if (!variablesId) return map;
    const row = rowOf("SpellDescriptionVariables", variablesId);
    if (row < 0) return map;
    const text = openDbc("SpellDescriptionVariables").string(row, "Variables");
    for (const line of text.split(/\r?\n/)) {
        const match = line.match(/^\s*\$(\w+)\s*=\s*(.+?)\s*$/);
        if (match) map.set(match[1], match[2]);
    }
    return map;
}

/** Числовое значение одиночного макроса ($s1, $d — секунды, $t1 …) или undefined. */
function macroValue(letter, index, numbers) {
    const effect = numbers.effects[Math.min(Math.max(index, 1), 3) - 1];
    switch (letter) {
        case "s":
        case "S":
            return Math.abs(effect.min);
        // $m/$M сохраняют знак (Blizzard пишет ${$m1/-1000} для отрицательных баз), по модулю — только $s
        case "m":
            return effect.min;
        case "M":
            return effect.max;
        case "o":
        case "O": {
            const seconds = numbers.durationMs / 1000;
            const period = effect.period / 1000;
            const ticks = period > 0 && seconds > 0 ? Math.floor(seconds / period) : 1;
            return Math.abs(effect.max) * ticks;
        }
        case "d":
        case "D":
            return numbers.durationMs / 1000;
        case "t":
        case "T":
            return effect.period / 1000;
        case "a":
        case "A":
            return effect.radius;
        case "h":
        case "H":
            return numbers.procChance;
        case "n":
        case "N":
            return numbers.procCharges;
        case "u":
        case "U":
            return numbers.stacks;
        case "x":
        case "X":
            return effect.chain;
        case "e":
        case "E":
            return effect.multiplier;
        case "q":
        case "Q":
            return effect.misc;
        case "b":
        case "B":
            return effect.combo;
        case "i":
        case "I":
            return numbers.maxTargets;
        case "v":
        case "V":
            return numbers.maxTargetLevel;
        case "r":
        case "R":
            return numbers.rangeMax;
        case "c":
        case "C":
            return numbers.manaCost;
        case "f":
        case "F":
            return effect.chainAmplitude;
        default:
            return undefined;
    }
}

/**
 * Текст одиночного макроса. Вне выражений: $s — «14–22», $d — «10 сек».
 * Внутри ${...} (inExpression) — только числа: $s → минимум, $d → секунды.
 */
function macroText(letter, index, numbers, inExpression = false) {
    const effect = numbers.effects[Math.min(Math.max(index, 1), 3) - 1];
    if (letter === "s" || letter === "S") {
        const min = Math.abs(effect.min);
        const max = Math.abs(effect.max);
        if (inExpression) return number(min);
        return min === max ? number(min) : `${number(Math.min(min, max))}–${number(Math.max(min, max))}`;
    }
    if ((letter === "d" || letter === "D") && !inExpression) return formatDuration(numbers.durationMs);
    const value = macroValue(letter, index, numbers);
    if (value === undefined) return undefined;
    // Отрицательное число внутри выражения — в скобках, иначе «0-$m1» превращается в «0--250»
    return inExpression && value < 0 ? `(${number(value)})` : number(value);
}

/** Безопасное вычисление арифметики после подстановки чисел. */
function evaluate(expression) {
    const cleaned = expression.replace(/\s+/g, "");
    if (!/^[-+*/().0-9]+$/.test(cleaned) || cleaned.length === 0) return undefined;
    try {
        // eslint-disable-next-line no-new-func
        const result = Function(`"use strict"; return (${cleaned});`)();
        return Number.isFinite(result) ? result : undefined;
    } catch {
        return undefined;
    }
}

/**
 * Макросы характеристик игрока и функции клиента: их значение зависит от
 * персонажа, поэтому в тексте они остаются словами (AP, SP…), а выражение с
 * ними не вычисляется — показывается формула.
 */
const WORD_MACROS = new Set(["ap", "rap", "sp", "sph", "sps", "spfi", "spfr", "spn", "spa", "spd", "mw", "mws", "mwb", "owb", "ows", "hnd", "pl", "int", "str", "agi", "sta", "spi", "bmw", "pa", "ps", "mhp", "mhm", "z", "floor", "abs", "cond", "gt", "gte", "lt", "lte", "eq", "max", "min"]);

/**
 * Раскрывает макросы описания. Поддержано: $s1 $m1 $M1 $o1 $d $t1 $a1 $h $n $u
 * $x1 $e1 $q1 $b1 $i $v $r $c $f1, ссылки на другие заклинания ($12345s1),
 * выражения ${...} с точностью ${...}.2, множители $*3;s1 $/10;s1 $12345/5;s1,
 * переменные $<name>, $g<м>:<ж>;, $l<ед>:<мн>[:<мн2>]; (русские формы),
 * условия $?s123[да]?a456[иначе-если][нет] (берётся последняя ветка «нет»),
 * $@spellname123, |n → перевод строки, цвета |cAARRGGBB …|r убираются.
 * Макросы статов игрока ($AP, $SP…) остаются словами: их значение зависит от персонажа.
 */
export function resolveDescription(text, spellId, depth = 0, inExpression = false) {
    if (!text) return "";
    const numbers = spellNumbers(spellId);
    if (!numbers || depth > 40) return text;
    const variables = descriptionVariables(numbers.variablesId);
    let lastNumber = NaN;

    /** Числа другого заклинания; undefined, если его нет в датасете (тогда макрос остаётся как есть). */
    const numbersFor = (otherId) => (otherId && otherId !== spellId ? spellNumbers(otherId) : numbers);

    // Раскрыть один "$..." — возвращает [текст, длина съеденного].
    const expand = (source, at) => {
        const rest = source.slice(at + 1);
        // ${expr} и ${expr}.N (N знаков после запятой)
        if (rest[0] === "{") {
            const close = matchingBrace(source, at + 1);
            if (close < 0) return ["$", 1];
            const inner = resolveDescription(source.slice(at + 2, close), spellId, depth + 1, true);
            const precision = source.slice(close + 1).match(/^\.(\d)/);
            const consumed = close - at + 1 + (precision ? precision[0].length : 0);
            const value = evaluate(inner);
            if (value === undefined) return [inner, consumed];
            return [precision ? value.toFixed(Number(precision[1])) : number(value), consumed];
        }
        // $<name> — переменная из SpellDescriptionVariables
        if (rest[0] === "<") {
            const close = source.indexOf(">", at);
            if (close < 0) return ["$", 1];
            const name = source.slice(at + 2, close);
            const expression = variables.get(name);
            return [expression ? resolveDescription(expression, spellId, depth + 1, inExpression) : `$<${name}>`, close - at + 1];
        }
        // $?s123[a]?a456[b][else] — цепочка условий; показываем базовую ветку «иначе»
        if (rest[0] === "?") {
            let cursor = at + 2;
            let chosen = null;
            let end = at + 1;
            while (cursor < source.length) {
                while (cursor < source.length && source[cursor] !== "[") cursor++;
                const branch = readBracket(source, cursor);
                if (!branch) break;
                chosen = branch.text;
                end = branch.end;
                cursor = branch.end;
                if (source[cursor] === "?") {
                    cursor++;
                    continue; // следующее условие «иначе если»
                }
                const last = readBracket(source, cursor);
                if (last) {
                    chosen = last.text;
                    end = last.end;
                }
                break;
            }
            if (chosen === null) return ["$", 1];
            return [resolveDescription(chosen, spellId, depth + 1, inExpression), end - at];
        }
        // $g<м>:<ж>; и $l<форма1>:<форма2>[:<форма3>]; — по последнему числу
        const forms = rest.match(/^([glGL])([^;$\n{}]{0,90}?):([^;$\n{}]{0,90}?)(?::([^;$\n{}]{0,90}?))?;/);
        if (forms) {
            const isGender = /[gG]/.test(forms[1]);
            const list = [forms[2], forms[3], forms[4]].filter((form) => form !== undefined);
            return [isGender ? list[0] : pluralForm(list, lastNumber), forms[0].length + 1];
        }
        // $@spellname123 / $@spelldesc123
        if (rest[0] === "@") {
            const match = rest.match(/^@(spellname|spelldesc|spellicon)(\d+)/);
            if (match) {
                const other = Number(match[2]);
                const row = rowOf("Spell", other);
                const dbc = row >= 0 ? openDbc("Spell") : null;
                const value = !dbc ? "" : match[1] === "spellname" ? dbc.loc(row, "Name") : match[1] === "spelldesc" ? resolveDescription(dbc.loc(row, "Description"), other, depth + 1) : "";
                return [value, match[0].length + 1];
            }
            return ["$", 1];
        }
        // Общая форма: [spellId][*N; | /N;][spellId]<буква>[индекс]
        const general = rest.match(/^(\d+)?(?:([*/])(\d+(?:\.\d+)?);)?(\d+)?([a-zA-Z]+)(\d?)/);
        if (!general) return ["$", 1];
        const [whole, refBefore, scaleOp, scaleBy, refAfter, letters, indexText] = general;
        // Многобуквенные имена — характеристики игрока и функции: оставляем словом
        if (letters.length > 1) {
            const word = letters.toLowerCase();
            const known = WORD_MACROS.has(word);
            const precision = rest.slice(whole.length).match(/^\.\d/);
            const consumed = 1 + whole.length + (known && precision ? precision[0].length : 0);
            return [known ? letters : `$${letters}`, known ? consumed : letters.length + 1];
        }
        const letter = letters;
        const index = Number(indexText || 1);
        const ref = Number(refBefore || refAfter || 0);
        const target = ref ? numbersFor(ref) : numbers;
        const consumed = whole.length + 1;
        if (!target) return [source.slice(at, at + consumed), consumed]; // заклинания нет в датасете — макрос как есть
        if (scaleOp) {
            const raw = macroValue(letter, index, target);
            if (raw === undefined) return [source.slice(at, at + consumed), consumed];
            const value = scaleOp === "*" ? raw * Number(scaleBy) : raw / Number(scaleBy);
            lastNumber = value;
            return [number(value), consumed];
        }
        const value = macroText(letter, index, target, inExpression);
        if (value === undefined) return [source.slice(at, at + consumed), consumed];
        const numeric = macroValue(letter, index, target);
        if (numeric !== undefined) lastNumber = numeric;
        return [value, consumed];
    };

    let out = "";
    let position = 0;
    while (position < text.length) {
        const dollar = text.indexOf("$", position);
        if (dollar < 0) {
            out += text.slice(position);
            break;
        }
        out += text.slice(position, dollar);
        const [chunk, consumed] = expand(text, dollar);
        // Число из выражения/переменной тоже управляет формой множественного числа
        if (/^-?\d+(\.\d+)?$/.test(chunk)) lastNumber = Number(chunk);
        out += chunk;
        position = dollar + consumed;
    }
    if (inExpression) return out;
    return out
        .replace(/\|c[0-9a-fA-F]{8}/g, "")
        .replace(/\|r/g, "")
        .replace(/\|T[^|]*\|t/g, "")
        .replace(/\|n/g, "\n")
        .replace(/\|\|/g, "|");
}

/** Русские формы множественного числа: 1 копия / 3 копии / 5 копий (или две формы: ед./мн.). */
function pluralForm(forms, count) {
    if (!Number.isFinite(count)) return forms[0];
    const n = Math.abs(Math.round(count));
    if (forms.length >= 3) {
        if (n % 10 === 1 && n % 100 !== 11) return forms[0];
        if (n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14)) return forms[1];
        return forms[2];
    }
    return n === 1 ? forms[0] : forms[1] ?? forms[0];
}

function matchingBrace(text, open) {
    let depth = 0;
    for (let index = open; index < text.length; index++) {
        if (text[index] === "{") depth++;
        else if (text[index] === "}") {
            depth--;
            if (depth === 0) return index;
        }
    }
    return -1;
}

function readBracket(text, at) {
    if (text[at] !== "[") return null;
    let depth = 0;
    for (let index = at; index < text.length; index++) {
        if (text[index] === "[") depth++;
        else if (text[index] === "]") {
            depth--;
            if (depth === 0) return { text: text.slice(at + 1, index), end: index + 1 };
        }
    }
    return null;
}

// ── Карточка ────────────────────────────────────────────────────────────────

/** Полная информация о заклинании из DBC. */
export function spellInfo(id) {
    const row = rowOf("Spell", id);
    if (row < 0) throw new Error(`Заклинание №${id} не найдено в датасете.`);
    const spell = openDbc("Spell");
    const catalog = buildCatalog();
    const enumKey = (enumName, value) => catalog.enums[enumName]?.values.find((entry) => entry.value === value)?.key;
    const enumLabel = (enumName, key) => (key ? ENUM_RU[enumName]?.[key] ?? humanize(key) : "");
    const effectName = (value) => catalog.effects.find((entry) => entry.value === value)?.name ?? (value ? `#${value}` : "");
    const auraName = (value) => catalog.auras.find((entry) => entry.value === value)?.name ?? (value ? `#${value}` : "");
    const numbers = spellNumbers(id);

    const schoolMask = spell.number(row, "SchoolMask");
    const schools = SCHOOL_BITS.filter((_, index) => schoolMask & (1 << index));
    const castMs = numberOf("SpellCastTimes", spell.number(row, "CastingTimeIndex"), "Base");
    const rangeIndex = spell.number(row, "RangeIndex");
    const rangeRow = rowOf("SpellRange", rangeIndex);
    const range = rangeRow < 0 ? undefined : { min: openDbc("SpellRange").number(rangeRow, "RangeMin"), max: openDbc("SpellRange").number(rangeRow, "RangeMax"), name: openDbc("SpellRange").loc(rangeRow, "DisplayName") };
    const dispelId = spell.number(row, "DispelType");
    const mechanicId = spell.number(row, "Mechanic");
    const powerType = spell.number(row, "PowerType");
    const powerKey = POWER_TYPES[powerType] ?? `#${powerType}`;
    const attributes = [];
    const names = attributeNames();
    ["Attributes", "AttributesEx", "AttributesExB", "AttributesExC", "AttributesExD", "AttributesExE", "AttributesExF", "AttributesExG"].forEach((column, group) => {
        const value = spell.number(row, column);
        for (let bit = 0; bit < 32; bit++) {
            if (!(value & (1 << bit))) continue;
            const name = names.get(group * 32 + bit);
            if (name && !/^UNK\d*$/.test(name)) attributes.push({ name, label: catalog.attributes.find((entry) => entry.name === name)?.label ?? humanize(name) });
        }
    });

    const effects = [];
    for (let index = 0; index < 3; index++) {
        const type = spell.number(row, "Effect", index);
        if (!type) continue;
        const aura = spell.number(row, "EffectAura", index);
        const typeName = effectName(type);
        const auraKey = aura ? auraName(aura) : "";
        const targetA = enumKey("SpellImplicitTarget", spell.number(row, "ImplicitTargetA", index));
        const targetB = enumKey("SpellImplicitTarget", spell.number(row, "ImplicitTargetB", index));
        const values = numbers.effects[index];
        const mechanic = enumKey("SpellEffectMechanic", spell.number(row, "EffectMechanic", index));
        const trigger = values.trigger;
        const triggerRow = rowOf("Spell", trigger);
        const itemType = spell.number(row, "EffectItemType", index);
        const help = helpFor(auraKey ? "aura" : "effect", auraKey || typeName);
        effects.push({
            index: index + 1,
            type: typeName,
            typeLabel: EFFECT_RU[typeName]?.[0] ?? humanize(typeName),
            aura: auraKey,
            auraLabel: auraKey ? AURA_RU[auraKey]?.[0] ?? humanize(auraKey) : "",
            help: help?.text ?? "",
            valueHelp: help?.value ?? "",
            valueText: macroText("s", index + 1, numbers),
            min: values.min,
            max: values.max,
            perLevel: values.perLevel,
            targetA: targetA ? { key: targetA, label: enumLabel("SpellImplicitTarget", targetA) } : undefined,
            targetB: targetB ? { key: targetB, label: enumLabel("SpellImplicitTarget", targetB) } : undefined,
            radius: values.radius,
            periodMs: values.period,
            chainTargets: values.chain,
            multiplier: values.multiplier,
            miscValueA: values.misc,
            miscValueB: values.miscB,
            mechanic: mechanic && mechanic !== "NONE" ? { key: mechanic, label: enumLabel("SpellEffectMechanic", mechanic) } : undefined,
            triggerSpell: trigger ? { id: trigger, name: triggerRow >= 0 ? spell.loc(triggerRow, "Name") : "" } : undefined,
            itemType: itemType || undefined,
            comboPoints: values.combo,
        });
    }

    const reagents = [];
    for (let index = 0; index < 8; index++) {
        const item = spell.number(row, "Reagent", index);
        const count = spell.number(row, "ReagentCount", index);
        if (item > 0) reagents.push({ item, count });
    }

    const skillId = skillOfSpell(id);
    const skillRow = rowOf("SkillLine", skillId);
    const iconId = spell.number(row, "SpellIconID");
    const iconPath = spellIconIndex().get(iconId) ?? "";
    const description = spell.loc(row, "Description");
    const auraDescription = spell.loc(row, "AuraDescription");
    const dispelKey = enumKey("DispelType", dispelId);
    const mechanicKey = enumKey("SpellEffectMechanic", mechanicId);

    return {
        id,
        name: spell.loc(row, "Name"),
        nameEn: spell.loc(row, "Name", ["enGB"], { strict: true }),
        rank: spell.loc(row, "NameSubtext"),
        iconId,
        icon: iconPath.slice(iconPath.lastIndexOf("\\") + 1),
        description,
        descriptionResolved: resolveDescription(description, id),
        auraDescription,
        auraDescriptionResolved: resolveDescription(auraDescription, id),
        schools: schools.map((key) => ({ key, label: ENUM_RU.SchoolMask?.[key] ?? key })),
        dispel: dispelKey ? { key: dispelKey, label: enumLabel("DispelType", dispelKey) } : undefined,
        mechanic: mechanicKey && mechanicKey !== "NONE" ? { key: mechanicKey, label: enumLabel("SpellEffectMechanic", mechanicKey) } : undefined,
        castMs,
        castText: castMs > 0 ? `${number(castMs / 1000)} сек` : spell.number(row, "AttributesEx") & 0x4 ? "канал" : "мгновенно",
        cooldownMs: spell.number(row, "RecoveryTime"),
        categoryCooldownMs: spell.number(row, "CategoryRecoveryTime"),
        gcdMs: spell.number(row, "StartRecoveryTime"),
        range,
        durationMs: numbers.durationMs,
        durationText: numbers.durationMs === 0 ? "" : formatDuration(numbers.durationMs),
        power: {
            type: powerKey,
            label: POWER_RU[powerKey] ?? powerKey,
            cost: spell.number(row, "ManaCost"),
            costPercent: spell.number(row, "ManaCostPct"),
            perLevel: spell.number(row, "ManaCostPerLevel"),
            perSecond: spell.number(row, "ManaPerSecond"),
        },
        levels: { spell: spell.number(row, "SpellLevel"), base: spell.number(row, "BaseLevel"), max: spell.number(row, "MaxLevel") },
        stacks: numbers.stacks,
        procChance: numbers.procChance,
        procCharges: numbers.procCharges,
        procFlags: spell.number(row, "ProcTypeMask"),
        maxTargets: numbers.maxTargets,
        speed: round(spell.number(row, "Speed")),
        category: spell.number(row, "Category"),
        family: spell.number(row, "SpellClassSet"),
        interruptFlags: spell.number(row, "InterruptFlags"),
        auraInterruptFlags: spell.number(row, "AuraInterruptFlags"),
        effects,
        attributes,
        reagents,
        skill: skillId ? { id: skillId, name: skillRow >= 0 ? openDbc("SkillLine").loc(skillRow, "DisplayName") : "" } : undefined,
    };
}

export function resetSpellInfo() {
    indexes.clear();
    attributeBits = null;
}
