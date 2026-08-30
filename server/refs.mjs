// Schema-driven local-reference graph and transactional entity rename.
//
// Writable reference paths come from the active recipe (or the runtime Generic
// registry schema). A raw `{local,id}` outside those paths blocks graph changes:
// it is never guessed at and never silently rewritten.

import * as nodeFs from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, relative, resolve, sep } from "node:path";
import { BEHAVIOR_ACTIONS, BEHAVIOR_EVENTS } from "../shared/behaviors.mjs";
import { FIELD_META } from "../shared/effect-help.mjs";
import { locText } from "../shared/locales.mjs";
import { isLocalRef, KINDS, slugify } from "../shared/model.mjs";
import { CRITERIA_TYPES } from "../shared/recipes/achievement.mjs";
import { KIND_RECIPES } from "../shared/recipes/index.mjs";
import { prepareAddonRename, retargetLogicSource } from "./addon.mjs";
import { acquireProcessLock, releaseProcessLock, writeFileAtomic } from "./atomic.mjs";
import { buildEntityCatalog } from "./catalog/entities.mjs";
import { loadConfig } from "./config.mjs";
import { modulePath } from "./project.mjs";

const KIND_FOLDERS = { addon: "ui" };
const CONTENT_LOCK = ".studio-content.lock";
const ADDON_LOCK = ".studio-ui.lock";
const TRANSACTION_DIRECTORY = ".studio-rename-transaction";
const BATCH_TRANSACTION_DIRECTORY = ".studio-batch-transaction";
const TRANSACTION_JOURNAL = "journal.json";
const TRANSACTION_KIND = "entity-rename";
const TRANSACTION_VERSION = 1;
const DIRECT_REFERENCE_TYPES = new Set([
    "spell", "item", "creature", "gameobject", "quest", "profession",
    "achievement", "classkit", "world", "addon", "generic",
]);
const GENERIC_REF_KINDS = {
    Spell: "spell",
    ItemTemplate: "item",
    CreatureTemplate: "creature",
    GameObjectTemplate: "gameobject",
    Achievement: "achievement",
    SkillLine: "profession",
};

const kindFolder = (kind) => KIND_FOLDERS[kind] ?? kind;
const pointerSegment = (value) => String(value).replace(/~/g, "~0").replace(/\//g, "~1");
const jsonPointer = (path) => (path.length ? `/${path.map(pointerSegment).join("/")}` : "");
const pathKey = (path) => JSON.stringify(path);
const cloneJson = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

function legacyPath(path) {
    return path.reduce((text, step) => (typeof step === "number" ? `${text}[${step}]` : text ? `${text}.${step}` : String(step)), "");
}

function labelOf(entity) {
    return locText(entity?.name, loadConfig().primaryLocale) || entity?.id || "";
}

function getAt(value, path) {
    let current = value;
    for (const step of path) {
        if (current === null || typeof current !== "object") return undefined;
        current = current[step];
    }
    return current;
}

function setAt(value, path, replacement) {
    let current = value;
    for (let index = 0; index < path.length - 1; index += 1) {
        current = current?.[path[index]];
        if (current === null || typeof current !== "object") return false;
    }
    if (!path.length || current === null || typeof current !== "object") return false;
    current[path[path.length - 1]] = replacement;
    return true;
}

function referenceIssue(code, entity, path, message, extra = {}) {
    const pointer = jsonPointer(path);
    return {
        code,
        severity: "blocker",
        source: "references",
        entity: { kind: entity?.kind ?? "", id: entity?.id ?? "", label: labelOf(entity) },
        path: pointer,
        pointer,
        segments: [...path],
        message,
        ...extra,
    };
}

function indexIncomplete(diagnostics) {
    const error = new Error("Локальные ссылки модуля нельзя безопасно проиндексировать.");
    error.code = "REFERENCE_INDEX_INCOMPLETE";
    error.status = 409;
    error.details = { code: error.code, diagnostics };
    return error;
}

function oneEffectReferenceSlots(effect, path, add) {
    add([...path, "triggerSpell"], "spell");
    for (const key of Object.keys(effect?.fields ?? {})) {
        const kind = FIELD_META[key]?.kind;
        if (Object.hasOwn(KINDS, kind)) add([...path, "fields", key], kind);
    }
}

/** Enumerate reference slots declared by one recipe field. */
function fieldReferenceSlots(field, value, path, add) {
    if (DIRECT_REFERENCE_TYPES.has(field?.type)) {
        add(path, field.type);
        return;
    }
    if (field?.type === "localOrNumber" && Object.hasOwn(KINDS, field.localKind)) {
        add(path, field.localKind);
        return;
    }

    const rows = Array.isArray(value) ? value : [];
    const rowSlot = (key, kind) => rows.forEach((_row, index) => add([...path, index, key], kind));
    switch (field?.type) {
        case "itemList":
        case "lootList":
        case "gearList":
            rowSlot("item", "item");
            return;
        case "vendorGoods":
            rowSlot("item", "item");
            rowSlot("token", "item");
            return;
        case "questTargets":
            rowSlot("id", "creature");
            return;
        case "spellList":
        case "trainerSpells":
        case "itemSpells":
        case "talents":
            rowSlot("spell", "spell");
            return;
        case "learnBlock":
            add([...path, "trainer"], "creature");
            return;
        case "criteria":
            rows.forEach((_criterion, index) => {
                const union = new Map();
                for (const descriptor of CRITERIA_TYPES) {
                    for (const param of descriptor.params ?? []) {
                        if (Object.hasOwn(KINDS, param.kind) && !union.has(param.name)) union.set(param.name, param.kind);
                    }
                }
                for (const [name, kind] of union) add([...path, index, "params", name], kind);
            });
            return;
        case "behaviors":
            rows.forEach((_rule, index) => {
                const descriptors = [...BEHAVIOR_EVENTS, ...BEHAVIOR_ACTIONS];
                const seen = new Map();
                for (const descriptor of descriptors) {
                    for (const param of descriptor?.params ?? []) {
                        if (!Object.hasOwn(KINDS, param.kind)) continue;
                        if (!seen.has(param.name)) seen.set(param.name, param.kind);
                    }
                }
                for (const [name, kind] of seen) add([...path, index, "params", name], kind);
            });
            return;
        case "gossipOptions":
            rows.forEach((_option, index) => {
                add([...path, index, "quest"], "quest");
                add([...path, index, "spell"], "spell");
                add([...path, index, "item"], "item");
            });
            return;
        case "effects":
            rows.forEach((effect, index) => oneEffectReferenceSlots(effect, [...path, index], add));
            return;
        default:
            return;
    }
}

function flattenGenericFields(fields, prefix = "", visit) {
    for (const field of fields ?? []) {
        const path = prefix ? `${prefix}.${field.name}` : field.name;
        if (field.kind === "struct") flattenGenericFields(field.fields, path, visit);
        else visit(field, path);
    }
}

function genericReferenceSlots(entity, registry, add) {
    if (!registry) return;
    flattenGenericFields(registry.fields, "", (field, dotted) => {
        if (field.kind === "ref" && GENERIC_REF_KINDS[field.target]) {
            add(["params", "values", dotted], GENERIC_REF_KINDS[field.target]);
        }
        if (field.kind === "list") {
            const rows = Array.isArray(entity?.params?.lists?.[dotted]) ? entity.params.lists[dotted] : [];
            rows.forEach((_row, index) => {
                for (const param of field.params ?? []) {
                    const kind = param.kind === "ref" ? GENERIC_REF_KINDS[param.target] : null;
                    if (kind) add(["params", "lists", dotted, index, param.name], kind);
                }
            });
        }
    });
    for (const param of registry.createExtra ?? []) {
        const kind = param.kind === "ref" ? GENERIC_REF_KINDS[param.target] : null;
        if (kind) add(["params", "createExtra", param.name], kind);
    }
    if (registry.name === "Spells") {
        const overrides = Array.isArray(entity?.params?.effectOverrides) ? entity.params.effectOverrides : [];
        overrides.forEach((override, index) => {
            if (override?.effect && typeof override.effect === "object") oneEffectReferenceSlots(override.effect, ["params", "effectOverrides", index, "effect"], add);
        });
    }
}

function addonReferenceSlots(entity, add) {
    const walk = (widget, path) => {
        if (!widget || typeof widget !== "object") return;
        if (widget.type === "ItemButton") {
            add([...path, "itemId"], "item");
            add([...path, "spellId"], "spell");
        }
        const children = Array.isArray(widget.children) ? widget.children : [];
        children.forEach((child, index) => walk(child, [...path, "children", index]));
    };
    walk(entity?.params?.screen, ["params", "screen"]);
}

function declaredReferenceSlots(entity, registry = null) {
    const slots = [];
    const seen = new Map();
    const add = (path, kind) => {
        if (!Object.hasOwn(KINDS, kind)) return;
        const key = pathKey(path);
        if (seen.has(key)) return;
        seen.set(key, kind);
        slots.push({ path, kind });
    };

    const group = KIND_RECIPES[entity?.kind];
    if (group) {
        const recipe = group.recipes.find((entry) => entry.id === entity.recipe) ?? group.recipes[0];
        for (const field of group.common ?? []) fieldReferenceSlots(field, entity?.[field.name], [field.name], add);
        for (const field of recipe?.fields ?? []) fieldReferenceSlots(field, entity?.params?.[field.name], ["params", field.name], add);
        // Older/current-on-disk kill quests used `params.targets[].creature`.
        // Keep that explicit legacy schema alongside the active `params.target`
        // recipe field so graph rewrites remain complete without a raw fallback.
        if (entity?.kind === "quest" && Array.isArray(entity?.params?.targets)) {
            entity.params.targets.forEach((_target, index) => add(["params", "targets", index, "creature"], "creature"));
        }
        if (entity?.kind === "creature" && entity?.params && Object.hasOwn(entity.params, "parent")) {
            add(["params", "parent"], "creature");
        }
    } else if (entity?.kind === "generic") {
        genericReferenceSlots(entity, registry, add);
    } else if (entity?.kind === "addon") {
        addonReferenceSlots(entity, add);
    }
    return slots;
}

function rawLocalReferences(value) {
    const found = [];
    const pending = [{ value, path: [] }];
    while (pending.length) {
        const current = pending.pop();
        if (current.value === null || typeof current.value !== "object") continue;
        if (isLocalRef(current.value)) {
            found.push(current);
            continue;
        }
        const entries = Array.isArray(current.value) ? current.value.map((entry, index) => [index, entry]) : Object.entries(current.value);
        for (let index = entries.length - 1; index >= 0; index -= 1) {
            const [key, entry] = entries[index];
            pending.push({ value: entry, path: [...current.path, key] });
        }
    }
    return found;
}

/** Pure schema index for one entity. */
export function indexEntityLocalReferences(entity, { registry = null } = {}) {
    if (entity?.broken) {
        return { references: [], diagnostics: [referenceIssue("BROKEN_ENTITY_JSON", entity, [], entity.error || "JSON записи не читается.")] };
    }
    const source = { kind: entity?.kind ?? "", id: slugify(entity?.id ?? ""), label: labelOf(entity) };
    const diagnostics = [];
    const references = [];
    const declared = declaredReferenceSlots(entity, registry);
    const declaredByPath = new Map(declared.map((slot) => [pathKey(slot.path), slot]));

    for (const slot of declared) {
        const value = getAt(entity, slot.path);
        if (!isLocalRef(value)) continue;
        if (!Object.hasOwn(KINDS, String(value.local))) {
            diagnostics.push(referenceIssue("INVALID_LOCAL_REF_KIND", entity, slot.path, `Неизвестный тип локальной ссылки: ${value.local}.`, { expectedKind: slot.kind }));
            continue;
        }
        if (String(value.local) !== slot.kind) {
            diagnostics.push(referenceIssue("LOCAL_REF_KIND_MISMATCH", entity, slot.path, `Поле ожидает ссылку ${slot.kind}, но содержит ${value.local}.`, { expectedKind: slot.kind, actualKind: String(value.local) }));
            continue;
        }
        const id = slugify(value.id);
        references.push({
            source,
            target: { kind: slot.kind, id },
            path: [...slot.path],
            pointer: jsonPointer(slot.path),
            value: cloneJson(value),
        });
    }

    for (const raw of rawLocalReferences(entity)) {
        if (declaredByPath.has(pathKey(raw.path))) continue;
        diagnostics.push(referenceIssue("UNSCHEMATIZED_LOCAL_REF", entity, raw.path,
            "Объект похож на локальную ссылку, но его путь не объявлен активной схемой записи.",
            { value: cloneJson(raw.value) }));
    }
    return { references, diagnostics };
}

const contentDirectory = (moduleName) => join(modulePath(moduleName), "content");

function entityDirectories(moduleName, kind) {
    const current = join(contentDirectory(moduleName), kindFolder(kind));
    if (kind !== "addon") return [current];
    const legacy = join(contentDirectory(moduleName), "addon");
    return current === legacy ? [current] : [current, legacy];
}

const relativeModulePath = (root, file) => relative(root, file).split(sep).join("/");

function inventoryIssue(code, kind, id, file, message, extra = {}) {
    return { code, severity: "blocker", source: "references", entity: { kind, id, label: id }, path: "", pointer: "", segments: [], file, message, ...extra };
}

/** Read every entity JSON without invoking project migration. */
function readEntityInventory(moduleName) {
    const root = modulePath(moduleName);
    const records = [];
    const files = [];
    const directoryStates = new Map();
    const diagnostics = [];
    const keys = new Map();

    for (const folderKind of Object.keys(KINDS)) {
        for (const directory of entityDirectories(moduleName, folderKind)) {
            const directoryPath = relativeModulePath(root, directory);
            if (!nodeFs.existsSync(directory)) {
                directoryStates.set(directoryPath.toLowerCase(), { path: directoryPath, exists: false, type: "missing" });
                continue;
            }
            let directoryInfo;
            try { directoryInfo = nodeFs.lstatSync(directory); }
            catch (error) {
                diagnostics.push(inventoryIssue("ENTITY_DIRECTORY_UNREADABLE", folderKind, "", directoryPath, `Не удалось проверить папку записей: ${error.message}`));
                continue;
            }
            directoryStates.set(directoryPath.toLowerCase(), { path: directoryPath, exists: true, type: directoryInfo.isDirectory() && !directoryInfo.isSymbolicLink() ? "directory" : "ambiguous" });
            if (directoryInfo.isSymbolicLink() || !directoryInfo.isDirectory()) {
                diagnostics.push(inventoryIssue("AMBIGUOUS_ENTITY_DIRECTORY", folderKind, "", directoryPath, "Папка записей должна быть обычным каталогом, не файлом или ссылкой."));
                continue;
            }
            let names;
            try { names = nodeFs.readdirSync(directory).filter((name) => name.toLowerCase().endsWith(".json")).sort((a, b) => a.localeCompare(b, "en")); }
            catch (error) {
                diagnostics.push(inventoryIssue("ENTITY_DIRECTORY_UNREADABLE", folderKind, "", directoryPath, `Не удалось прочитать папку записей: ${error.message}`));
                continue;
            }
            for (const name of names) {
                const file = join(directory, name);
                let info;
                try { info = nodeFs.lstatSync(file); }
                catch (error) {
                    diagnostics.push(inventoryIssue("ENTITY_FILE_UNREADABLE", folderKind, name.replace(/\.json$/i, ""), relativeModulePath(root, file), `Не удалось проверить файл записи: ${error.message}`));
                    continue;
                }
                if (info.isSymbolicLink() || !info.isFile()) {
                    diagnostics.push(inventoryIssue("AMBIGUOUS_ENTITY_FILE", folderKind, name.replace(/\.json$/i, ""), relativeModulePath(root, file), "JSON записи должен быть обычным файлом, не каталогом или ссылкой."));
                    continue;
                }
                let bytes;
                try { bytes = nodeFs.readFileSync(file); }
                catch (error) {
                    diagnostics.push(inventoryIssue("ENTITY_FILE_UNREADABLE", folderKind, name.replace(/\.json$/i, ""), relativeModulePath(root, file), `Не удалось прочитать файл записи: ${error.message}`));
                    continue;
                }
                files.push({ path: relativeModulePath(root, file), bytes });
                let entity;
                try { entity = JSON.parse(bytes.toString("utf8")); }
                catch (error) {
                    diagnostics.push(inventoryIssue("BROKEN_ENTITY_JSON", folderKind, name.replace(/\.json$/i, ""), relativeModulePath(root, file), `JSON записи не читается: ${error.message}`));
                    continue;
                }
                // Foreign JSON such as endpoint tsconfig.json is not an entity.
                if (!entity || typeof entity !== "object" || typeof entity.kind !== "string" || !entity.id) continue;
                if (!Object.hasOwn(KINDS, entity.kind)) {
                    diagnostics.push(inventoryIssue("UNKNOWN_ENTITY_KIND", entity.kind, String(entity.id), relativeModulePath(root, file), `Неизвестный тип записи: ${entity.kind}.`));
                    continue;
                }
                if (entity.kind !== folderKind) {
                    diagnostics.push(inventoryIssue("ENTITY_FOLDER_KIND_MISMATCH", entity.kind, String(entity.id), relativeModulePath(root, file), `Запись ${entity.kind} лежит в папке ${folderKind}.`));
                    continue;
                }
                const id = slugify(entity.id);
                const fileId = name.replace(/\.json$/i, "");
                if (fileId !== id) {
                    diagnostics.push(inventoryIssue("ENTITY_FILENAME_ID_MISMATCH", entity.kind, id, relativeModulePath(root, file), `Имя файла ${fileId} не совпадает с идентификатором записи ${id}.`, { fileId }));
                    continue;
                }
                const key = `${entity.kind}/${id}`;
                const folded = key.toLowerCase();
                if (keys.has(folded)) {
                    diagnostics.push(inventoryIssue("DUPLICATE_ENTITY_ID", entity.kind, id, relativeModulePath(root, file), `Идентификатор ${key} встречается в нескольких файлах.`, { otherFile: relativeModulePath(root, keys.get(folded).file) }));
                    continue;
                }
                const record = { key, kind: entity.kind, id, entity, file, bytes };
                keys.set(folded, record);
                records.push(record);
            }
        }
    }
    files.sort((left, right) => left.path.localeCompare(right.path, "en"));
    records.sort((left, right) => left.key.localeCompare(right.key, "en"));
    return { root, records, files, directories: [...directoryStates.values()].sort((left, right) => left.path.localeCompare(right.path, "en")), diagnostics };
}

function genericRegistryMap(records) {
    if (!records.some((record) => record.kind === "generic")) return new Map();
    try {
        const catalog = buildEntityCatalog();
        return new Map((catalog.registries ?? []).map((registry) => [registry.name, registry]));
    } catch (error) {
        const message = `Схема generic-реестров недоступна: ${error.message}`;
        const wrapped = new Error(message);
        wrapped.code = "REFERENCE_SCHEMA_UNAVAILABLE";
        wrapped.status = 409;
        wrapped.details = { code: wrapped.code, diagnostics: [{ code: wrapped.code, severity: "blocker", source: "references", entity: null, message, path: "", pointer: "", segments: [] }] };
        throw wrapped;
    }
}

/** Complete module graph; `overrides` indexes a prospective draft without changing source bytes. */
export function buildLocalReferenceIndex(moduleName, { overrides = new Map() } = {}) {
    const inventory = readEntityInventory(moduleName);
    if (inventory.diagnostics.length) throw indexIncomplete(inventory.diagnostics);
    const registries = genericRegistryMap(inventory.records);
    const references = [];
    const diagnostics = [];
    const records = inventory.records.map((record) => {
        const entity = overrides.get(record.key) ?? record.entity;
        const registry = entity.kind === "generic" ? registries.get(entity.registry) ?? null : null;
        const indexed = indexEntityLocalReferences(entity, { registry });
        // An override represents the same source file/entity until commit. Keep
        // its source identity at the stored ID so self refs group into the target
        // write rather than a fictitious second entity at the prospective ID.
        references.push(...indexed.references.map((reference) => ({
            ...reference,
            source: { kind: record.kind, id: record.id, label: labelOf(entity) },
        })));
        diagnostics.push(...indexed.diagnostics);
        return { ...record, indexedEntity: entity };
    });
    if (diagnostics.length) throw indexIncomplete(diagnostics);
    references.sort((left, right) => `${left.source.kind}/${left.source.id}${left.pointer}`.localeCompare(`${right.source.kind}/${right.source.id}${right.pointer}`, "en"));
    return { records, references, inventory: { root: inventory.root, files: inventory.files, directories: inventory.directories } };
}

function recordByKey(index, kind, id) {
    const wanted = `${kind}/${slugify(id)}`.toLowerCase();
    return index.records.find((record) => record.key.toLowerCase() === wanted);
}

function notFound(kind, id) {
    const error = new Error(`Запись ${kind}/${id} не найдена.`);
    error.code = "ENTITY_NOT_FOUND";
    error.status = 404;
    error.details = { code: error.code, kind, id };
    return error;
}

function impactReference(reference, beforeId, afterId = beforeId, op = "reference") {
    return {
        op,
        source: { ...reference.source },
        target: { kind: reference.target.kind, id: beforeId },
        path: [...reference.path],
        pointer: reference.pointer,
        before: cloneJson(reference.value),
        after: op === "reference" ? null : { ...cloneJson(reference.value), id: afterId },
    };
}

const uniqueSourceCount = (references) => new Set(references.map((item) => `${item.source.kind}/${item.source.id}`)).size;

function generatedSpellIds(entity, id = slugify(entity?.id ?? "")) {
    const ids = [id];
    if (entity?.kind !== "spell") return ids;
    const ranks = (Array.isArray(entity.ranks) ? entity.ranks : []).filter((rank) => {
        if (!rank) return false;
        return (Number.isFinite(Number(rank.scale)) ? Number(rank.scale) : 100) > 0;
    });
    ranks.forEach((_rank, index) => ids.push(slugify(`${id}-rank-${index + 1}`)));
    return ids;
}

function whereMappings(record) {
    return new Set(generatedSpellIds(record.entity, record.id).map((id) => `${record.kind}/${id}`.toLowerCase()));
}

const pendingTransactionDirectory = (moduleName) => join(contentDirectory(moduleName), TRANSACTION_DIRECTORY);
const pendingBatchTransactionDirectory = (moduleName) => join(contentDirectory(moduleName), BATCH_TRANSACTION_DIRECTORY);

function assertNoPendingBatchTransaction(moduleName) {
    const directory = pendingBatchTransactionDirectory(moduleName);
    if (!nodeFs.existsSync(directory)) return;
    const error = new Error("Найдена незавершённая batch-транзакция.");
    error.code = "BATCH_RECOVERY_REQUIRED";
    error.status = 409;
    error.details = { code: error.code, transaction: relativeModulePath(modulePath(moduleName), directory) };
    throw error;
}

function assertNoPendingTransaction(moduleName) {
    const directory = pendingTransactionDirectory(moduleName);
    if (!nodeFs.existsSync(directory)) return;
    const error = new Error("В модуле осталась незавершённая транзакция переименования; сначала требуется recovery.");
    error.code = "RENAME_RECOVERY_REQUIRED";
    error.status = 409;
    error.details = { code: error.code, transaction: relativeModulePath(modulePath(moduleName), directory) };
    throw error;
}

export function whereUsed(moduleName, kind, id) {
    if (!Object.hasOwn(KINDS, kind)) throw notFound(kind, id);
    assertNoPendingTransaction(moduleName);
    const index = buildLocalReferenceIndex(moduleName);
    const target = recordByKey(index, kind, id);
    if (!target) throw notFound(kind, id);
    const mappings = whereMappings(target);
    const references = index.references
        .filter((reference) => mappings.has(`${reference.target.kind}/${reference.target.id}`.toLowerCase()))
        .map((reference) => impactReference(reference, reference.target.id));
    return { target: { kind: target.kind, id: target.id, label: labelOf(target.entity) }, references, totals: { references: references.length, entities: uniqueSourceCount(references) } };
}

/** Legacy deletion API: self references are intentionally not dependents. */
export function dependentsOf(moduleName, kind, id) {
    if (!Object.hasOwn(KINDS, kind) || !String(id ?? "")) return [];
    assertNoPendingTransaction(moduleName);
    const index = buildLocalReferenceIndex(moduleName);
    const target = recordByKey(index, kind, id);
    const mappings = target ? whereMappings(target) : new Map([[`${kind}/${slugify(id)}`.toLowerCase(), slugify(id)]]);
    return index.references
        .filter((reference) => mappings.has(`${reference.target.kind}/${reference.target.id}`.toLowerCase()))
        .map((reference) => impactReference(reference, reference.target.id))
        .filter((reference) => !(reference.source.kind === kind && reference.source.id === slugify(id)))
        .map((reference) => ({ kind: reference.source.kind, id: reference.source.id, label: reference.source.label, name: {}, path: legacyPath(reference.path), pointer: reference.pointer }));
}

/** Schema-safe legacy forced-delete rewrite. */
export function stripRefs(entity, kind, id) {
    const copy = cloneJson(entity);
    let registry = null;
    if (copy?.kind === "generic") registry = genericRegistryMap([{ kind: "generic" }]).get(copy.registry) ?? null;
    const indexed = indexEntityLocalReferences(copy, { registry });
    if (indexed.diagnostics.length) throw indexIncomplete(indexed.diagnostics);
    const wanted = slugify(id);
    let replaced = 0;
    for (const reference of indexed.references) {
        const rankPrefix = `${wanted}-rank-`;
        const isSpellRank = kind === "spell" && reference.target.kind === kind && reference.target.id.startsWith(rankPrefix) && /^\d+$/.test(reference.target.id.slice(rankPrefix.length));
        if (reference.target.kind !== kind || (reference.target.id !== wanted && !isSpellRank)) continue;
        if (setAt(copy, reference.path, 0)) replaced += 1;
    }
    return { entity: copy, replaced };
}

function cleanDraft(draft, kind, id) {
    if (!draft || typeof draft !== "object") {
        const error = new Error("Для preview переименования нужна полная запись.");
        error.code = "RENAME_ENTITY_REQUIRED";
        error.status = 400;
        error.details = { code: error.code };
        throw error;
    }
    if (draft.kind !== kind || slugify(draft.id) !== id) {
        const error = new Error("Draft не соответствует виду или новому идентификатору переименования.");
        error.code = "RENAME_ENTITY_MISMATCH";
        error.status = 409;
        error.details = { code: error.code, expected: { kind, id }, actual: { kind: draft.kind, id: draft.id } };
        throw error;
    }
    const copy = cloneJson(draft);
    copy.kind = kind;
    copy.id = id;
    delete copy.previousId;
    delete copy.renamedFrom;
    delete copy.movedFrom;
    delete copy.updated;
    return copy;
}

function collisionError(code, message, details) {
    const error = new Error(message);
    error.code = code;
    error.status = 409;
    error.details = { code, ...(details ?? {}) };
    return error;
}

function listFilesRecursive(directory, root = directory, found = []) {
    if (!nodeFs.existsSync(directory)) return found;
    let directoryInfo;
    try { directoryInfo = nodeFs.lstatSync(directory); }
    catch (error) { throw collisionError("RENAME_PATH_UNREADABLE", `Не удалось проверить каталог ${directory}: ${error.message}`, { file: directory }); }
    if (directoryInfo.isSymbolicLink() || !directoryInfo.isDirectory()) {
        throw collisionError("RENAME_PATH_NOT_DIRECTORY", `Ожидался обычный каталог: ${directory}`, { file: directory });
    }
    let names;
    try { names = nodeFs.readdirSync(directory).sort((left, right) => left.localeCompare(right, "en")); }
    catch (error) { throw collisionError("RENAME_PATH_UNREADABLE", `Не удалось прочитать каталог ${directory}: ${error.message}`, { file: directory }); }
    for (const name of names) {
        const file = join(directory, name);
        let info;
        try { info = nodeFs.lstatSync(file); }
        catch (error) { throw collisionError("RENAME_PATH_UNREADABLE", `Не удалось проверить ${file}: ${error.message}`, { file }); }
        if (info.isSymbolicLink()) throw collisionError("RENAME_PATH_AMBIGUOUS", `Символическая ссылка не допускается в rename transaction: ${file}`, { file });
        if (info.isDirectory()) listFilesRecursive(file, root, found);
        else if (info.isFile()) {
            try { found.push({ name: relative(root, file).split(sep).join("/"), file, bytes: nodeFs.readFileSync(file) }); }
            catch (error) { throw collisionError("RENAME_PATH_UNREADABLE", `Не удалось прочитать ${file}: ${error.message}`, { file }); }
        } else throw collisionError("RENAME_PATH_AMBIGUOUS", `Необычный тип файла не допускается в rename transaction: ${file}`, { file });
    }
    return found;
}

function listDirectoriesRecursive(directory, root = directory, found = []) {
    if (!nodeFs.existsSync(directory)) return found;
    const info = nodeFs.lstatSync(directory);
    if (info.isSymbolicLink() || !info.isDirectory()) throw collisionError("RENAME_PATH_NOT_DIRECTORY", `Ожидался обычный каталог: ${directory}`, { file: directory });
    found.push({ name: relative(root, directory).split(sep).join("/"), directory });
    let names;
    try { names = nodeFs.readdirSync(directory).sort((left, right) => left.localeCompare(right, "en")); }
    catch (error) { throw collisionError("RENAME_PATH_UNREADABLE", `Не удалось прочитать каталог ${directory}: ${error.message}`, { file: directory }); }
    for (const name of names) {
        const child = join(directory, name);
        const childInfo = nodeFs.lstatSync(child);
        if (childInfo.isSymbolicLink()) throw collisionError("RENAME_PATH_AMBIGUOUS", `Символическая ссылка не допускается в rename transaction: ${child}`, { file: child });
        if (childInfo.isDirectory()) listDirectoriesRecursive(child, root, found);
        else if (!childInfo.isFile()) throw collisionError("RENAME_PATH_AMBIGUOUS", `Необычный тип пути не допускается в rename transaction: ${child}`, { file: child });
    }
    return found;
}

const historyDirectory = (moduleName, kind, id) => join(contentDirectory(moduleName), ".history", kindFolder(kind), slugify(id));

function renameMappings(stored, prospective, fromId, toId, index) {
    const before = generatedSpellIds(stored, fromId);
    const after = generatedSpellIds(prospective, toId);
    const mappings = new Map();
    before.forEach((id, ordinal) => {
        if (after[ordinal]) mappings.set(`${stored.kind}/${id}`.toLowerCase(), after[ordinal]);
    });
    const removed = new Set(before.slice(after.length).map((id) => `${stored.kind}/${id}`.toLowerCase()));
    const referencedRemoved = index.references
        .filter((reference) => removed.has(`${reference.target.kind}/${reference.target.id}`.toLowerCase()))
        .map((reference) => ({ source: reference.source, pointer: reference.pointer, target: reference.target }));
    if (referencedRemoved.length) {
        const error = new Error("Draft удаляет ранг заклинания, на который ссылается запись модуля.");
        error.code = "RENAME_RANK_STRUCTURE_CHANGED";
        error.status = 409;
        error.details = { code: error.code, before, after, references: referencedRemoved };
        throw error;
    }
    return mappings;
}

function referencesForMappings(index, mappings) {
    return index.references
        .map((reference) => {
            const after = mappings.get(`${reference.target.kind}/${reference.target.id}`.toLowerCase());
            return after ? impactReference(reference, reference.target.id, after, "rewrite-ref") : null;
        })
        .filter(Boolean);
}

function preflightRenameCollisions(index, target, prospective, toId) {
    const recordCollision = index.records.find((record) => record.kind === target.kind && record.id.toLowerCase() === toId.toLowerCase() && record.key !== target.key);
    if (recordCollision) {
        throw collisionError("RENAME_DESTINATION_EXISTS", `Запись ${prospective.kind}/${toId} уже существует.`, { entity: { kind: recordCollision.kind, id: recordCollision.id }, file: relativeModulePath(index.inventory.root, recordCollision.file) });
    }
    // A legacy addon source is read in-place during preview, but commit always
    // publishes the renamed entity into canonical content/ui.
    const destination = join(index.inventory.root, "content", kindFolder(target.kind), `${toId}.json`);
    const destinationRelative = relativeModulePath(index.inventory.root, destination).toLowerCase();
    const sourceRelative = relativeModulePath(index.inventory.root, target.file).toLowerCase();
    for (const file of index.inventory.files) {
        if (file.path.toLowerCase() === destinationRelative && file.path.toLowerCase() !== sourceRelative) {
            throw collisionError("RENAME_DESTINATION_EXISTS", `Файл для ${prospective.kind}/${toId} уже существует.`, { file: file.path });
        }
    }
    const destinationHistory = join(index.inventory.root, "content", ".history", kindFolder(target.kind), toId);
    if (nodeFs.existsSync(destinationHistory)) {
        throw collisionError("RENAME_HISTORY_DESTINATION_EXISTS", `История для нового идентификатора ${toId} уже существует.`, { directory: relativeModulePath(index.inventory.root, destinationHistory) });
    }
    const destinationParent = dirname(destination);
    if (nodeFs.existsSync(destinationParent)) {
        const parentInfo = nodeFs.lstatSync(destinationParent);
        if (parentInfo.isSymbolicLink() || !parentInfo.isDirectory()) {
            throw collisionError("RENAME_DESTINATION_DIRECTORY_AMBIGUOUS", `Папка назначения не является обычным каталогом: ${destinationParent}`, { directory: relativeModulePath(index.inventory.root, destinationParent) });
        }
    }

    if (prospective.kind === "spell") {
        const prospectiveIds = new Set(generatedSpellIds(prospective, toId).map((id) => id.toLowerCase()));
        for (const record of index.records) {
            if (record.kind !== "spell" || record.key === target.key) continue;
            for (const existing of generatedSpellIds(record.entity, record.id)) {
                if (prospectiveIds.has(existing.toLowerCase())) {
                    throw collisionError("RENAME_GENERATED_ID_COLLISION", `После переименования совпадёт generated ID заклинания: ${existing}.`, { id: existing, entity: { kind: record.kind, id: record.id } });
                }
            }
        }
    }
    return destination;
}

function addonLogicPlan(moduleName, target, toId, addonRename) {
    if (target.kind !== "addon") return null;
    const root = join(modulePath(moduleName), "addon");
    const from = join(root, `${target.id}.logic.ts`);
    const to = join(root, `${toId}.logic.ts`);
    const same = resolve(from).toLowerCase() === resolve(to).toLowerCase();
    if (!same && nodeFs.existsSync(to)) {
        throw collisionError("RENAME_ADDON_LOGIC_COLLISION", `Файл логики ${toId}.logic.ts уже существует.`, { file: relativeModulePath(modulePath(moduleName), to) });
    }
    if (!nodeFs.existsSync(from)) return null;
    const sourceInfo = nodeFs.lstatSync(from);
    if (sourceInfo.isSymbolicLink() || !sourceInfo.isFile()) {
        throw collisionError("RENAME_ADDON_LOGIC_AMBIGUOUS", `Файл логики ${target.id}.logic.ts не является обычным файлом.`, { file: relativeModulePath(modulePath(moduleName), from) });
    }
    const before = nodeFs.readFileSync(from);
    const after = Buffer.from(retargetLogicSource(before.toString("utf8"), addonRename.oldName, addonRename.newName), "utf8");
    return {
        from,
        to,
        before,
        after,
        impact: {
            from: relativeModulePath(modulePath(moduleName), from),
            to: relativeModulePath(modulePath(moduleName), to),
            retargeted: !before.equals(after),
        },
    };
}

function stableJson(value) {
    if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
    if (value && typeof value === "object") return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(",")}}`;
    return JSON.stringify(value);
}

function stateToken(metadata, states) {
    const hash = createHash("sha256");
    hash.update(stableJson(metadata));
    const sorted = [...states].sort((left, right) => left.path.localeCompare(right.path, "en"));
    for (const state of sorted) {
        hash.update("\0");
        hash.update(state.path);
        hash.update("\0");
        hash.update(state.type ?? (state.exists === false ? "missing" : "file"));
        hash.update("\0");
        if (state.bytes) hash.update(state.bytes);
    }
    return hash.digest("hex");
}

function planStateFiles(moduleName, index, target, destination, logic, toId) {
    const root = modulePath(moduleName);
    const map = new Map(index.inventory.files.map((file) => [file.path, { path: file.path, bytes: file.bytes, exists: true, type: "file" }]));
    for (const directory of index.inventory.directories ?? []) map.set(directory.path, { ...directory, bytes: null });
    for (const item of listFilesRecursive(join(contentDirectory(moduleName), ".history"))) {
        const path = relativeModulePath(root, item.file);
        map.set(path, { path, bytes: item.bytes, exists: true, type: "file" });
    }
    const addPathState = (file) => {
        const path = relativeModulePath(root, file);
        if (map.has(path)) return;
        if (!nodeFs.existsSync(file)) {
            map.set(path, { path, bytes: null, exists: false, type: "missing" });
            return;
        }
        const info = nodeFs.lstatSync(file);
        if (info.isSymbolicLink()) throw collisionError("RENAME_PATH_AMBIGUOUS", `Символическая ссылка не допускается в rename plan: ${file}`, { file });
        if (info.isFile()) map.set(path, { path, bytes: nodeFs.readFileSync(file), exists: true, type: "file" });
        else if (info.isDirectory()) map.set(path, { path, bytes: null, exists: true, type: "directory" });
        else throw collisionError("RENAME_PATH_AMBIGUOUS", `Необычный тип пути не допускается в rename plan: ${file}`, { file });
    };
    addPathState(target.file);
    addPathState(destination);
    addPathState(dirname(destination));
    addPathState(historyDirectory(moduleName, target.kind, target.id));
    addPathState(historyDirectory(moduleName, target.kind, toId));
    if (logic) {
        addPathState(logic.from);
        addPathState(logic.to);
    }
    return [...map.values()];
}

function prepareRenamePlan(moduleName, kind, rawFromId, payload) {
    if (!Object.hasOwn(KINDS, kind)) throw notFound(kind, rawFromId);
    const fromId = slugify(rawFromId);
    const toId = slugify(payload?.newId);
    if (!payload?.newId || fromId === toId) {
        const error = new Error("Новый идентификатор должен отличаться от текущего.");
        error.code = "RENAME_ID_UNCHANGED";
        error.status = 400;
        error.details = { code: error.code };
        throw error;
    }
    let prospective = cleanDraft(payload?.entity, kind, toId);

    // Inventory-only first pass avoids rejecting raw data in the old target when
    // the full draft intentionally fixes it. It is still hashed and must be current.
    const inventory = readEntityInventory(moduleName);
    if (inventory.diagnostics.length) throw indexIncomplete(inventory.diagnostics);
    const storedTarget = inventory.records.find((record) => record.key.toLowerCase() === `${kind}/${fromId}`.toLowerCase());
    if (!storedTarget) throw notFound(kind, fromId);
    if ((payload?.entity?.updated ?? null) !== (storedTarget.entity?.updated ?? null)) {
        const error = new Error("Draft основан на устаревшей версии записи; перечитайте её перед переименованием.");
        error.code = "RENAME_SOURCE_STALE";
        error.status = 409;
        error.details = { code: error.code, expectedUpdated: storedTarget.entity?.updated ?? null };
        throw error;
    }

    let addonRename = { entity: prospective, oldName: "", newName: "" };
    if (kind === "addon") {
        addonRename = prepareAddonRename({ ...prospective, previousId: fromId }, storedTarget.entity);
        prospective = cleanDraft(addonRename.entity, kind, toId);
    }

    const overrides = new Map([[storedTarget.key, prospective]]);
    const index = buildLocalReferenceIndex(moduleName, { overrides });
    const target = recordByKey(index, kind, fromId);
    const destination = preflightRenameCollisions(index, target, prospective, toId);
    const mappings = renameMappings(storedTarget.entity, prospective, fromId, toId, index);
    const references = referencesForMappings(index, mappings);
    const logic = addonLogicPlan(moduleName, target, toId, addonRename);
    const historyFiles = listFilesRecursive(historyDirectory(moduleName, kind, fromId));
    const sourceKeys = new Set(references.map((item) => `${item.source.kind}/${item.source.id}`));
    sourceKeys.add(target.key);
    const metadata = {
        version: 1,
        module: moduleName,
        from: { kind, id: fromId },
        to: { kind, id: toId },
        prospective,
        mappings: [...mappings.entries()].sort(),
        references,
        addonLogic: logic?.impact ?? null,
    };
    const token = stateToken(metadata, planStateFiles(moduleName, index, target, destination, logic, toId));
    const response = {
        token,
        from: { kind, id: fromId, label: labelOf(storedTarget.entity) },
        to: { kind, id: toId },
        references,
        addonLogic: logic?.impact ?? null,
        totals: {
            references: references.length,
            entities: uniqueSourceCount(references),
            history: historyFiles.length + sourceKeys.size,
            addonLogic: logic ? 1 : 0,
            files: sourceKeys.size + historyFiles.length + (logic ? 1 : 0),
        },
    };
    return { moduleName, root: modulePath(moduleName), index, target, stored: storedTarget.entity, prospective, destination, mappings, references, logic, token, response };
}

export function previewEntityRename(moduleName, kind, id, payload) {
    assertNoPendingTransaction(moduleName);
    return prepareRenamePlan(moduleName, kind, id, payload).response;
}

function replaceMappedReferences(entity, mappings, registry = null) {
    const copy = cloneJson(entity);
    const indexed = indexEntityLocalReferences(copy, { registry });
    if (indexed.diagnostics.length) throw indexIncomplete(indexed.diagnostics);
    let replaced = 0;
    for (const reference of indexed.references) {
        const afterId = mappings.get(`${reference.target.kind}/${reference.target.id}`.toLowerCase());
        if (!afterId) continue;
        const current = getAt(copy, reference.path);
        if (!isLocalRef(current)) continue;
        if (setAt(copy, reference.path, { ...current, id: afterId })) replaced += 1;
    }
    return { entity: copy, replaced };
}

function serializeEntity(entity, updated) {
    const stored = { ...cloneJson(entity), updated };
    delete stored.previousId;
    delete stored.renamedFrom;
    delete stored.movedFrom;
    return { stored, bytes: Buffer.from(`${JSON.stringify(stored, null, 4)}\n`, "utf8") };
}

function fileState(file) {
    if (!nodeFs.existsSync(file)) return { exists: false, bytes: null };
    const stat = nodeFs.lstatSync(file);
    if (stat.isSymbolicLink() || !stat.isFile()) throw collisionError("RENAME_PATH_NOT_FILE", `Путь транзакции не является обычным файлом: ${file}`, { file });
    return { exists: true, bytes: nodeFs.readFileSync(file) };
}

function stateFromBytes(bytes) {
    return bytes === null ? { exists: false, bytes: null } : { exists: true, bytes };
}

function addChange(changes, file, afterBytes) {
    const key = resolve(file).toLowerCase();
    const after = stateFromBytes(afterBytes);
    const existing = changes.get(key);
    if (existing) {
        const same = existing.after.exists === after.exists && (!after.exists || existing.after.bytes.equals(after.bytes));
        if (!same) throw new Error(`Conflicting rename transaction output for ${file}`);
        return;
    }
    changes.set(key, { file, before: fileState(file), after });
}

function uniqueSnapshotPath(directory, base, reserved) {
    let name = base;
    for (let counter = 2; reserved.has(name.toLowerCase()) || nodeFs.existsSync(join(directory, name)); counter += 1) {
        name = base.replace(/\.json$/i, `-${counter}.json`);
    }
    reserved.add(name.toLowerCase());
    return join(directory, name);
}

function buildTransactionChanges(plan, now = new Date()) {
    const changes = new Map();
    const directoryChanges = new Map();
    const updated = now.toISOString();
    const targetHistoryOld = historyDirectory(plan.moduleName, plan.target.kind, plan.target.id);
    const targetHistoryNew = historyDirectory(plan.moduleName, plan.target.kind, plan.response.to.id);
    const addDirectoryChange = (directory, before, after) => {
        const key = resolve(directory).toLowerCase();
        const existing = directoryChanges.get(key);
        if (existing && (existing.before !== before || existing.after !== after)) throw new Error(`Conflicting directory transaction state for ${directory}`);
        directoryChanges.set(key, { directory, before, after });
    };
    for (const entry of listDirectoriesRecursive(targetHistoryOld)) {
        const destination = entry.name ? join(targetHistoryNew, ...entry.name.split("/")) : targetHistoryNew;
        addDirectoryChange(entry.directory, true, false);
        addDirectoryChange(destination, false, true);
    }
    const targetReserved = new Set(listFilesRecursive(targetHistoryNew).map((item) => item.name.toLowerCase()));

    // Move old target snapshots byte-for-byte. Old history is audit data, not a
    // second live graph, and is deliberately never reference-rewritten.
    for (const snapshot of listFilesRecursive(targetHistoryOld)) {
        let destination = join(targetHistoryNew, ...snapshot.name.split("/"));
        if (nodeFs.existsSync(destination)) {
            const existing = nodeFs.readFileSync(destination);
            if (!existing.equals(snapshot.bytes)) {
                destination = uniqueSnapshotPath(targetHistoryNew, `moved-${snapshot.name.replaceAll("/", "-")}`, targetReserved);
            }
        }
        targetReserved.add(relative(targetHistoryNew, destination).split(sep).join("/").toLowerCase());
        addChange(changes, destination, snapshot.bytes);
        addChange(changes, snapshot.file, null);
    }

    const baseStamp = updated.replace(/[:.]/g, "-");
    const historyReservations = new Map([[resolve(targetHistoryNew).toLowerCase(), targetReserved]]);
    const reservationFor = (directory) => {
        const key = resolve(directory).toLowerCase();
        if (!historyReservations.has(key)) historyReservations.set(key, new Set(listFilesRecursive(directory).map((item) => item.name.toLowerCase())));
        return historyReservations.get(key);
    };
    const snapshotted = new Set();
    const addHistory = (record) => {
        if (snapshotted.has(record.key)) return;
        snapshotted.add(record.key);
        const id = record.key === plan.target.key ? plan.response.to.id : record.id;
        const directory = historyDirectory(plan.moduleName, record.kind, id);
        const file = uniqueSnapshotPath(directory, `${baseStamp}.json`, reservationFor(directory));
        addChange(changes, file, record.bytes);
    };

    addHistory(plan.target);
    let targetRegistry = null;
    if (plan.target.kind === "generic") targetRegistry = genericRegistryMap(plan.index.records).get(plan.prospective.registry) ?? null;
    const prospective = replaceMappedReferences(plan.prospective, plan.mappings, targetRegistry).entity;
    prospective.id = plan.response.to.id;
    prospective.kind = plan.target.kind;
    const targetSerialized = serializeEntity(prospective, updated);
    addChange(changes, plan.destination, targetSerialized.bytes);
    addChange(changes, plan.target.file, null);

    const sourceKeys = new Set(plan.references.map((item) => `${item.source.kind}/${item.source.id}`));
    sourceKeys.delete(plan.target.key);
    const registries = plan.index.records.some((record) => record.kind === "generic") ? genericRegistryMap(plan.index.records) : new Map();
    for (const key of [...sourceKeys].sort()) {
        const record = plan.index.records.find((item) => item.key === key);
        if (!record) throw new Error(`Reference source disappeared from plan: ${key}`);
        const registry = record.kind === "generic" ? registries.get(record.entity.registry) ?? null : null;
        const rewritten = replaceMappedReferences(record.entity, plan.mappings, registry).entity;
        addHistory(record);
        addChange(changes, record.file, serializeEntity(rewritten, updated).bytes);
    }

    if (plan.logic) {
        addChange(changes, plan.logic.to, plan.logic.after);
        addChange(changes, plan.logic.from, null);
    }
    return { changes: [...changes.values()], directoryChanges: [...directoryChanges.values()], stored: targetSerialized.stored };
}

function safeJournalRelative(root, file) {
    const path = relative(root, file);
    const resolvedRoot = resolve(root).toLowerCase();
    const resolvedFile = resolve(file).toLowerCase();
    if (!path || path.startsWith("..") || !resolvedFile.startsWith(`${resolvedRoot}${sep}`)) throw new Error(`Rename transaction path is outside module: ${file}`);
    return path.split(sep).join("/");
}

const encodeState = (state) => ({ exists: state.exists, bytes: state.exists ? state.bytes.toString("base64") : null });

function decodeBytes(value, label) {
    if (typeof value !== "string") throw new Error(`Invalid rename journal bytes: ${label}`);
    const bytes = Buffer.from(value, "base64");
    if (bytes.toString("base64") !== value) throw new Error(`Invalid rename journal base64: ${label}`);
    return bytes;
}

function decodeState(state, label) {
    if (!state || typeof state.exists !== "boolean" || (state.exists && typeof state.bytes !== "string")) throw new Error(`Invalid rename journal state: ${label}`);
    return { exists: state.exists, bytes: state.exists ? decodeBytes(state.bytes, label) : null };
}

function parentDirectories(root, files) {
    const result = new Map();
    const resolvedRoot = resolve(root).toLowerCase();
    for (const file of files) {
        let directory = dirname(file);
        while (resolve(directory).toLowerCase() !== resolvedRoot) {
            const resolved = resolve(directory).toLowerCase();
            if (!resolved.startsWith(`${resolvedRoot}${sep}`)) break;
            if (!result.has(resolved)) result.set(resolved, { directory, existed: nodeFs.existsSync(directory) && nodeFs.lstatSync(directory).isDirectory() });
            directory = dirname(directory);
        }
    }
    return [...result.values()];
}

function persistTransaction(plan, transaction) {
    const directory = pendingTransactionDirectory(plan.moduleName);
    if (nodeFs.existsSync(directory)) throw collisionError("RENAME_RECOVERY_REQUIRED", "Найдена незавершённая транзакция переименования.", { transaction: relativeModulePath(plan.root, directory) });
    const directoryInputs = [
        ...transaction.changes.map((change) => change.file),
        ...transaction.directoryChanges.map((entry) => join(entry.directory, ".studio-directory-state")),
    ];
    const directories = parentDirectories(plan.root, directoryInputs);
    nodeFs.mkdirSync(directory);
    const journal = {
        tool: "tswow-content-studio",
        kind: TRANSACTION_KIND,
        version: TRANSACTION_VERSION,
        phase: "prepared",
        entityKind: plan.target.kind,
        token: plan.token,
        changes: transaction.changes.map((change) => ({ path: safeJournalRelative(plan.root, change.file), before: encodeState(change.before), after: encodeState(change.after) })),
        directories: directories.map((entry) => ({ path: safeJournalRelative(plan.root, entry.directory), existed: entry.existed })),
        directoryChanges: transaction.directoryChanges.map((entry) => ({ path: safeJournalRelative(plan.root, entry.directory), before: entry.before, after: entry.after })),
    };
    writeFileAtomic(join(directory, TRANSACTION_JOURNAL), `${JSON.stringify(journal, null, 4)}\n`, { encoding: "utf8" });
    return { directory, journal };
}

function resolveJournalPath(root, path) {
    if (typeof path !== "string" || !path || path.startsWith("/") || path.split("/").includes("..")) throw new Error(`Unsafe rename journal path: ${path}`);
    const file = resolve(root, ...path.split("/"));
    const resolvedRoot = resolve(root).toLowerCase();
    if (!file.toLowerCase().startsWith(`${resolvedRoot}${sep}`)) throw new Error(`Unsafe rename journal path: ${path}`);
    return file;
}

function readTransaction(moduleName) {
    const root = modulePath(moduleName);
    const directory = pendingTransactionDirectory(moduleName);
    const file = join(directory, TRANSACTION_JOURNAL);
    if (!nodeFs.existsSync(file)) throw collisionError("RENAME_RECOVERY_CONFLICT", "Rename journal отсутствует или повреждён.", { transaction: relativeModulePath(root, directory) });
    let raw;
    try { raw = JSON.parse(nodeFs.readFileSync(file, "utf8")); }
    catch (error) { throw collisionError("RENAME_RECOVERY_CONFLICT", `Rename journal не читается: ${error.message}`, { transaction: relativeModulePath(root, directory) }); }
    if (raw?.tool !== "tswow-content-studio" || raw.kind !== TRANSACTION_KIND || raw.version !== TRANSACTION_VERSION || !["prepared", "committed"].includes(raw.phase) || !Array.isArray(raw.changes) || !Array.isArray(raw.directories) || !Array.isArray(raw.directoryChanges)) {
        throw collisionError("RENAME_RECOVERY_CONFLICT", "Rename journal имеет неизвестный формат.", { transaction: relativeModulePath(root, directory) });
    }
    try {
        return {
            directory,
            file,
            phase: raw.phase,
            entityKind: raw.entityKind,
            raw,
            changes: raw.changes.map((change) => ({ file: resolveJournalPath(root, change.path), before: decodeState(change.before, `${change.path} before`), after: decodeState(change.after, `${change.path} after`) })),
            directories: raw.directories.map((entry) => ({ directory: resolveJournalPath(root, entry.path), existed: entry.existed === true })),
            directoryChanges: (raw.directoryChanges ?? []).map((entry) => ({ directory: resolveJournalPath(root, entry.path), before: entry.before === true, after: entry.after === true })),
        };
    } catch (error) {
        if (error?.code === "RENAME_RECOVERY_CONFLICT") throw error;
        throw collisionError("RENAME_RECOVERY_CONFLICT", `Rename journal небезопасен: ${error.message}`, { transaction: relativeModulePath(root, directory) });
    }
}

function sameState(left, right) {
    return left.exists === right.exists && (!left.exists || (Buffer.isBuffer(left.bytes) && left.bytes.equals(right.bytes)));
}

function currentFileState(file) {
    if (!nodeFs.existsSync(file)) return { exists: false, bytes: null };
    try {
        const stat = nodeFs.lstatSync(file);
        if (stat.isSymbolicLink() || !stat.isFile()) return { exists: true, bytes: null, notFile: true };
        return { exists: true, bytes: nodeFs.readFileSync(file) };
    } catch {
        return { exists: true, bytes: null, unreadable: true };
    }
}

function currentDirectoryState(directory) {
    if (!nodeFs.existsSync(directory)) return false;
    try {
        const info = nodeFs.lstatSync(directory);
        return !info.isSymbolicLink() && info.isDirectory() ? true : null;
    } catch {
        return null;
    }
}

function unexpectedDirectoryEntries(transaction) {
    const knownFiles = new Set(transaction.changes.map((change) => resolve(change.file).toLowerCase()));
    const knownDirectories = new Set(transaction.directoryChanges.map((entry) => resolve(entry.directory).toLowerCase()));
    const conflicts = [];
    const roots = transaction.directoryChanges.filter((entry) => {
        const parent = resolve(dirname(entry.directory)).toLowerCase();
        return !knownDirectories.has(parent);
    });
    for (const root of roots) {
        if (currentDirectoryState(root.directory) !== true) continue;
        try {
            for (const file of listFilesRecursive(root.directory)) {
                if (!knownFiles.has(resolve(file.file).toLowerCase())) conflicts.push(file.file);
            }
            for (const directory of listDirectoriesRecursive(root.directory)) {
                if (!knownDirectories.has(resolve(directory.directory).toLowerCase())) conflicts.push(directory.directory);
            }
        } catch {
            conflicts.push(root.directory);
        }
    }
    return conflicts;
}

function recoveryConflict(files) {
    const error = new Error(`Файлы изменены вручную после прерванного переименования: ${files.join(", ")}`);
    error.code = "RENAME_RECOVERY_CONFLICT";
    error.status = 409;
    error.details = { code: error.code, files };
    return error;
}

function restoreTransactionBefore(transaction) {
    const conflicts = [];
    for (const change of transaction.changes) {
        const current = currentFileState(change.file);
        if (!sameState(current, change.before) && !sameState(current, change.after)) conflicts.push(change.file);
    }
    for (const entry of transaction.directoryChanges) {
        const current = currentDirectoryState(entry.directory);
        if (current !== entry.before && current !== entry.after) conflicts.push(entry.directory);
    }
    conflicts.push(...unexpectedDirectoryEntries(transaction));
    if (conflicts.length) throw recoveryConflict(conflicts);

    for (const entry of transaction.directories.filter((item) => item.existed).sort((left, right) => left.directory.length - right.directory.length)) {
        nodeFs.mkdirSync(entry.directory, { recursive: true });
    }
    for (const entry of transaction.directoryChanges.filter((item) => item.before).sort((left, right) => left.directory.length - right.directory.length)) {
        nodeFs.mkdirSync(entry.directory, { recursive: true });
    }
    for (const change of transaction.changes) {
        if (change.before.exists) {
            nodeFs.mkdirSync(dirname(change.file), { recursive: true });
            writeFileAtomic(change.file, change.before.bytes);
        } else if (nodeFs.existsSync(change.file)) {
            nodeFs.rmSync(change.file, { force: true });
        }
    }
    for (const entry of transaction.directories.filter((item) => !item.existed).sort((left, right) => right.directory.length - left.directory.length)) {
        try { nodeFs.rmdirSync(entry.directory); } catch { /* preserve non-empty/manual directory */ }
    }
    for (const entry of transaction.directoryChanges.filter((item) => !item.before).sort((left, right) => right.directory.length - left.directory.length)) {
        if (!nodeFs.existsSync(entry.directory)) continue;
        try { nodeFs.rmdirSync(entry.directory); }
        catch { throw recoveryConflict([entry.directory]); }
    }
    nodeFs.rmSync(transaction.directory, { recursive: true, force: true });
}

function recoverTransactionUnlocked(moduleName) {
    const directory = pendingTransactionDirectory(moduleName);
    if (!nodeFs.existsSync(directory)) return { recovered: false, action: "none" };
    const journalFile = join(directory, TRANSACTION_JOURNAL);
    if (!nodeFs.existsSync(journalFile)) {
        let names;
        try { names = nodeFs.readdirSync(directory); }
        catch (error) { throw collisionError("RENAME_RECOVERY_CONFLICT", `Не удалось проверить pre-journal transaction: ${error.message}`, { transaction: relativeModulePath(modulePath(moduleName), directory) }); }
        const atomicTemporary = /^\.studio-atomic-\d+-[0-9a-f-]{36}\.tmp$/i;
        if (names.every((name) => atomicTemporary.test(name))) {
            nodeFs.rmSync(directory, { recursive: true, force: true });
            return { recovered: true, action: "discarded-pre-journal" };
        }
        throw collisionError("RENAME_RECOVERY_CONFLICT", "В pre-journal transaction найдены неизвестные файлы.", { transaction: relativeModulePath(modulePath(moduleName), directory), files: names });
    }
    const transaction = readTransaction(moduleName);
    if (transaction.phase === "committed") {
        const conflicts = transaction.changes.filter((change) => !sameState(currentFileState(change.file), change.after)).map((change) => change.file);
        for (const entry of transaction.directoryChanges) {
            if (currentDirectoryState(entry.directory) !== entry.after) conflicts.push(entry.directory);
        }
        conflicts.push(...unexpectedDirectoryEntries(transaction));
        if (conflicts.length) throw recoveryConflict(conflicts);
        nodeFs.rmSync(transaction.directory, { recursive: true, force: true });
        return { recovered: true, action: "cleaned-committed" };
    }
    restoreTransactionBefore(transaction);
    return { recovered: true, action: "rolled-back" };
}

function applyTransaction(moduleName, transaction, persisted, { faults = {} } = {}) {
    try {
        let operation = 0;
        for (const entry of transaction.directoryChanges.filter((item) => item.after).sort((left, right) => left.directory.length - right.directory.length)) {
            nodeFs.mkdirSync(entry.directory, { recursive: true });
        }
        const writes = transaction.changes.filter((change) => change.after.exists);
        const removals = transaction.changes.filter((change) => !change.after.exists);
        for (const change of [...writes, ...removals]) {
            faults.beforeChange?.({ index: operation, change });
            if (change.after.exists) {
                nodeFs.mkdirSync(dirname(change.file), { recursive: true });
                writeFileAtomic(change.file, change.after.bytes);
            } else if (nodeFs.existsSync(change.file)) {
                nodeFs.rmSync(change.file, { force: true });
            }
            faults.afterChange?.({ index: operation, change });
            operation += 1;
        }
        for (const entry of transaction.directoryChanges.filter((item) => !item.after).sort((left, right) => right.directory.length - left.directory.length)) {
            if (!nodeFs.existsSync(entry.directory)) continue;
            nodeFs.rmdirSync(entry.directory);
        }
        faults.beforeCommit?.();
        persisted.journal.phase = "committed";
        writeFileAtomic(join(persisted.directory, TRANSACTION_JOURNAL), `${JSON.stringify(persisted.journal, null, 4)}\n`, { encoding: "utf8" });
        // Cleanup is idempotent recovery work. A committed graph must never be
        // rolled back merely because removing its journal was interrupted.
        try { nodeFs.rmSync(persisted.directory, { recursive: true, force: true }); } catch { /* next commit/recovery cleans it */ }
    } catch (error) {
        let rollbackError;
        try {
            const disk = readTransaction(moduleName);
            if (disk.phase === "prepared") restoreTransactionBefore(disk);
            else {
                const conflicts = disk.changes.filter((change) => !sameState(currentFileState(change.file), change.after)).map((change) => change.file);
                if (conflicts.length) throw recoveryConflict(conflicts);
            }
        } catch (caught) {
            rollbackError = caught;
        }
        if (rollbackError) error.rollbackError = rollbackError;
        throw error;
    }
}

function acquireRenameLocks(moduleName, kind, { allowPendingBatch = false } = {}) {
    const root = modulePath(moduleName);
    if (!nodeFs.existsSync(root)) {
        const error = new Error(`Модуль «${moduleName}» не найден.`);
        error.code = "MODULE_NOT_FOUND";
        error.status = 404;
        error.details = { code: error.code, module: moduleName };
        throw error;
    }
    const content = contentDirectory(moduleName);
    const contentExisted = nodeFs.existsSync(content);
    nodeFs.mkdirSync(content, { recursive: true });
    const locks = [];
    let needsAddonLock = kind === "addon";
    let addonCreated = "";
    try {
        const contentLock = acquireProcessLock(join(content, CONTENT_LOCK));
        contentLock.moduleName = moduleName;
        contentLock.parentDirectory = content;
        contentLock.parentCreated = !contentExisted;
        locks.push(contentLock);
        if (!allowPendingBatch) assertNoPendingBatchTransaction(moduleName);
        if (!needsAddonLock && nodeFs.existsSync(pendingTransactionDirectory(moduleName))) {
            try { needsAddonLock = readTransaction(moduleName).entityKind === "addon"; }
            catch { /* malformed/pre-journal recovery only needs the content lock */ }
        }
        if (needsAddonLock) {
            const addon = join(modulePath(moduleName), "addon");
            const addonExisted = nodeFs.existsSync(addon);
            nodeFs.mkdirSync(addon, { recursive: true });
            if (!addonExisted) addonCreated = addon;
            const addonLock = acquireProcessLock(join(addon, ADDON_LOCK));
            addonLock.moduleName = moduleName;
            addonLock.parentDirectory = addon;
            addonLock.parentCreated = !addonExisted;
            locks.push(addonLock);
        }
        return locks;
    } catch (error) {
        releaseRenameLocks(locks);
        if (addonCreated) {
            try { nodeFs.rmdirSync(addonCreated); } catch { /* preserve a non-empty/concurrent directory */ }
        }
        if (!contentExisted) {
            try { nodeFs.rmdirSync(content); } catch { /* preserve a non-empty/concurrent directory */ }
        }
        if (error?.code === "STUDIO_LOCK_BUSY") {
            error.code = "RENAME_BUSY";
            error.status = 409;
            error.message = needsAddonLock ? "Аддон или контент модуля сейчас изменяется другим процессом Studio." : "Контент модуля сейчас изменяется другим процессом Studio.";
            error.details = { code: error.code, module: moduleName, owner: error.owner ?? null };
        }
        throw error;
    }
}

function releaseRenameLocks(locks) {
    for (const lock of [...locks].reverse()) {
        releaseProcessLock(lock);
        if (!(lock.parentCreated || lock.removeParentOnRelease) || !lock.parentDirectory || !nodeFs.existsSync(lock.parentDirectory)) continue;
        try { nodeFs.rmdirSync(lock.parentDirectory); } catch { /* каталог получил данные и больше не пуст */ }
    }
}

/**
 * Serialize a mutation spanning one or more modules with graph rename.
 * Module locks are acquired in a deterministic order, then pending journals are
 * recovered while their content/addon locks are still held.
 */
export function withEntityWriteLocks(requests, callback, { allowPendingBatch = false } = {}) {
    const modules = new Map();
    for (const request of requests ?? []) {
        const moduleName = String(request?.moduleName ?? "");
        if (!moduleName) continue;
        const current = modules.get(moduleName);
        modules.set(moduleName, current === "addon" || request?.kind === "addon" ? "addon" : String(request?.kind ?? ""));
    }
    const ordered = [...modules.entries()].sort(([left], [right]) => left.localeCompare(right, "en", { sensitivity: "base" }) || left.localeCompare(right));
    const locks = [];
    let result;
    try {
        for (const [moduleName, kind] of ordered) locks.push(...acquireRenameLocks(moduleName, kind, { allowPendingBatch }));
        for (const [moduleName] of ordered) recoverTransactionUnlocked(moduleName);
        result = callback({ locks });
    } catch (error) {
        releaseRenameLocks(locks);
        throw error;
    }
    if (result && typeof result.then === "function") {
        return Promise.resolve(result).finally(() => releaseRenameLocks(locks));
    }
    releaseRenameLocks(locks);
    return result;
}

/** Serialize one-module ordinary API mutations with graph rename. */
export function withEntityWriteLock(moduleName, kind, callback) {
    return withEntityWriteLocks([{ moduleName, kind }], callback);
}

/** Explicit recovery hook for startup/fault tests. */
export function recoverEntityRename(moduleName) {
    const locks = acquireRenameLocks(moduleName, "");
    try {
        if (!nodeFs.existsSync(pendingTransactionDirectory(moduleName))) return { recovered: false, action: "none" };
        return recoverTransactionUnlocked(moduleName);
    }
    finally { releaseRenameLocks(locks); }
}

function renamePlanStale(cause = null) {
    const error = new Error("Rename preview устарел: содержимое модуля или draft изменились.");
    error.code = "RENAME_PLAN_STALE";
    error.status = 409;
    error.details = { code: error.code, ...(cause?.code ? { reason: cause.code } : {}) };
    if (cause) error.cause = cause;
    return error;
}

function isMalformedRenameRequest(error) {
    return ["RENAME_ENTITY_REQUIRED", "RENAME_ENTITY_MISMATCH", "RENAME_ID_UNCHANGED"].includes(error?.code);
}

/** Commit the token-bound graph rewrite under a persistent byte-exact journal. */
export function commitEntityRename(moduleName, kind, id, payload, { faults = {} } = {}) {
    // Route-shape errors are not preview drift and must not create a lock or be
    // normalized to PLAN_STALE merely because the caller supplied a token.
    if (!Object.hasOwn(KINDS, kind) || !slugify(id)) throw notFound(kind, id);
    const locks = acquireRenameLocks(moduleName, kind);
    try {
        recoverTransactionUnlocked(moduleName);
        let plan;
        try { plan = prepareRenamePlan(moduleName, kind, id, payload); }
        catch (error) {
            if (typeof payload?.token === "string" && !isMalformedRenameRequest(error)) throw renamePlanStale(error);
            throw error;
        }
        if (typeof payload?.token !== "string" || payload.token !== plan.token) {
            throw renamePlanStale();
        }
        const transaction = buildTransactionChanges(plan);
        // Recompute the full inventory token after preparing every output and
        // compare each concrete before-state immediately before journaling.
        let confirmation;
        try { confirmation = prepareRenamePlan(moduleName, kind, id, payload); }
        catch (error) { throw renamePlanStale(error); }
        const changedBeforeJournal = confirmation.token !== plan.token || transaction.changes.some((change) => !sameState(currentFileState(change.file), change.before)) || transaction.directoryChanges.some((entry) => currentDirectoryState(entry.directory) !== entry.before);
        if (changedBeforeJournal) {
            throw renamePlanStale();
        }
        const persisted = persistTransaction(plan, transaction);
        applyTransaction(moduleName, transaction, persisted, { faults });
        return { ...plan.response, renamed: true, entity: transaction.stored };
    } finally {
        releaseRenameLocks(locks);
    }
}
