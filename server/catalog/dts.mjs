// Разбор типов tswow (bin/scripts/wow/wotlk/std/**/*.d.ts).
//
// Зачем: вместо того чтобы вручную описывать 281 тип ауры, ~180 типов эффектов
// и их поля, студия читает их прямо из типизации tswow. Благодаря этому
// справочник всегда соответствует установленной версии tswow, а форма эффекта
// показывает ровно те поля, которые у этого эффекта существуют.
//
// Что извлекается:
//   * enum-ы            — export declare enum X { KEY = N }
//   * шаблоны эффектов  — export declare class Y extends Base { get Field(): Type }
//   * типы эффектов/аур — get NAME(): EnumValueTransform<SpellEffect, Шаблон>
//                         с комментарием /** Enum Value: N */

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/** Рекурсивный обход .d.ts файлов. */
export function collectDeclarationFiles(dir, found = []) {
    let entries;
    try {
        entries = readdirSync(dir);
    } catch {
        return found;
    }
    for (const entry of entries) {
        const path = join(dir, entry);
        let info;
        try {
            info = statSync(path);
        } catch {
            continue;
        }
        if (info.isDirectory()) collectDeclarationFiles(path, found);
        else if (entry.endsWith(".d.ts")) found.push(path);
    }
    return found;
}

const ENUM_HEADER = /export declare enum (\w+)\s*\{/g;
const ENUM_MEMBER = /^\s*(\w+)\s*=\s*(-?\d+)\s*,?\s*$/;

/**
 * Все enum-ы из набора файлов: SchoolMask, SpellImplicitTarget, StatMod и т.д.
 * @returns {Map<string, {name: string, file: string, values: {key: string, value: number}[]}>}
 */
export function parseEnums(files) {
    const enums = new Map();
    for (const file of files) {
        const text = readFileSync(file, "utf8");
        ENUM_HEADER.lastIndex = 0;
        let header;
        while ((header = ENUM_HEADER.exec(text)) !== null) {
            const name = header[1];
            const body = readBlock(text, header.index + header[0].length - 1);
            if (body === null) continue;
            const values = [];
            for (const line of body.split("\n")) {
                const member = ENUM_MEMBER.exec(line);
                if (member) values.push({ key: member[1], value: Number(member[2]) });
            }
            if (values.length > 0) enums.set(name, { name, file, values });
        }
    }
    return enums;
}

/** Читает тело { ... } начиная с позиции открывающей скобки. */
function readBlock(text, openIndex) {
    let depth = 0;
    for (let index = openIndex; index < text.length; index++) {
        const char = text[index];
        if (char === "{") depth++;
        else if (char === "}") {
            depth--;
            if (depth === 0) return text.slice(openIndex + 1, index);
        }
    }
    return null;
}

const CLASS_HEADER = /export declare class (\w+)(?:\s+extends\s+([\w.<>, ]+?))?\s*\{/g;
const GETTER = /^\s*get (\w+)\(\):\s*(.+?);\s*$/;

/**
 * Классы-шаблоны эффектов: имя, родитель и объявленные ячейки.
 * @returns {Map<string, {name: string, base: string, fields: object[]}>}
 */
export function parseTemplateClasses(files) {
    const classes = new Map();
    for (const file of files) {
        const text = readFileSync(file, "utf8");
        CLASS_HEADER.lastIndex = 0;
        let header;
        while ((header = CLASS_HEADER.exec(text)) !== null) {
            const name = header[1];
            const base = (header[2] ?? "").trim().replace(/<.*$/, "");
            const body = readBlock(text, header.index + header[0].length - 1);
            if (body === null) continue;
            const fields = [];
            for (const line of body.split("\n")) {
                const getter = GETTER.exec(line);
                if (!getter) continue;
                const field = describeCell(getter[1], getter[2]);
                if (field) fields.push(field);
            }
            // Один и тот же класс может встретиться в нескольких файлах — берём первый.
            if (!classes.has(name)) classes.set(name, { name, base, fields, file });
        }
    }
    return classes;
}

/** Определяет вид редактора по типу ячейки в типизации. */
function describeCell(name, type) {
    const clean = type.replace(/import\("[^"]*"\)\./g, "");

    let match = /^EnumCellWrite<[^,]+,\s*typeof (\w+)>$/.exec(clean);
    if (match) return { name, kind: "enum", enumName: match[1] };

    match = /^MaskCellWrite<[^,]+,\s*typeof (\w+)>$/.exec(clean);
    if (match) return { name, kind: "mask", enumName: match[1] };

    if (/^ShiftedNumberCell</.test(clean)) return { name, kind: "number" };
    if (/^PercentCell</.test(clean)) return { name, kind: "percent" };
    if (/^CellWrapper<number,/.test(clean)) return { name, kind: "number" };
    if (/^CellIndexWrapper<number,/.test(clean)) return { name, kind: "number" };
    if (/^CellWrapper<string,/.test(clean)) return { name, kind: "string" };
    if (/^CellWrapper<boolean,/.test(clean)) return { name, kind: "boolean" };
    if (/^SpellRadiusRef</.test(clean)) return { name, kind: "radius" };
    if (/^SpellTargetPosition</.test(clean)) return { name, kind: "position" };

    // Всё остальное (SelfRef, RefUnknown, вложенные системы) в форме не показываем,
    // но сохраняем как «неизвестное» — экспертный режим может это игнорировать.
    return { name, kind: "unsupported", type: clean };
}

const TRANSFORM_ENTRY =
    /\/\*\*\s*Enum Value:\s*(-?\d+)\s*\*\/\s*get (\w+)\(\):\s*(?:import\("[^"]*"\)\.)?EnumValueTransform<\s*\w+\s*,\s*(\w+)\s*>/g;

/**
 * Значения перечисления с трансформацией (AuraType, SpellEffectType).
 * @returns {{value: number, name: string, template: string}[]}
 */
export function parseTransformEnum(file) {
    const text = readFileSync(file, "utf8");
    const found = [];
    TRANSFORM_ENTRY.lastIndex = 0;
    let match;
    while ((match = TRANSFORM_ENTRY.exec(text)) !== null) {
        found.push({ value: Number(match[1]), name: match[2], template: match[3] });
    }
    return found;
}

// Базовые классы, задающие «основное значение» эффекта. Именно здесь скрыта
// классическая ошибка ручного написания датаскриптов: у процентных аур значение
// пишется в PercentBase, а не в PointsBase.
const VALUE_BASES = {
    PercentBase: { cell: "PercentBase", kind: "percent", label: "Величина, %" },
    PointsBase: { cell: "PointsBase", kind: "number", label: "Величина" },
    DamageBase: { cell: "DamageBase", kind: "number", label: "Урон" },
    DamageBasePct: { cell: "DamagePctBase", kind: "percent", label: "Урон, %" },
    HealBase: { cell: "HealBase", kind: "number", label: "Лечение" },
    HealBasePct: { cell: "HealPctBase", kind: "percent", label: "Лечение, %" },
    CountBase: { cell: "CountBase", kind: "number", label: "Количество" },
    PowerBase: { cell: "PowerBase", kind: "number", label: "Ресурс" },
    PowerBasePct: { cell: "PowerPctBase", kind: "percent", label: "Ресурс, %" },
    ManaBase: { cell: "ManaBase", kind: "number", label: "Мана" },
    ChanceBase: { cell: "ChanceBase", kind: "percent", label: "Шанс, %" },
};

const VALUE_SUFFIXES = ["DieSides", "PerLevel", "PerCombo", "PerLevelPct", "PerComboPct"];

// Поля, которые нужны редко и загромождают форму новичку.
const ADVANCED_FIELDS = new Set(["BonusMultiplier", "MultipleValue", "ChainAmplitude", "ChainTargets"]);

/**
 * Разворачивает цепочку наследования шаблона в готовое описание для формы.
 * @param {string} templateName
 * @param {Map<string, {name: string, base: string, fields: object[]}>} classes
 */
export function resolveTemplate(templateName, classes) {
    const chain = [];
    let current = templateName;
    const guard = new Set();
    while (current && classes.has(current) && !guard.has(current)) {
        guard.add(current);
        chain.push(current);
        current = classes.get(current).base;
    }

    let value = null;
    for (const className of chain) {
        if (VALUE_BASES[className]) {
            value = { ...VALUE_BASES[className] };
            break;
        }
    }

    const hasTarget = chain.includes("TargetBase") || chain.includes("PointsRoot");
    const seen = new Set();
    const fields = [];
    for (const className of chain) {
        for (const field of classes.get(className).fields) {
            if (seen.has(field.name)) continue;
            seen.add(field.name);
            if (field.kind === "unsupported" || field.kind === "position") continue;
            // Ячейки основного значения и его модификаторов обрабатываются отдельно.
            if (value && field.name === value.cell) continue;
            if (value && VALUE_SUFFIXES.some((suffix) => field.name === value.cell.replace(/Base$/, "") + suffix)) continue;
            if (VALUE_SUFFIXES.some((suffix) => field.name.endsWith(suffix))) continue;
            // Цели и радиус выведены в отдельный блок формы.
            if (field.name === "ImplicitTargetA" || field.name === "ImplicitTargetB" || field.name === "Radius") continue;
            fields.push({ ...field, advanced: ADVANCED_FIELDS.has(field.name) });
        }
    }

    return { name: templateName, chain, value, hasTarget, fields };
}
