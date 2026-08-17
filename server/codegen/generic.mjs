// Печать кода для любой сущности любого реестра по её описанию из типов tswow.
//
// Сущность хранит значения по путям: { "Name": {ru,en}, "Rewards.Item": 123,
// "Flags": ["A","B"] } и списки { "Spells": [{spell: 1, threshold: 2}] }.
// Код повторяет путь: `X.Rewards.Item.set(123)`.

import { constantName, quote } from "../../shared/model.mjs";
import { enumKey, Writer } from "./emit.mjs";
import { emitEffectInto } from "./spell.mjs";

function isEmpty(value) {
    if (value === undefined || value === null || value === "") return true;
    if (Array.isArray(value)) return value.length === 0;
    if (typeof value === "object") return Object.values(value).every(isEmpty);
    return false;
}

function locLines(target, value, writer) {
    if (!value || typeof value !== "object") return;
    if (value.ru) writer.line(`${target}.ruRU.set(${quote(value.ru)});`);
    if (value.en) writer.line(`${target}.enGB.set(${quote(value.en)});`);
}

/** Аргумент вызова по виду параметра. */
function argument(param, value) {
    switch (param.kind) {
        case "text":
            // Имя модуля всегда подставляется константой — так id остаются
            // в пространстве имён модуля.
            if (param.name === "mod" && (!value || value === "MODULE")) return "MODULE";
            return quote(value ?? "");
        case "bool":
            return value ? "true" : "false";
        case "loc":
            return `{ ruRU: ${quote(value?.ru ?? "")}, enGB: ${quote(value?.en ?? value?.ru ?? "")} }`;
        case "enum":
            return quote(value ?? "");
        case "mask":
            return `[${(Array.isArray(value) ? value : []).map((item) => quote(item)).join(", ")}]`;
        case "position": {
            const pos = value ?? {};
            return `{ map: ${Number(pos.map) || 0}, x: ${Number(pos.x) || 0}, y: ${Number(pos.y) || 0}, z: ${Number(pos.z) || 0}, o: ${Number(pos.o) || 0} }`;
        }
        default:
            return String(Number(value) || 0);
    }
}

/** Печать полей по описанию (рекурсивно для подструктур). */
function emitFields(writer, target, fields, values, lists, prefix, warnings) {
    for (const field of fields) {
        const path = prefix ? `${prefix}.${field.name}` : field.name;
        const call = `${target}.${path}`;
        if (field.kind === "struct") {
            emitFields(writer, target, field.fields ?? [], values, lists, path, warnings);
            continue;
        }
        if (field.kind === "list") {
            const rows = lists?.[path];
            if (!Array.isArray(rows) || rows.length === 0) continue;
            if (!field.supported) {
                warnings.push(`Список «${path}» пока не поддерживается конструктором — строки пропущены.`);
                continue;
            }
            for (const row of rows) {
                const args = [];
                for (const param of field.params) {
                    const value = row?.[param.name];
                    // Хвост из пропущенных необязательных аргументов не печатаем.
                    if (param.optional && isEmpty(value)) {
                        args.push(null);
                        continue;
                    }
                    args.push(argument(param, value));
                }
                while (args.length && args[args.length - 1] === null) args.pop();
                writer.line(`${call}.add(${args.map((arg) => arg ?? "undefined").join(", ")});`);
            }
            continue;
        }

        const value = values?.[path];
        if (isEmpty(value)) continue;
        switch (field.kind) {
            case "loc":
                locLines(call, value, writer);
                break;
            case "text":
                writer.line(`${call}.set(${quote(value)});`);
                break;
            case "bool":
                writer.line(`${call}.set(${value ? "true" : "false"});`);
                break;
            case "enum":
                if (enumKey(value, warnings, path)) writer.line(`${call}.${value}.set();`);
                break;
            case "mask":
                writer.line(`${call}.set([${(Array.isArray(value) ? value : [value]).map((item) => quote(item)).join(", ")}]);`);
                break;
            case "bitmask":
                for (const bit of Array.isArray(value) ? value : [value]) writer.line(`${call}.${bit}.set(true);`);
                break;
            case "duration":
                writer.line(`${call}.setAsMilliseconds(${Number(value) || 0});`);
                break;
            case "ref":
            case "number":
            case "percent":
            case "money":
            case "rawmask":
            default:
                writer.line(`${call}.set(${Number(value) || 0});`);
        }
    }
}

/**
 * @param {object} ir {registry, id, parent, createExtra: {name: value}, values, lists, comment}
 * @param {object} registry описание из каталога сущностей
 */
export function emitGeneric(ir, registry, warnings = [], catalog) {
    const writer = new Writer();
    const variable = constantName(registry.name.replace(/[^A-Za-z0-9]+/g, "_").toUpperCase(), ir.id);

    // ── Режим «изменить существующее»: запись загружается, а не создаётся ───
    if (ir.mode === "modify") {
        const target = Number(ir.target) || 0;
        writer.banner(ir.label || ir.id, `${registry.label} — изменение существующей записи №${target}`);
        if (!target) warnings.push(`«${ir.label || ir.id}»: не указан номер изменяемой записи.`);
        writer.line("// Меняются только перечисленные ниже поля; всё остальное у записи остаётся как было.");
        writer.line(`export const ${variable} = ${registry.path}.load(${target});`);
        writer.blank();
        emitFields(writer, variable, registry.fields, ir.values ?? {}, ir.lists ?? {}, "", warnings);
        for (const override of ir.effectOverrides ?? []) emitEffectInto(writer, variable, override, catalog, warnings);
        return { variable, code: writer.text(), imports: ["std"] };
    }

    writer.banner(ir.label || ir.id, `${registry.label}${ir.comment ? ` — ${ir.comment}` : ""}`);

    const args = [];
    if (registry.createKind === "static") args.push("MODULE", quote(ir.id));
    // Дополнительные аргументы create() идут в объявленном порядке; пропущенные
    // необязательные в конце отбрасываются, в середине — заменяются undefined.
    const extras = registry.createExtra ?? [];
    const extraArgs = extras.map((param) => {
        const value = ir.createExtra?.[param.name];
        if (param.optional && isEmpty(value)) return null;
        if (param.kind === "bool") return value ? "true" : "false";
        if (param.kind === "number") return String(Number(value) || 0);
        return quote(value ?? "");
    });
    // parent у стандартных реестров стоит третьим — до особых аргументов его нет.
    if (registry.hasParent && extras.length === 0) {
        if (Number(ir.parent) > 0) args.push(String(Number(ir.parent)));
    } else {
        while (extraArgs.length && extraArgs[extraArgs.length - 1] === null) extraArgs.pop();
        args.push(...extraArgs.map((arg) => arg ?? "undefined"));
    }
    writer.line(`export const ${variable} = ${registry.path}.create(${args.join(", ")});`);
    writer.blank();

    emitFields(writer, variable, registry.fields, ir.values ?? {}, ir.lists ?? {}, "", warnings);
    return { variable, code: writer.text(), imports: ["std"] };
}
