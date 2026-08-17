// Сборка справочника, который получает интерфейс: типы эффектов, ауры, enum-ы,
// флаги заклинаний — всё с русскими названиями и разбивкой по категориям.

import { readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { installPaths } from "../config.mjs";
import { AURA_RU, CATEGORIES, EFFECT_RU, ENUM_RU, guessCategory, humanize } from "../../shared/labels.ru.mjs";
import { collectDeclarationFiles, parseEnums, parseTemplateClasses, parseTransformEnum, resolveTemplate } from "./dts.mjs";

/** Русские названия наиболее востребованных флагов заклинания. */
const ATTRIBUTE_RU = {
    IS_PASSIVE: "Пассивное (не появляется в книге заклинаний)",
    IS_ABILITY: "Способность, а не заклинание",
    IS_NEGATIVE: "Отрицательный эффект (дебафф)",
    IS_HIDDEN_IN_SPELLBOOK: "Скрыть в книге заклинаний",
    IS_HIDDEN_FROM_LOG: "Скрыть из боевого журнала",
    CANT_BE_CANCELED: "Игрок не может снять правым кликом",
    HIDE_FROM_AURA_BAR: "Не показывать значок ауры",
    HIDE_AURA_IF_SELF_CAST: "Скрыть ауру при применении на себя",
    AURA_VISIBLE_TO_CASTER_ONLY: "Аура видна только заклинателю",
    HIDE_DURATION: "Скрыть длительность",
    DONT_DISPLAY_COOLDOWN: "Не показывать перезарядку",
    DONT_DISPLAY_RANGE: "Не показывать дальность",
    CHANNELED: "Направленное (channel)",
    CHANNELED2: "Направленное, вариант 2",
    CASTABLE_WHILE_DEAD: "Можно применять мёртвым",
    CASTABLE_WHILE_MOUNTED: "Можно применять верхом",
    CASTABLE_WHILE_SITTING: "Можно применять сидя",
    CANNOT_USE_IN_COMBAT: "Нельзя применять в бою",
    USABLE_WHILE_STUNNED: "Можно применять в оглушении",
    USABLE_WHILE_CONFUSED: "Можно применять в дезориентации",
    NOT_SHAPESHIFTED: "Нельзя применять в облике",
    NOT_NEED_SHAPESHIFT: "Не требует облика",
    REQUIRES_STEALTH: "Требует незаметности",
    NOT_BREAK_STEALTH: "Не снимает незаметность",
    NO_THREAT: "Не создаёт угрозу",
    NO_INITIAL_AGGRO: "Не вызывает агро",
    CANT_CRIT: "Не может критовать",
    CANT_BE_REFLECTED: "Нельзя отразить",
    CANT_BE_REDIRECTED: "Нельзя перенаправить",
    CANT_TARGET_SELF: "Нельзя применить на себя",
    CAN_TARGET_DEAD: "Можно применить на мёртвых",
    ONLY_TARGET_PLAYERS: "Только на игроков",
    IGNORE_HIT_RESULT: "Всегда попадает",
    IGNORE_RESISTANCES: "Игнорирует сопротивления",
    IGNORE_CASTER_AURAS: "Игнорирует ауры заклинателя",
    DISABLE_PROC: "Не запускает проки",
    CANT_TRIGGER_PROC: "Не может запустить прок",
    TRIGGER_CAN_TRIGGER_PROC: "Триггеры могут запускать проки",
    PERSISTS_DEATH: "Сохраняется после смерти",
    SINGLE_TARGET_SPELL: "Только одна цель одновременно",
    SEPARATE_STACK_PER_CASTER: "Отдельные стаки для каждого заклинателя",
    START_PERIODIC_AT_APPLY: "Первый тик сразу при наложении",
    HASTE_AFFECT_DURATION: "Скорость влияет на длительность",
    TREAT_AS_PERIODIC: "Считать периодическим",
    DAMAGE_DOESNT_BREAK_AURAS: "Урон не снимает ауру",
    NOT_STEALABLE: "Нельзя украсть",
    IS_AUTO_REPEAT: "Автоповтор",
    REQ_COMBO_POINTS: "Требует серию приёмов",
    DRAIN_ALL_POWER: "Расходует весь ресурс",
};

const MASK_BIT = /get ([A-Z_0-9]+)\(\):\s*(?:import\("[^"]*"\)\.)?MaskBit</g;

function parseMaskBits(text) {
    const bits = [];
    MASK_BIT.lastIndex = 0;
    let match;
    while ((match = MASK_BIT.exec(text)) !== null) bits.push(match[1]);
    return bits;
}

function labelFor(dictionary, name) {
    const entry = dictionary[name];
    if (entry) return { label: entry[0], category: entry[1], translated: true };
    return { label: humanize(name), category: guessCategory(name), translated: false };
}

function describeEnum(name, enums) {
    const source = enums.get(name);
    if (!source) return { name, values: [] };
    const translations = ENUM_RU[name] ?? {};
    return {
        name,
        values: source.values.map((entry) => ({
            key: entry.key,
            value: entry.value,
            label: translations[entry.key] ?? humanize(entry.key),
            translated: Boolean(translations[entry.key]),
        })),
    };
}

let cache = null;

/** Полный справочник для конструктора заклинаний. */
export function buildCatalog({ reload = false } = {}) {
    if (cache && !reload) return cache;

    const paths = installPaths();
    const files = collectDeclarationFiles(paths.std);
    if (files.length === 0) {
        throw new Error(
            `Не найдены типы tswow в ${paths.std}. Проверьте путь к инсталяции в настройках студии.`,
        );
    }

    const enums = parseEnums(files);
    const classes = parseTemplateClasses(files);

    // Имена классов в tswow не уникальны: например, LearnSpell есть и среди
    // шаблонов эффектов, и среди условий достижений. Для эффектов побеждают
    // классы из папки EffectTemplates, иначе форма покажет чужие поля.
    const effectFiles = files.filter(
        (file) => file.includes(`${sep}EffectTemplates${sep}`) || file.endsWith(`${sep}SpellEffect.d.ts`),
    );
    for (const [name, declaration] of parseTemplateClasses(effectFiles)) classes.set(name, declaration);

    const usedEnums = new Set();
    const describe = (entries, dictionary) =>
        entries.map((entry) => {
            const template = resolveTemplate(entry.template, classes);
            for (const field of template.fields) if (field.enumName) usedEnums.add(field.enumName);
            const { label, category, translated } = labelFor(dictionary, entry.name);
            // Часть типов эффектов не имеет собственного шаблона: они работают
            // с «сырым» эффектом, а смысл им задаёт выбранная аура.
            const generic = entry.template === "SpellEffect";
            return {
                value: entry.value,
                name: entry.name,
                label,
                category,
                translated,
                generic,
                aura_capable: generic && /^(APPLY_AURA|APPLY_AREA_AURA_\w+|PERSISTENT_AREA_AURA)$/.test(entry.name),
                value_cell: template.value,
                has_target: template.hasTarget || generic,
                fields: generic ? [] : template.fields,
            };
        });

    const auras = describe(parseTransformEnum(join(paths.std, "Spell", "AuraType.d.ts")), AURA_RU);
    const effects = describe(parseTransformEnum(join(paths.std, "Spell", "SpellEffectType.d.ts")), EFFECT_RU);

    // Enum-ы, нужные формам: те, что встречаются в шаблонах, плюс базовые.
    for (const name of ["SchoolMask", "SpellImplicitTarget", "SpellEffectMechanic", "PowerTypeEnum", "DispelType", "StatMod", "ClassMask", "RaceMask"]) {
        usedEnums.add(name);
    }
    const enumCatalog = {};
    for (const name of usedEnums) enumCatalog[name] = describeEnum(name, enums);

    const attributeFile = join(paths.std, "Spell", "SpellAttributes.d.ts");
    const attributeBits = parseMaskBits(readTextSafe(attributeFile))
        .filter((name) => !/^UNK\d*$/.test(name))
        .map((name) => ({
            name,
            label: ATTRIBUTE_RU[name] ?? humanize(name),
            translated: Boolean(ATTRIBUTE_RU[name]),
        }));

    // Список классов предметов тоже берём из типов: так студия не предложит
    // несуществующий класс и код гарантированно компилируется.
    const itemClasses = [
        ...readTextSafe(join(paths.std, "Item", "ItemClass.d.ts")).matchAll(/get ([A-Z_0-9]+)\(\):\s*ItemClassEnumValue/g),
    ].map((match) => match[1]);

    cache = {
        generated: new Date().toISOString(),
        categories: CATEGORIES,
        itemClasses,
        auras: auras.sort(byLabel),
        effects: effects.sort(byLabel),
        enums: enumCatalog,
        attributes: attributeBits,
        stats: {
            declarationFiles: files.length,
            enums: enums.size,
            classes: classes.size,
            auras: auras.length,
            effects: effects.length,
        },
    };
    return cache;
}

function byLabel(left, right) {
    return left.label.localeCompare(right.label, "ru");
}

function readTextSafe(path) {
    try {
        return readFileSync(path, "utf8");
    } catch {
        return "";
    }
}

export function resetCatalog() {
    cache = null;
}
