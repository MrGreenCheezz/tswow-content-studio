// Transactional import, kit application and dependency-aware entity copy.
//
// Plans are built completely before the first persistent write. Every concrete
// destination byte (including overwrite history) is then published under the
// same prepared/committed journal model used by graph rename.

import * as nodeFs from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { buildEntityCatalog } from "./catalog/entities.mjs";
import { installPaths } from "./config.mjs";
import { writeFileAtomic } from "./atomic.mjs";
import { prepareAddonRename, retargetLogicSource } from "./addon.mjs";
import { indexEntityLocalReferences, withEntityWriteLocks } from "./refs.mjs";
import { KINDS, isLocalRef, slugify } from "../shared/model.mjs";

const KIND_FOLDERS = { addon: "ui" };
const HISTORY_LIMIT = 20;
const TRANSACTION_DIRECTORY = ".studio-batch-transaction";
const TRANSACTION_JOURNAL = "journal.json";
const TRANSACTION_KIND = "content-batch";
const TRANSACTION_VERSION = 1;
const ATOMIC_TEMPORARY = /^\.studio-atomic-\d+-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.tmp$/i;
const COPY_MODE_VALUES = ["entity", "dependencies"];
const COPY_MODES = new Set(COPY_MODE_VALUES);

function isAtomicTemporaryFile(directory, name) {
    if (!ATOMIC_TEMPORARY.test(name)) return false;
    try {
        const info = nodeFs.lstatSync(join(directory, name));
        return !info.isSymbolicLink() && info.isFile();
    } catch {
        return false;
    }
}

const DATASCRIPTS_CONF = `#######################
# Datascript settings #
#######################

Datascript.Dependencies = []

Datascript.TypeGeneration = "none"
`;

const ENDPOINT_TSCONFIG = `{
    "compilerOptions": {
        "target": "es2018",
        "module": "commonjs",
        "outDir": "./build",
        "rootDir": "./",
        "emitDeclarationOnly": true,
        "strict": true,
        "esModuleInterop": true,
        "declaration": true,
        "skipLibCheck": true,
        "incremental": true,
        "allowJs": false,
        "forceConsistentCasingInFileNames": true,
        "experimentalDecorators": true,
        "sourceMap": true
    },
    "exclude": [
        "**/build/**",
        "**/tswow/wotlkdata/**"
    ]
}
`;

const kindFolder = (kind) => KIND_FOLDERS[kind] ?? kind;
const fold = (kind, id) => `${kind}/${slugify(id)}`.toLowerCase();
const cloneJson = (value) => JSON.parse(JSON.stringify(value));
const relativePath = (root, file) => relative(root, file).split(sep).join("/");

function moduleRoot(name) {
    const safe = String(name ?? "");
    if (!/^[A-Za-z0-9._-]+$/.test(safe) || safe.startsWith(".")) throw new Error(`Недопустимое имя модуля: ${name}`);
    return join(installPaths().modules, safe);
}

function assertModule(name) {
    const root = moduleRoot(name);
    if (!nodeFs.existsSync(root)) {
        const error = new Error(`Модуль «${name}» не найден — создайте его в списке модулей.`);
        error.code = "MODULE_NOT_FOUND";
        error.status = 404;
        error.details = { code: error.code, module: name };
        throw error;
    }
    const info = nodeFs.lstatSync(root);
    if (info.isSymbolicLink() || !info.isDirectory()) throw batchConflict(null, "Корень модуля не является обычным каталогом.", { module: name, path: root });
    return root;
}

function emptyReport(operation) {
    return {
        operation,
        changes: [],
        mappings: [],
        invalid: [],
        conflicts: [],
        skipped: [],
        warnings: [],
        totals: { input: 0, added: 0, replaced: 0, skipped: 0, written: 0 },
    };
}

function reportError(code, status, message, report, details = {}) {
    const error = new Error(message);
    error.code = code;
    error.status = status;
    error.report = report;
    error.details = { code, ...details, ...(report ? { report } : {}) };
    return error;
}

function invalidCopyMode(mode) {
    return reportError("COPY_MODE_INVALID", 400, `Неизвестный режим копирования: ${mode}.`, emptyReport("copy"), {
        mode,
        allowed: [...COPY_MODE_VALUES],
    });
}

function invalidPayload(report, message = "Пакет содержит некорректные записи.", details = {}) {
    return reportError("BATCH_PAYLOAD_INVALID", 400, message, report, details);
}

function batchConflict(report, message, details = {}) {
    return reportError("BATCH_CONFLICT", 409, message, report, details);
}

function copyDestinationConflict(report, kind, id) {
    return reportError("COPY_DESTINATION_EXISTS", 409, `Запись «${id}» уже существует в модуле назначения.`, report, {
        kind,
        id,
        overwriteAllowed: true,
    });
}

function addInvalid(report, code, message, details = {}) {
    const item = { code, message, ...details };
    report.invalid.push(item);
    return item;
}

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

function addReservation(inventory, kind, id, reservation) {
    const key = fold(kind, id);
    if (!inventory.reservations.has(key)) inventory.reservations.set(key, []);
    inventory.reservations.get(key).push(reservation);
}

function pathIssue(message, details = {}) {
    return batchConflict(null, message, details);
}

function inspectDirectory(directory, { optional = false } = {}) {
    if (!nodeFs.existsSync(directory)) return optional ? false : null;
    const info = nodeFs.lstatSync(directory);
    if (info.isSymbolicLink() || !info.isDirectory()) throw pathIssue(`Ожидался обычный каталог: ${directory}`, { path: directory });
    return true;
}

function buildIdentityAliases(inventory) {
    for (const record of inventory.records.values()) {
        for (const id of generatedSpellIds(record.entity, record.id)) {
            const key = fold(record.kind, id);
            const owner = inventory.aliases.get(key);
            if (owner && owner !== record.key) inventory.identityIssues.set(key, [owner, record.key]);
            else inventory.aliases.set(key, record.key);
            addReservation(inventory, record.kind, id, { type: "entity", ownerKey: record.key, path: relativePath(inventory.root, record.file) });
        }
    }
}

function addAddonLogicReservations(inventory) {
    const addon = join(inventory.root, "addon");
    if (!nodeFs.existsSync(addon)) return;
    inspectDirectory(addon);
    for (const name of nodeFs.readdirSync(addon).filter((entry) => entry.toLowerCase().endsWith(".logic.ts")).sort((left, right) => left.localeCompare(right, "en"))) {
        const file = join(addon, name);
        const info = nodeFs.lstatSync(file);
        if (info.isSymbolicLink() || !info.isFile()) throw pathIssue(`Файл addon logic должен быть обычным файлом: ${file}`, { path: file });
        const id = slugify(name.replace(/\.logic\.ts$/i, ""));
        const key = fold("addon", id);
        const ownerKey = inventory.records.has(key) ? key : null;
        addReservation(inventory, "addon", id, { type: "addon-logic", ownerKey, path: relativePath(inventory.root, file) });
    }
}

function readModuleInventory(moduleName, { source = false } = {}) {
    const root = assertModule(moduleName);
    const content = join(root, "content");
    const inventory = {
        moduleName,
        root,
        content,
        contentExists: false,
        records: new Map(),
        aliases: new Map(),
        identityIssues: new Map(),
        broken: new Map(),
        kindIssues: new Map(),
        reservations: new Map(),
    };
    if (!nodeFs.existsSync(content)) {
        if (!source) addAddonLogicReservations(inventory);
        return inventory;
    }
    try {
        inventory.contentExists = inspectDirectory(content) === true;
    } catch (error) {
        if (!source) throw error;
        for (const kind of Object.keys(KINDS)) inventory.kindIssues.set(kind, error);
        return inventory;
    }

    for (const kind of Object.keys(KINDS)) {
        const folders = kind === "addon" ? ["ui", "addon"] : [kindFolder(kind)];
        for (const folder of [...new Set(folders)]) {
            const directory = join(content, folder);
            if (!nodeFs.existsSync(directory)) continue;
            let names;
            try {
                inspectDirectory(directory);
                names = nodeFs.readdirSync(directory).filter((name) => name.toLowerCase().endsWith(".json")).sort((left, right) => left.localeCompare(right, "en"));
            } catch (error) {
                if (!source) throw error;
                inventory.kindIssues.set(kind, error);
                continue;
            }
            for (const name of names) {
                const file = join(directory, name);
                const fileId = slugify(name.replace(/\.json$/i, ""));
                const key = fold(kind, fileId);
                let info;
                try { info = nodeFs.lstatSync(file); }
                catch (error) {
                    const issue = pathIssue(`Не удалось проверить ${file}: ${error.message}`, { path: file });
                    if (!source) throw issue;
                    inventory.broken.set(key, issue);
                    continue;
                }
                if (info.isSymbolicLink() || !info.isFile()) {
                    const issue = pathIssue(`JSON записи должен быть обычным файлом: ${file}`, { path: file });
                    if (!source) throw issue;
                    inventory.broken.set(key, issue);
                    continue;
                }
                let bytes;
                let entity;
                try {
                    bytes = nodeFs.readFileSync(file);
                    entity = JSON.parse(bytes.toString("utf8"));
                } catch (error) {
                    const issue = new Error(`JSON записи ${kind}/${fileId} не читается: ${error.message}`);
                    issue.code = "BROKEN_ENTITY_JSON";
                    inventory.broken.set(key, issue);
                    addReservation(inventory, kind, fileId, { type: "foreign", ownerKey: null, path: relativePath(root, file) });
                    continue;
                }
                const valid = entity && typeof entity === "object" && entity.kind === kind && entity.id && slugify(entity.id) === fileId;
                if (!valid) {
                    addReservation(inventory, kind, fileId, { type: "foreign", ownerKey: null, path: relativePath(root, file) });
                    continue;
                }
                const recordKey = fold(kind, fileId);
                if (inventory.records.has(recordKey)) {
                    const issue = pathIssue(`Идентификатор ${kind}/${fileId} встречается в нескольких файлах.`, { path: file });
                    if (!source) throw issue;
                    inventory.identityIssues.set(recordKey, [inventory.records.get(recordKey).key, recordKey]);
                    continue;
                }
                inventory.records.set(recordKey, { key: recordKey, kind, id: fileId, entity, file, bytes });
            }
        }
    }

    buildIdentityAliases(inventory);
    if (source) return inventory;

    const historyRoot = join(content, ".history");
    if (nodeFs.existsSync(historyRoot)) {
        inspectDirectory(historyRoot);
        for (const kind of Object.keys(KINDS)) {
            const folders = kind === "addon" ? ["ui", "addon"] : [kindFolder(kind)];
            for (const folder of [...new Set(folders)]) {
                const kindHistory = join(historyRoot, folder);
                if (!nodeFs.existsSync(kindHistory)) continue;
                inspectDirectory(kindHistory);
                for (const name of nodeFs.readdirSync(kindHistory).sort((left, right) => left.localeCompare(right, "en"))) {
                    const directory = join(kindHistory, name);
                    inspectDirectory(directory);
                    const id = slugify(name);
                    const key = fold(kind, id);
                    const ownerKey = inventory.records.has(key) ? key : null;
                    addReservation(inventory, kind, id, { type: "history", ownerKey, path: relativePath(root, directory) });
                }
            }
        }
    }

    addAddonLogicReservations(inventory);
    return inventory;
}

function registryResolver() {
    let loaded = false;
    let registries = null;
    return (entity) => {
        if (entity?.kind !== "generic") return null;
        if (!loaded) {
            loaded = true;
            try {
                registries = new Map((buildEntityCatalog().registries ?? []).map((registry) => [registry.name, registry]));
            } catch (error) {
                const wrapped = new Error(`Схема generic-реестров недоступна: ${error.message}`);
                wrapped.code = "REFERENCE_SCHEMA_UNAVAILABLE";
                throw wrapped;
            }
        }
        return registries.get(entity.registry) ?? null;
    };
}

function normalizeEntity(raw, kind, report, source = {}) {
    let entity;
    try { entity = cloneJson(raw); }
    catch (error) {
        addInvalid(report, "ENTITY_NOT_JSON", `Запись не является сериализуемым JSON: ${error.message}`, source);
        return null;
    }
    if (!entity || typeof entity !== "object" || Array.isArray(entity) || typeof entity.id !== "string" || !entity.id.trim()) {
        addInvalid(report, "ENTITY_ID_REQUIRED", "У каждой записи должен быть идентификатор.", source);
        return null;
    }
    if (!Object.hasOwn(KINDS, kind) || (entity.kind && entity.kind !== kind)) {
        addInvalid(report, "ENTITY_KIND_MISMATCH", `Запись ${entity.id} не соответствует разделу ${kind}.`, { ...source, kind, actualKind: entity.kind ?? null });
        return null;
    }
    entity.kind = kind;
    entity.id = slugify(entity.id);
    if (!entity.id) {
        addInvalid(report, "ENTITY_ID_REQUIRED", "Идентификатор записи после нормализации пуст.", source);
        return null;
    }
    delete entity.previousId;
    delete entity.renamedFrom;
    delete entity.movedFrom;
    delete entity.updated;
    return entity;
}

function validateEntries(entries, report) {
    const registryFor = registryResolver();
    const identityOwners = new Map();
    for (const entry of entries) {
        for (const generatedId of generatedSpellIds(entry.entity, entry.entity.id)) {
            const key = fold(entry.entity.kind, generatedId);
            if (identityOwners.has(key)) {
                addInvalid(report, "DUPLICATE_CANONICAL_ID", `Идентификатор ${entry.entity.kind}/${generatedId} повторяется в пакете или пересекается с virtual rank.`, {
                    entity: { kind: entry.entity.kind, id: entry.entity.id },
                    other: identityOwners.get(key),
                });
            } else identityOwners.set(key, { kind: entry.entity.kind, id: entry.entity.id });
        }
        try {
            const registry = registryFor(entry.entity);
            if (entry.entity.kind === "generic" && !registry) {
                addInvalid(report, "REFERENCE_SCHEMA_UNAVAILABLE", `Generic registry «${entry.entity.registry ?? ""}» не найден.`, { entity: { kind: entry.entity.kind, id: entry.entity.id } });
                continue;
            }
            const indexed = indexEntityLocalReferences(entry.entity, { registry });
            if (indexed.diagnostics.length) report.invalid.push(...indexed.diagnostics);
            entry.registry = registry;
            entry.references = indexed.references;
        } catch (error) {
            addInvalid(report, error.code ?? "REFERENCE_SCHEMA_UNAVAILABLE", error.message, { entity: { kind: entry.entity.kind, id: entry.entity.id } });
        }
    }
    if (report.invalid.length) throw invalidPayload(report);
    return entries;
}

function mappingForEntries(entries) {
    const map = new Map();
    for (const entry of entries) {
        const beforeIds = generatedSpellIds(entry.entity, entry.sourceId);
        const afterIds = generatedSpellIds(entry.entity, entry.targetId);
        beforeIds.forEach((id, index) => map.set(fold(entry.entity.kind, id), afterIds[index]));
    }
    return map;
}

function getAt(value, path) {
    let current = value;
    for (const part of path) current = current?.[part];
    return current;
}

function setAt(value, path, replacement) {
    let current = value;
    for (const part of path.slice(0, -1)) {
        current = current?.[part];
        if (!current || typeof current !== "object") return false;
    }
    if (!path.length || !current || typeof current !== "object") return false;
    current[path[path.length - 1]] = replacement;
    return true;
}

function rewriteEntry(entry, mappings) {
    const entity = cloneJson(entry.entity);
    for (const reference of entry.references ?? []) {
        const id = mappings.get(fold(reference.target.kind, reference.target.id));
        if (!id) continue;
        const value = getAt(entity, reference.path);
        if (isLocalRef(value)) setAt(entity, reference.path, { ...value, id });
    }
    entity.id = entry.targetId;
    if (entity.kind === "addon" && entry.sourceId !== entry.targetId) {
        const prepared = prepareAddonRename({ ...entity, previousId: entry.sourceId }, entry.entity);
        return prepared.entity;
    }
    return entity;
}

function collisionFor(inventory, entry, candidateId, planned, replaceOwnerKey = null) {
    const conflicts = [];
    for (const id of generatedSpellIds(entry.entity, candidateId)) {
        const key = fold(entry.entity.kind, id);
        if (planned.has(key)) conflicts.push({ type: "planned", ownerKey: planned.get(key), id });
        for (const reservation of inventory.reservations.get(key) ?? []) {
            if (replaceOwnerKey && reservation.ownerKey === replaceOwnerKey) continue;
            conflicts.push({ ...reservation, id });
        }
    }
    return conflicts;
}

function reserveEntry(entry, candidateId, planned) {
    entry.targetId = candidateId;
    for (const id of generatedSpellIds(entry.entity, candidateId)) planned.set(fold(entry.entity.kind, id), entry.token);
}

function cleanForStorage(entity, updated) {
    const stored = { ...cloneJson(entity), id: slugify(entity.id), kind: entity.kind, updated };
    delete stored.previousId;
    delete stored.renamedFrom;
    delete stored.movedFrom;
    delete stored.note;
    delete stored.kit;
    return stored;
}

function fileState(file) {
    if (!nodeFs.existsSync(file)) return { type: "missing", bytes: null };
    const info = nodeFs.lstatSync(file);
    if (info.isSymbolicLink() || !info.isFile()) throw batchConflict(null, `Путь назначения не является обычным файлом: ${file}`, { path: file });
    return { type: "file", bytes: nodeFs.readFileSync(file) };
}

function sameFileState(left, right) {
    return left.type === right.type && (left.type !== "file" || (Buffer.isBuffer(left.bytes) && Buffer.isBuffer(right.bytes) && left.bytes.equals(right.bytes)));
}

function addFileChange(changes, file, afterBytes) {
    const key = resolve(file).toLowerCase();
    const after = afterBytes === null ? { type: "missing", bytes: null } : { type: "file", bytes: Buffer.isBuffer(afterBytes) ? afterBytes : Buffer.from(afterBytes, "utf8") };
    const previous = changes.get(key);
    if (previous) {
        if (!sameFileState(previous.after, after)) throw batchConflict(null, `Два шага batch готовят разное содержимое для ${file}.`, { path: file });
        return;
    }
    changes.set(key, { file, before: fileState(file), after });
}

function safeDirectory(directory) {
    if (!nodeFs.existsSync(directory)) return false;
    const info = nodeFs.lstatSync(directory);
    if (info.isSymbolicLink() || !info.isDirectory()) throw batchConflict(null, `Путь должен быть обычным каталогом: ${directory}`, { path: directory });
    return true;
}

function historyChanges(changes, inventory, record, updated) {
    const history = join(inventory.content, ".history", kindFolder(record.kind), record.id);
    let existing = [];
    if (nodeFs.existsSync(history)) {
        safeDirectory(history);
        existing = nodeFs.readdirSync(history).filter((name) => name.toLowerCase().endsWith(".json")).sort((left, right) => left.localeCompare(right, "en"));
        for (const name of existing) fileState(join(history, name));
    }
    const base = updated.replace(/[:.]/g, "-");
    let name = `${base}.json`;
    for (let counter = 2; existing.some((item) => item.toLowerCase() === name.toLowerCase()); counter += 1) name = `${base}-${counter}.json`;
    addFileChange(changes, join(history, name), record.bytes);
    const retained = [...existing, name].sort((left, right) => left.localeCompare(right, "en"));
    for (const stale of retained.slice(0, Math.max(0, retained.length - HISTORY_LIMIT))) addFileChange(changes, join(history, stale), null);
}

function templateFrom(relativeName, fallback) {
    const root = installPaths().modules;
    if (!nodeFs.existsSync(root)) return fallback;
    for (const name of nodeFs.readdirSync(root).sort((left, right) => left.localeCompare(right, "en"))) {
        const candidate = join(root, name, relativeName);
        try {
            if (nodeFs.lstatSync(candidate).isFile()) return nodeFs.readFileSync(candidate, "utf8");
        } catch { /* try another module */ }
    }
    return fallback;
}

function adoptionChanges(changes, inventory) {
    const marker = join(inventory.content, "studio.json");
    if (!nodeFs.existsSync(marker)) {
        addFileChange(changes, marker, `${JSON.stringify({ name: inventory.moduleName, tool: "tswow-content-studio", version: 1 }, null, 4)}\n`);
    } else fileState(marker);
    const datascripts = join(inventory.root, "datascripts");
    if (!nodeFs.existsSync(datascripts)) {
        addFileChange(changes, join(datascripts, "datascripts.conf"), templateFrom(join("datascripts", "datascripts.conf"), DATASCRIPTS_CONF));
        addFileChange(changes, join(datascripts, "tsconfig.json"), templateFrom(join("datascripts", "tsconfig.json"), ENDPOINT_TSCONFIG));
    } else safeDirectory(datascripts);
}

function addonLogicReservation(inventory, entry, report) {
    if (entry.entity.kind !== "addon" || entry.action !== "replace" || !entry.existing) return null;
    const owned = (inventory.reservations.get(fold("addon", entry.existing.id)) ?? [])
        .filter((reservation) => reservation.type === "addon-logic" && reservation.ownerKey === entry.existing.key);
    if (owned.length > 1) {
        const files = owned.map((reservation) => reservation.path);
        report.conflicts.push({
            code: "ADDON_LOGIC_OWNERSHIP_AMBIGUOUS",
            entity: { kind: "addon", id: entry.targetId },
            files,
        });
        throw batchConflict(report, `Несколько addon logic файлов претендуют на запись ${entry.targetId}: ${files.join(", ")}.`);
    }
    return owned[0] ?? null;
}

/**
 * Exact addon overwrite owns the destination logic, but never the source logic.
 * If the incoming screen name changes, retarget the owned destination file as one
 * of the same journaled byte changes. An opaque file that cannot be transformed
 * safely blocks the whole preflight instead of becoming a broken orphan.
 */
function retargetDestinationAddonLogic(changes, inventory, entry, rewritten, report) {
    const reservation = addonLogicReservation(inventory, entry, report);
    if (!reservation) return rewritten;
    if (rewritten.params?.mode === "blizzard") {
        report.conflicts.push({
            code: "ADDON_LOGIC_RETARGET_UNSAFE",
            entity: { kind: "addon", id: entry.targetId },
            file: reservation.path,
        });
        throw batchConflict(report, `Addon logic ${reservation.path} нельзя безопасно привязать к Blizzard-правке.`);
    }

    const prepared = prepareAddonRename({ ...rewritten, previousId: entry.targetId }, entry.existing.entity);
    if (!prepared.oldName || !prepared.newName || prepared.oldName === prepared.newName) return prepared.entity;

    const file = safeJournalPath(inventory.root, reservation.path);
    const before = fileState(file);
    const source = before.bytes.toString("utf8");
    const after = retargetLogicSource(source, prepared.oldName, prepared.newName);
    if (after === source) {
        report.conflicts.push({
            code: "ADDON_LOGIC_RETARGET_UNSAFE",
            entity: { kind: "addon", id: entry.targetId },
            file: reservation.path,
            from: prepared.oldName,
            to: prepared.newName,
        });
        throw batchConflict(report, `Addon logic ${reservation.path} не удалось безопасно перенацелить с ${prepared.oldName} на ${prepared.newName}.`);
    }
    addFileChange(changes, file, after);
    return prepared.entity;
}

function completePlan(operation, moduleName, inventory, entries, report) {
    const changes = new Map();
    const updated = new Date().toISOString();
    const mappings = mappingForEntries(entries);
    const stored = [];
    for (const entry of entries.filter((item) => item.action !== "skip")) {
        let rewritten = rewriteEntry(entry, mappings);
        rewritten = retargetDestinationAddonLogic(changes, inventory, entry, rewritten, report);
        const entity = cleanForStorage(rewritten, updated);
        const file = join(inventory.content, kindFolder(entity.kind), `${entity.id}.json`);
        if (entry.action === "replace") historyChanges(changes, inventory, entry.existing, updated);
        if (entry.action === "replace" && resolve(entry.existing.file).toLowerCase() !== resolve(file).toLowerCase()) addFileChange(changes, entry.existing.file, null);
        addFileChange(changes, file, `${JSON.stringify(entity, null, 4)}\n`);
        stored.push(entity);
        report.changes.push({
            op: entry.action,
            source: { kind: entry.entity.kind, id: entry.sourceId },
            target: { kind: entity.kind, id: entity.id },
            file: relativePath(inventory.root, file),
        });
    }
    if (stored.length) adoptionChanges(changes, inventory);
    addMissingReferenceWarnings(entries, inventory, mappings, report);
    report.mappings = entries.map((entry) => ({ source: { kind: entry.entity.kind, id: entry.sourceId }, target: { kind: entry.entity.kind, id: entry.targetId } }));
    report.totals.added = entries.filter((entry) => entry.action === "add").length;
    report.totals.replaced = entries.filter((entry) => entry.action === "replace").length;
    report.totals.skipped = entries.filter((entry) => entry.action === "skip").length;
    report.totals.written = stored.length;
    return { operation, moduleName, inventory, entries, report, stored, changes: [...changes.values()] };
}

function addMissingReferenceWarnings(entries, inventory, mappings, report) {
    const available = new Set();
    for (const entry of entries) {
        if (entry.action === "skip" && !entry.existing) continue;
        const availableEntity = entry.action === "skip" ? entry.existing.entity : entry.entity;
        const availableId = entry.action === "skip" ? entry.existing.id : entry.sourceId;
        for (const id of generatedSpellIds(availableEntity, availableId)) available.add(fold(availableEntity.kind, id));
    }
    const seen = new Set();
    for (const entry of entries.filter((item) => item.action !== "skip")) {
        for (const reference of entry.references ?? []) {
            const key = fold(reference.target.kind, reference.target.id);
            if ((mappings.has(key) && available.has(key)) || inventory.aliases.has(key)) continue;
            const warningKey = `${entry.token}:${reference.pointer}:${key}`;
            if (seen.has(warningKey)) continue;
            seen.add(warningKey);
            report.warnings.push({
                code: "LOCAL_REFERENCE_NOT_FOUND",
                source: { kind: entry.entity.kind, id: entry.targetId },
                target: { kind: reference.target.kind, id: reference.target.id },
                pointer: reference.pointer,
                message: `Локальная ссылка ${reference.target.kind}/${reference.target.id} сохранена без копирования цели.`,
            });
        }
    }
}

function normalizeImport(payload) {
    const report = emptyReport("import");
    if (!payload || typeof payload !== "object" || Array.isArray(payload) || !payload.entities || typeof payload.entities !== "object" || Array.isArray(payload.entities)) {
        addInvalid(report, "EXPORT_FORMAT_INVALID", "Это не файл экспорта студии.");
        throw invalidPayload(report, "Это не файл экспорта студии.");
    }
    const entries = [];
    for (const kind of Object.keys(payload.entities).sort((left, right) => left.localeCompare(right, "en"))) {
        const list = payload.entities[kind];
        if (Array.isArray(list)) report.totals.input += list.length;
        if (!Object.hasOwn(KINDS, kind) || !Array.isArray(list)) {
            addInvalid(report, "EXPORT_KIND_INVALID", `Раздел ${kind} не является списком известного типа.`, { kind });
            continue;
        }
        list.forEach((raw, index) => {
            const entity = normalizeEntity(raw, kind, report, { index, kind });
            if (entity) entries.push({ token: `import:${kind}:${index}`, entity, sourceId: entity.id, targetId: entity.id, action: "add" });
        });
    }
    if (report.invalid.length) throw invalidPayload(report);
    entries.sort((left, right) => `${left.entity.kind}/${left.entity.id}`.localeCompare(`${right.entity.kind}/${right.entity.id}`, "en"));
    return { entries: validateEntries(entries, report), report };
}

export function prepareImportBatch(moduleName, payload, { overwrite = false } = {}) {
    const normalized = normalizeImport(payload);
    const inventory = readModuleInventory(moduleName);
    const planned = new Map();
    for (const entry of normalized.entries) {
        const key = fold(entry.entity.kind, entry.sourceId);
        const existing = inventory.records.get(key) ?? null;
        if (existing && overwrite !== true) {
            entry.action = "skip";
            entry.existing = existing;
            normalized.report.conflicts.push({ code: "ENTITY_EXISTS", entity: { kind: entry.entity.kind, id: entry.sourceId }, overwriteAllowed: true });
            normalized.report.skipped.push({ kind: entry.entity.kind, id: entry.sourceId, reason: "exists" });
            continue;
        }
        const replace = existing && overwrite === true;
        const conflicts = collisionFor(inventory, entry, entry.sourceId, planned, replace ? existing.key : null);
        if (conflicts.length) {
            entry.action = "conflict";
            normalized.report.conflicts.push({ code: "DESTINATION_OCCUPIED", entity: { kind: entry.entity.kind, id: entry.sourceId }, conflicts });
            continue;
        }
        entry.action = replace ? "replace" : "add";
        entry.existing = existing;
        reserveEntry(entry, entry.sourceId, planned);
    }
    if (normalized.entries.some((entry) => entry.action === "conflict")) {
        normalized.report.totals.skipped = normalized.entries.filter((entry) => entry.action === "skip").length;
        throw batchConflict(normalized.report, "Импорт конфликтует с несовместимыми данными назначения.");
    }
    return completePlan("import", moduleName, inventory, normalized.entries, normalized.report);
}

function replaceTemplate(value, prefix) {
    if (typeof value === "string") return value.replace(/{p}/g, prefix);
    if (Array.isArray(value)) return value.map((entry) => replaceTemplate(entry, prefix));
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, replaceTemplate(entry, prefix)]));
}

function setDotted(target, path, value) {
    const parts = String(path).split(".");
    let current = target;
    for (const part of parts.slice(0, -1)) {
        if (current[part] === undefined) current[part] = /^\d+$/.test(part) ? [] : {};
        if (!current[part] || typeof current[part] !== "object") return false;
        current = current[part];
    }
    current[parts.at(-1)] = value;
    return true;
}

function normalizeKit(kit, prefixRaw) {
    const report = emptyReport("kit");
    if (!kit || typeof kit !== "object" || !Array.isArray(kit.entities) || !kit.entities.length) {
        addInvalid(report, "KIT_FORMAT_INVALID", "Стартовый набор не содержит записей.");
        throw invalidPayload(report, "Стартовый набор не содержит записей.");
    }
    const prefix = slugify(prefixRaw || kit.id);
    const entries = [];
    report.totals.input = kit.entities.length;
    kit.entities.forEach((raw, index) => {
        const templated = replaceTemplate(raw, prefix);
        if (raw?.kit?.links && templated && typeof templated === "object") {
            for (const [path, target] of Object.entries(raw.kit.links)) setDotted(templated, path, replaceTemplate(target, prefix));
        }
        if (templated && typeof templated === "object") {
            delete templated.note;
            delete templated.kit;
        }
        const kind = templated?.kind;
        const entity = normalizeEntity(templated, kind, report, { index, kind });
        if (entity) entries.push({ token: `kit:${index}`, entity, sourceId: entity.id, targetId: entity.id, action: "add", inputIndex: index });
    });
    if (report.invalid.length) throw invalidPayload(report);
    validateEntries(entries, report);
    return { entries, report };
}

export function prepareKitBatch(moduleName, kit, prefixRaw) {
    const normalized = normalizeKit(kit, prefixRaw);
    const inventory = readModuleInventory(moduleName);
    let suffix = 1;
    let allocated = null;
    while (!allocated) {
        const planned = new Map();
        const candidates = [];
        let blocked = false;
        for (const entry of normalized.entries) {
            const candidate = suffix === 1 ? entry.sourceId : slugify(`${entry.sourceId}-${suffix}`);
            const conflicts = collisionFor(inventory, entry, candidate, planned);
            if (conflicts.length) {
                blocked = true;
                break;
            }
            reserveEntry(entry, candidate, planned);
            candidates.push(candidate);
        }
        if (!blocked) allocated = candidates;
        else suffix += 1;
        if (suffix > 10000) throw batchConflict(normalized.report, "Не удалось зарезервировать идентификаторы набора.");
    }
    return completePlan("kit", moduleName, inventory, normalized.entries, normalized.report);
}

function sourceRecord(inventory, kind, id, { dependency = false, report = null } = {}) {
    const key = fold(kind, id);
    if (inventory.kindIssues.has(kind)) throw batchConflict(report, inventory.kindIssues.get(kind).message, { kind, id });
    if (inventory.identityIssues.has(key)) throw invalidPayload(report, `Идентификатор ${kind}/${id} неоднозначен из-за actual/virtual collision.`, { kind, id });
    const owner = inventory.aliases.get(key);
    if (owner) return inventory.records.get(owner);
    if (inventory.broken.has(key)) {
        const issue = inventory.broken.get(key);
        throw invalidPayload(report, issue.message, { kind, id, reason: issue.code ?? "BROKEN_ENTITY_JSON" });
    }
    if (dependency) {
        throw reportError("BATCH_DEPENDENCY_MISSING", 409, `Локальная зависимость ${kind}/${slugify(id)} не найдена.`, report, { kind, id: slugify(id) });
    }
    const error = new Error(`Запись ${kind}/${slugify(id)} не найдена.`);
    error.code = "ENTITY_NOT_FOUND";
    error.status = 404;
    error.details = { code: error.code, kind, id: slugify(id) };
    throw error;
}

function copyClosure(source, root, mode, report) {
    const registryFor = registryResolver();
    const pending = [root];
    const records = new Map();
    while (pending.length) {
        const record = pending.shift();
        if (records.has(record.key)) continue;
        for (const generatedId of generatedSpellIds(record.entity, record.id)) {
            const key = fold(record.kind, generatedId);
            if (source.identityIssues.has(key)) throw invalidPayload(report, `Идентификатор ${record.kind}/${generatedId} неоднозначен из-за actual/virtual collision.`, { kind: record.kind, id: generatedId });
        }
        let registry = null;
        try {
            registry = registryFor(record.entity);
            if (record.kind === "generic" && !registry) throw new Error(`Generic registry «${record.entity.registry ?? ""}» не найден.`);
        } catch (error) {
            throw invalidPayload(report, error.message, { kind: record.kind, id: record.id });
        }
        const indexed = indexEntityLocalReferences(record.entity, { registry });
        if (indexed.diagnostics.length) {
            report.invalid.push(...indexed.diagnostics);
            throw invalidPayload(report);
        }
        records.set(record.key, { ...record, registry, references: indexed.references });
        report.totals.input = records.size;
        if (mode !== "dependencies") continue;
        const dependencies = [];
        for (const reference of indexed.references) dependencies.push(sourceRecord(source, reference.target.kind, reference.target.id, { dependency: true, report }));
        dependencies.sort((left, right) => left.key.localeCompare(right.key, "en"));
        pending.push(...dependencies);
    }
    return [...records.values()];
}

function sourceAddonWarnings(source, records, report) {
    for (const record of records.filter((entry) => entry.kind === "addon")) {
        const file = join(source.root, "addon", `${record.id}.logic.ts`);
        if (!nodeFs.existsSync(file)) continue;
        const info = nodeFs.lstatSync(file);
        if (info.isSymbolicLink() || !info.isFile()) throw batchConflict(report, `Addon logic ${record.id}.logic.ts имеет неоднозначный тип.`, { path: file });
        report.warnings.push({
            code: "ADDON_LOGIC_NOT_COPIED",
            entity: { kind: "addon", id: record.id },
            message: "Пользовательский addon logic не копируется автоматически.",
        });
    }
}

function nextDependencyId(inventory, entry, planned) {
    const attempts = [entry.sourceId, `${entry.sourceId}-copy`];
    for (let counter = 2; counter < 10000; counter += 1) attempts.push(`${entry.sourceId}-copy-${counter}`);
    for (const raw of attempts) {
        const candidate = slugify(raw);
        if (!collisionFor(inventory, entry, candidate, planned).length) return candidate;
    }
    throw batchConflict(null, `Не удалось зарезервировать зависимость ${entry.entity.kind}/${entry.sourceId}.`);
}

export function prepareCopyBatch(sourceModule, kind, id, targetModule, newId, { overwrite = false, mode = "entity" } = {}) {
    if (!Object.hasOwn(KINDS, kind)) {
        const error = new Error(`Неизвестный тип контента: ${kind}`);
        error.code = "ENTITY_NOT_FOUND";
        error.status = 404;
        throw error;
    }
    if (!COPY_MODES.has(mode)) throw invalidCopyMode(mode);
    const report = emptyReport("copy");
    const source = readModuleInventory(sourceModule, { source: true });
    const root = sourceRecord(source, kind, id);
    const closure = copyClosure(source, root, mode, report);
    sourceAddonWarnings(source, closure, report);
    const inventory = readModuleInventory(targetModule);
    const rootRecord = closure.find((record) => record.key === root.key);
    const ordered = [rootRecord, ...closure.filter((record) => record.key !== root.key).sort((left, right) => left.key.localeCompare(right.key, "en"))];
    const entries = ordered.map((record, index) => ({
        token: `copy:${index}:${record.key}`,
        entity: cloneJson(record.entity),
        references: record.references,
        registry: record.registry,
        sourceId: record.id,
        targetId: record.id,
        action: "add",
        isRoot: record.key === root.key,
    }));
    report.totals.input = entries.length;
    const planned = new Map();
    const rootEntry = entries[0];
    const requested = typeof newId === "string" ? newId.trim() : String(newId ?? "").trim();
    let rootId = requested ? slugify(requested) : root.id;
    if (!requested && sourceModule === targetModule) rootId = nextDependencyId(inventory, rootEntry, planned);
    const existing = inventory.records.get(fold(rootEntry.entity.kind, rootId)) ?? null;
    const replace = existing && overwrite === true;
    const rootConflicts = collisionFor(inventory, rootEntry, rootId, planned, replace ? existing.key : null);
    if (rootConflicts.length) {
        report.conflicts.push({ code: "COPY_DESTINATION_OCCUPIED", entity: { kind: rootEntry.entity.kind, id: rootId }, conflicts: rootConflicts });
        if (existing && rootConflicts.every((item) => item.ownerKey === existing.key)) throw copyDestinationConflict(report, rootEntry.entity.kind, rootId);
        throw batchConflict(report, `Назначение ${rootEntry.entity.kind}/${rootId} занято несовместимыми данными.`, { kind: rootEntry.entity.kind, id: rootId });
    }
    if (existing && overwrite !== true) {
        report.conflicts.push({ code: "ENTITY_EXISTS", entity: { kind: rootEntry.entity.kind, id: rootId }, overwriteAllowed: true });
        throw copyDestinationConflict(report, rootEntry.entity.kind, rootId);
    }
    rootEntry.action = replace ? "replace" : "add";
    rootEntry.existing = existing;
    reserveEntry(rootEntry, rootId, planned);
    for (const entry of entries.slice(1)) reserveEntry(entry, nextDependencyId(inventory, entry, planned), planned);
    const plan = completePlan("copy", targetModule, inventory, entries, report);
    plan.sourceModule = sourceModule;
    plan.rootKey = rootEntry.token;
    return plan;
}

function parentDirectories(plan, lockContext) {
    const roots = new Map();
    const rootPath = resolve(plan.inventory.root).toLowerCase();
    for (const change of plan.changes) {
        let directory = dirname(change.file);
        while (resolve(directory).toLowerCase() !== rootPath) {
            const key = resolve(directory).toLowerCase();
            if (!key.startsWith(`${rootPath}${sep}`)) break;
            if (!roots.has(key)) roots.set(key, { directory, existed: safeDirectory(directory) });
            directory = dirname(directory);
        }
    }
    for (const lock of lockContext?.locks ?? []) {
        if (lock.moduleName !== plan.moduleName || !lock.parentCreated || !lock.parentDirectory) continue;
        const key = resolve(lock.parentDirectory).toLowerCase();
        if (roots.has(key)) roots.get(key).existed = false;
    }
    return [...roots.values()].sort((left, right) => left.directory.length - right.directory.length);
}

function encodeState(state) {
    return state.type === "file" ? { type: "file", data: state.bytes.toString("base64") } : { type: "missing" };
}

function decodeState(state, label) {
    if (state?.type === "missing") return { type: "missing", bytes: null };
    if (state?.type === "file" && typeof state.data === "string" && /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(state.data)) {
        const bytes = Buffer.from(state.data, "base64");
        if (bytes.toString("base64") === state.data) return { type: "file", bytes };
    }
    throw new Error(`Unsafe batch journal state: ${label}`);
}

function journalDirectory(moduleName) {
    return join(moduleRoot(moduleName), "content", TRANSACTION_DIRECTORY);
}

function safeJournalPath(root, path) {
    if (typeof path !== "string" || !path || path.startsWith("/") || path.split("/").includes("..")) throw new Error(`Unsafe batch journal path: ${path}`);
    const file = resolve(root, ...path.split("/"));
    const resolvedRoot = resolve(root).toLowerCase();
    if (!file.toLowerCase().startsWith(`${resolvedRoot}${sep}`)) throw new Error(`Unsafe batch journal path: ${path}`);
    return file;
}

function persistPlan(plan, lockContext) {
    const directory = journalDirectory(plan.moduleName);
    if (nodeFs.existsSync(directory)) throw reportError("BATCH_RECOVERY_REQUIRED", 409, "Найдена незавершённая batch-транзакция.", plan.report, { transaction: relativePath(plan.inventory.root, directory) });
    const directories = parentDirectories(plan, lockContext);
    nodeFs.mkdirSync(directory);
    const journal = {
        tool: "tswow-content-studio",
        kind: TRANSACTION_KIND,
        version: TRANSACTION_VERSION,
        phase: "prepared",
        operation: plan.operation,
        changes: plan.changes.map((change) => ({ path: relativePath(plan.inventory.root, change.file), before: encodeState(change.before), after: encodeState(change.after) })),
        directories: directories.map((entry) => ({ path: relativePath(plan.inventory.root, entry.directory), existed: entry.existed })),
    };
    try {
        writeFileAtomic(join(directory, TRANSACTION_JOURNAL), `${JSON.stringify(journal, null, 4)}\n`, { encoding: "utf8" });
    } catch (error) {
        try { nodeFs.rmSync(directory, { recursive: true, force: true }); } catch { /* original error wins */ }
        throw error;
    }
    return { directory, journal, directories };
}

function readJournal(moduleName) {
    const root = moduleRoot(moduleName);
    const directory = journalDirectory(moduleName);
    const file = join(directory, TRANSACTION_JOURNAL);
    if (!nodeFs.existsSync(file)) throw reportError("BATCH_RECOVERY_CONFLICT", 409, "Batch journal отсутствует или повреждён.", null, { transaction: relativePath(root, directory) });
    let names;
    try {
        const directoryInfo = nodeFs.lstatSync(directory);
        if (directoryInfo.isSymbolicLink() || !directoryInfo.isDirectory()) throw new Error("transaction path is not a regular directory");
        const journalInfo = nodeFs.lstatSync(file);
        if (journalInfo.isSymbolicLink() || !journalInfo.isFile()) throw new Error("journal is not a regular file");
        names = nodeFs.readdirSync(directory);
    } catch (error) {
        throw reportError("BATCH_RECOVERY_CONFLICT", 409, `Batch transaction небезопасна: ${error.message}`, null, { transaction: relativePath(root, directory) });
    }
    const unexpected = names.filter((name) => {
        if (name === TRANSACTION_JOURNAL) return false;
        return !isAtomicTemporaryFile(directory, name);
    });
    if (unexpected.length) {
        throw reportError("BATCH_RECOVERY_CONFLICT", 409, "В batch transaction найдены неизвестные файлы.", null, {
            transaction: relativePath(root, directory),
            files: unexpected,
        });
    }
    let raw;
    try { raw = JSON.parse(nodeFs.readFileSync(file, "utf8")); }
    catch (error) { throw reportError("BATCH_RECOVERY_CONFLICT", 409, `Batch journal не читается: ${error.message}`, null); }
    if (raw?.tool !== "tswow-content-studio" || raw.kind !== TRANSACTION_KIND || raw.version !== TRANSACTION_VERSION || !["prepared", "committed"].includes(raw.phase) || !Array.isArray(raw.changes) || !Array.isArray(raw.directories)) {
        throw reportError("BATCH_RECOVERY_CONFLICT", 409, "Batch journal имеет неизвестный формат.", null);
    }
    try {
        return {
            root,
            directory,
            file,
            raw,
            phase: raw.phase,
            changes: raw.changes.map((change) => ({ file: safeJournalPath(root, change.path), before: decodeState(change.before, `${change.path} before`), after: decodeState(change.after, `${change.path} after`) })),
            directories: raw.directories.map((entry) => ({ directory: safeJournalPath(root, entry.path), existed: entry.existed === true })),
        };
    } catch (error) {
        if (error?.code === "BATCH_RECOVERY_CONFLICT") throw error;
        throw reportError("BATCH_RECOVERY_CONFLICT", 409, `Batch journal небезопасен: ${error.message}`, null);
    }
}

function currentDirectory(directory) {
    if (!nodeFs.existsSync(directory)) return false;
    try {
        const info = nodeFs.lstatSync(directory);
        return !info.isSymbolicLink() && info.isDirectory() ? true : null;
    } catch { return null; }
}

function recoveryConflict(files) {
    return reportError("BATCH_RECOVERY_CONFLICT", 409, `Файлы изменены вручную после прерванной batch-транзакции: ${files.join(", ")}`, null, { files });
}

function markCleanupParents(transaction, lockContext) {
    const missing = new Set(transaction.directories.filter((entry) => !entry.existed).map((entry) => resolve(entry.directory).toLowerCase()));
    for (const lock of lockContext?.locks ?? []) {
        if (lock.parentDirectory && missing.has(resolve(lock.parentDirectory).toLowerCase())) lock.parentCreated = true;
    }
}

function restoreBefore(transaction, lockContext) {
    const conflicts = [];
    for (const change of transaction.changes) {
        const current = fileState(change.file);
        if (!sameFileState(current, change.before) && !sameFileState(current, change.after)) conflicts.push(change.file);
    }
    for (const entry of transaction.directories) {
        const current = currentDirectory(entry.directory);
        if (current !== true && current !== (entry.existed ? true : false)) conflicts.push(entry.directory);
    }
    if (conflicts.length) throw recoveryConflict(conflicts);
    for (const entry of transaction.directories.filter((item) => item.existed)) nodeFs.mkdirSync(entry.directory, { recursive: true });
    for (const change of transaction.changes) {
        if (change.before.type === "file") {
            nodeFs.mkdirSync(dirname(change.file), { recursive: true });
            writeFileAtomic(change.file, change.before.bytes);
        } else if (nodeFs.existsSync(change.file)) nodeFs.rmSync(change.file, { force: true });
    }
    nodeFs.rmSync(transaction.directory, { recursive: true, force: true });
    for (const entry of transaction.directories.filter((item) => !item.existed).sort((left, right) => right.directory.length - left.directory.length)) {
        try { nodeFs.rmdirSync(entry.directory); } catch { /* preserve manual/non-empty data and active lock parent */ }
    }
    markCleanupParents(transaction, lockContext);
}

function recoverBatchUnlocked(moduleName, lockContext) {
    const directory = journalDirectory(moduleName);
    if (!nodeFs.existsSync(directory)) return { recovered: false, action: "none" };
    const journal = join(directory, TRANSACTION_JOURNAL);
    if (!nodeFs.existsSync(journal)) {
        let names;
        try {
            const info = nodeFs.lstatSync(directory);
            if (info.isSymbolicLink() || !info.isDirectory()) throw new Error("transaction path is not a regular directory");
            names = nodeFs.readdirSync(directory);
        }
        catch (error) { throw reportError("BATCH_RECOVERY_CONFLICT", 409, `Не удалось проверить pre-journal batch: ${error.message}`, null); }
        if (names.every((name) => isAtomicTemporaryFile(directory, name))) {
            nodeFs.rmSync(directory, { recursive: true, force: true });
            return { recovered: true, action: "discarded-pre-journal" };
        }
        throw reportError("BATCH_RECOVERY_CONFLICT", 409, "В pre-journal batch найдены неизвестные файлы.", null, { files: names });
    }
    const transaction = readJournal(moduleName);
    if (transaction.phase === "committed") {
        const conflicts = transaction.changes.filter((change) => !sameFileState(fileState(change.file), change.after)).map((change) => change.file);
        if (conflicts.length) throw recoveryConflict(conflicts);
        nodeFs.rmSync(transaction.directory, { recursive: true, force: true });
        return { recovered: true, action: "cleaned-committed" };
    }
    restoreBefore(transaction, lockContext);
    return { recovered: true, action: "rolled-back" };
}

function applyPlan(plan, lockContext, { faults = {} } = {}) {
    faults.beforeJournal?.({ plan });
    const persisted = persistPlan(plan, lockContext);
    const transaction = { ...persisted, changes: plan.changes };
    try {
        let index = 0;
        const writes = plan.changes.filter((change) => change.after.type === "file");
        const removals = plan.changes.filter((change) => change.after.type === "missing");
        for (const change of [...writes, ...removals]) {
            faults.beforeChange?.({ index, change });
            if (change.after.type === "file") {
                nodeFs.mkdirSync(dirname(change.file), { recursive: true });
                writeFileAtomic(change.file, change.after.bytes);
            } else if (nodeFs.existsSync(change.file)) nodeFs.rmSync(change.file, { force: true });
            faults.afterChange?.({ index, change });
            index += 1;
        }
        faults.beforeCommit?.({ plan });
        persisted.journal.phase = "committed";
        writeFileAtomic(join(persisted.directory, TRANSACTION_JOURNAL), `${JSON.stringify(persisted.journal, null, 4)}\n`, { encoding: "utf8" });
        faults.afterCommit?.({ plan });
        try { nodeFs.rmSync(persisted.directory, { recursive: true, force: true }); } catch { /* recovery only */ }
    } catch (error) {
        let rollbackError;
        try {
            const disk = readJournal(plan.moduleName);
            if (disk.phase === "prepared") restoreBefore(disk, lockContext);
        } catch (caught) { rollbackError = caught; }
        if (rollbackError) error.rollbackError = rollbackError;
        throw error;
    }
    return plan;
}

function remapBusy(error) {
    if (error?.code !== "RENAME_BUSY") throw error;
    error.code = "BATCH_BUSY";
    error.details = { ...(error.details ?? {}), code: error.code };
    throw error;
}

function runLocked(requests, modulesToRecover, prepare, options) {
    try {
        return withEntityWriteLocks(requests, (lockContext) => {
            for (const moduleName of [...new Set(modulesToRecover)].sort((left, right) => left.localeCompare(right, "en"))) recoverBatchUnlocked(moduleName, lockContext);
            const plan = prepare();
            if (!plan.changes.length) return plan;
            return applyPlan(plan, lockContext, options);
        }, { allowPendingBatch: true });
    } catch (error) { return remapBusy(error); }
}

export function runImportBatch(moduleName, payload, { overwrite = false, faults = {} } = {}) {
    const validated = normalizeImport(payload);
    assertModule(moduleName);
    const hasAddon = validated.entries.some((entry) => entry.entity.kind === "addon");
    const plan = runLocked([{ moduleName, kind: hasAddon ? "addon" : "" }], [moduleName], () => prepareImportBatch(moduleName, payload, { overwrite }), { faults });
    return {
        added: plan.report.totals.added,
        replaced: plan.report.totals.replaced,
        skipped: plan.report.totals.skipped,
        report: plan.report,
    };
}

export function runKitBatch(moduleName, kit, prefixRaw, { faults = {} } = {}) {
    const validated = normalizeKit(kit, prefixRaw);
    assertModule(moduleName);
    const hasAddon = validated.entries.some((entry) => entry.entity.kind === "addon");
    const plan = runLocked([{ moduleName, kind: hasAddon ? "addon" : "" }], [moduleName], () => prepareKitBatch(moduleName, kit, prefixRaw), { faults });
    return { entities: plan.stored, report: plan.report };
}

export function runCopyBatch(sourceModule, kind, id, targetModule, newId, { overwrite = false, mode = "entity", faults = {} } = {}) {
    if (!Object.hasOwn(KINDS, kind)) {
        const error = new Error(`Неизвестный тип контента: ${kind}`);
        error.code = "ENTITY_NOT_FOUND";
        error.status = 404;
        throw error;
    }
    if (!COPY_MODES.has(mode)) throw invalidCopyMode(mode);
    assertModule(sourceModule);
    assertModule(targetModule);
    const needsAddon = kind === "addon" || mode === "dependencies";
    const requests = [
        { moduleName: sourceModule, kind: needsAddon ? "addon" : kind },
        { moduleName: targetModule, kind: needsAddon ? "addon" : kind },
    ];
    const plan = runLocked(requests, [sourceModule, targetModule], () => prepareCopyBatch(sourceModule, kind, id, targetModule, newId, { overwrite, mode }), { faults });
    const rootEntry = plan.entries.find((entry) => entry.token === plan.rootKey);
    const entity = plan.stored.find((item) => item.kind === rootEntry.entity.kind && item.id === rootEntry.targetId);
    return {
        entity,
        copied: plan.stored.map((item) => ({ kind: item.kind, id: item.id })),
        report: plan.report,
    };
}

export function recoverBatchTransaction(moduleName) {
    if (!nodeFs.existsSync(journalDirectory(moduleName))) return { recovered: false, action: "none" };
    try {
        return withEntityWriteLocks([{ moduleName, kind: "addon" }], (lockContext) => recoverBatchUnlocked(moduleName, lockContext), { allowPendingBatch: true });
    } catch (error) { return remapBusy(error); }
}
