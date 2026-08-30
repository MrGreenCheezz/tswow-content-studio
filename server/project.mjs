// Работа с модулями tswow: список, создание, хранение контента и запись кода.
//
// Источник правды — JSON-файлы в <модуль>/content. Код в
// <модуль>/datascripts/generated полностью пересобирается при каждом
// сохранении, поэтому его всегда можно удалить и получить заново.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { installPaths, loadConfig, STUDIO_ROOT } from "./config.mjs";
import { KINDS, slugify } from "../shared/model.mjs";
import { locText } from "../shared/locales.mjs";
import { localizeCode } from "./codegen/emit.mjs";
import { acquireProcessLock, cleanupAtomicTemps, releaseProcessLock, writeFileAtomic } from "./atomic.mjs";
import { runCopyBatch, runImportBatch, runKitBatch } from "./batch.mjs";

const STUDIO_MARKER = "content";
const GENERATED_DIR = join("datascripts", "generated");
const GENERATED_STAGING_PREFIX = ".studio-generated-";
const GENERATED_BACKUP_SUFFIX = "-backup";
const GENERATED_NO_PREVIOUS_SUFFIX = "-no-previous";
const GENERATED_COMMITTED_SUFFIX = "-committed";
const GENERATED_MANIFEST = ".studio-manifest.json";
const GENERATED_ENTRYPOINT_SNAPSHOT = ".studio-entrypoint.json";
const GENERATED_PUBLICATION_LOCK = ".studio-generated.lock";
const VALIDATION_STAGING_PREFIX = ".studio-validate-";
const CONTENT_WRITE_LOCK = ".studio-content.lock";

function studioVersion() {
    try {
        return String(JSON.parse(readFileSync(join(STUDIO_ROOT, "package.json"), "utf8")).version || "unknown");
    } catch {
        return "unknown";
    }
}

const STUDIO_VERSION = studioVersion();

function modulesDir() {
    return installPaths().modules;
}

/**
 * Имя модуля из запроса. basename() пропускал «.» и «..» — по такому «имени»
 * запись уходила в корень инсталяции, поэтому проверяем имя целиком.
 */
export function modulePath(name) {
    const safe = String(name ?? "");
    if (!/^[A-Za-z0-9._-]+$/.test(safe) || safe.startsWith(".")) throw new Error(`Недопустимое имя модуля: ${name}`);
    return join(modulesDir(), safe);
}

/** Тип контента из запроса: только собственные ключи KINDS («constructor» и «__proto__» — не типы). */
function checkKind(kind) {
    if (!Object.hasOwn(KINDS, kind)) throw new Error(`Неизвестный тип контента: ${kind}`);
    return kind;
}

/** Все модули инсталяции с признаком «есть контент студии». */
export function listModules() {
    const root = modulesDir();
    if (!existsSync(root)) return [];
    const modules = [];
    for (const name of readdirSync(root)) {
        // Validate создаёт sibling с той же структурой, что настоящий модуль.
        // Даже если Windows временно не дал его удалить, это не пользовательский
        // модуль и он не должен мелькать в chooser или шаблонах createModule.
        if (name.startsWith(VALIDATION_STAGING_PREFIX)) continue;
        const path = join(root, name);
        let info;
        try {
            info = statSync(path);
        } catch {
            continue;
        }
        if (!info.isDirectory()) continue;
        try {
            recoverGenerated(name, { skipBusy: true });
        } catch (error) {
            // Не скрываем модуль из списка из-за cleanup, но и не удаляем
            // неоднозначные backup: следующая Generate повторит recovery и
            // вернёт ошибку, сохранив все аварийные копии для ручного разбора.
            console.warn(`[studio] generated recovery failed for "${name}": ${error.message}`);
        }
        const contentDir = join(path, STUDIO_MARKER);
        modules.push({
            name,
            path,
            hasDatascripts: existsSync(join(path, "datascripts")),
            hasLivescripts: existsSync(join(path, "livescripts")),
            hasAddon: existsSync(join(path, "addon")),
            managed: existsSync(contentDir),
            counts: existsSync(contentDir) ? countEntities(contentDir) : {},
        });
    }
    return modules.sort((left, right) => {
        if (left.managed !== right.managed) return left.managed ? -1 : 1;
        return left.name.localeCompare(right.name, "ru");
    });
}

function countEntities(contentDir) {
    const counts = {};
    for (const kind of Object.keys(KINDS)) {
        // Экраны интерфейса лежат в content/ui (см. kindFolder), но у модулей,
        // собранных прежней версией студии, они ещё могут быть в content/addon.
        const files = new Set();
        for (const folder of [kindFolder(kind), kind]) {
            const dir = join(contentDir, folder);
            if (!existsSync(dir)) continue;
            for (const file of readdirSync(dir)) {
                // tswow кладёт рядом tsconfig.json; это не запись Studio. При
                // смешанном legacy/current дереве одинаковое имя считаем один раз.
                if (file.endsWith(".json") && isEntityFile(join(dir, file))) files.add(file);
            }
        }
        if (files.size > 0) counts[kind] = files.size;
    }
    return counts;
}

// ── Шаблоны файлов нового модуля ────────────────────────────────────────────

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

/** Берёт настоящий шаблон из соседнего модуля — так надёжнее любых констант. */
function templateFrom(relative, fallback) {
    for (const module of listModules()) {
        const candidate = join(module.path, relative);
        if (existsSync(candidate)) {
            try {
                return readFileSync(candidate, "utf8");
            } catch {
                /* попробуем следующий модуль */
            }
        }
    }
    return fallback;
}

export function createModule(rawName, { description = "" } = {}) {
    const name = slugify(rawName);
    const path = modulePath(name);
    if (existsSync(path)) throw new Error(`Модуль «${name}» уже существует.`);

    mkdirSync(join(path, "datascripts"), { recursive: true });
    mkdirSync(join(path, STUDIO_MARKER), { recursive: true });

    writeFileAtomic(join(path, "datascripts", "datascripts.conf"), templateFrom(join("datascripts", "datascripts.conf"), DATASCRIPTS_CONF), { encoding: "utf8" });
    writeFileAtomic(join(path, "datascripts", "tsconfig.json"), templateFrom(join("datascripts", "tsconfig.json"), ENDPOINT_TSCONFIG), { encoding: "utf8" });
    const moduleTsconfig = templateFrom("tsconfig.json", "");
    if (moduleTsconfig) writeFileAtomic(join(path, "tsconfig.json"), moduleTsconfig, { encoding: "utf8" });

    writeFileAtomic(
        join(path, STUDIO_MARKER, "studio.json"),
        `${JSON.stringify({ name, description, tool: "tswow-content-studio", version: 1 }, null, 4)}\n`,
        { encoding: "utf8" },
    );
    return { name, path };
}

/** Помечает существующий модуль как управляемый студией. */
export function adoptModule(name) {
    const path = modulePath(name);
    if (!existsSync(path)) throw new Error(`Модуль «${name}» не найден.`);
    const contentDir = join(path, STUDIO_MARKER);
    if (!existsSync(contentDir)) mkdirSync(contentDir, { recursive: true });
    const marker = join(contentDir, "studio.json");
    if (!existsSync(marker)) {
        writeFileAtomic(marker, `${JSON.stringify({ name, tool: "tswow-content-studio", version: 1 }, null, 4)}\n`, { encoding: "utf8" });
    }
    if (!existsSync(join(path, "datascripts"))) {
        mkdirSync(join(path, "datascripts"), { recursive: true });
        writeFileAtomic(join(path, "datascripts", "datascripts.conf"), templateFrom(join("datascripts", "datascripts.conf"), DATASCRIPTS_CONF), { encoding: "utf8" });
        writeFileAtomic(join(path, "datascripts", "tsconfig.json"), templateFrom(join("datascripts", "tsconfig.json"), ENDPOINT_TSCONFIG), { encoding: "utf8" });
    }
    return { name, path };
}

// ── Сущности контента ───────────────────────────────────────────────────────

/**
 * Папка записей раздела внутри content/. У экранов интерфейса она называется «ui»,
 * а не «addon»: tswow рекурсивно ищет в модуле папки datascripts/livescripts/addon/
 * assets/shared/... и КАЖДУЮ такую заводит как отдельный эндпоинт. Из-за этого
 * <модуль>/content/addon превращался в самостоятельный аддон «<модуль>.content»
 * (tswow клал туда addon.ts со строкой «Hello from …», global.d.ts и tsconfig.json)
 * и собирал его в клиент — рядом с настоящим аддоном модуля.
 */
const KIND_FOLDERS = { addon: "ui" };
function kindFolder(kind) {
    const checked = checkKind(kind);
    return KIND_FOLDERS[checked] ?? checked;
}

/**
 * Похож ли файл на запись студии. В папке записей могут лежать и чужие json
 * (tswow кладёт tsconfig.json в свои эндпоинты) — без этой проверки такой файл
 * попадал в список как запись без идентификатора, и сборка аддона делала из него
 * «undefined.logic.ts».
 */
function isEntityFile(file) {
    try {
        const data = JSON.parse(readFileSync(file, "utf8"));
        return Boolean(data && typeof data === "object" && typeof data.kind === "string" && data.id);
    } catch {
        return false;
    }
}

/** Разовый переезд записей из старой content/addon в content/ui. */
function migrateKindFolder(moduleName, kind, target) {
    if (checkKind(kind) !== "addon") return;
    const old = join(modulePath(moduleName), STUDIO_MARKER, "addon");
    if (!existsSync(old)) return;
    // Переносим только записи студии: tsconfig.json там создал tswow — по расширению
    // он неотличим от записи, поэтому смотрим внутрь.
    const files = readdirSync(old).filter((name) => name.endsWith(".json") && isEntityFile(join(old, name)));
    if (!files.length) return;
    mkdirSync(target, { recursive: true });
    for (const name of files) {
        const to = join(target, name);
        if (!existsSync(to)) renameSync(join(old, name), to);
    }
}

function kindDir(moduleName, kind, { migrate = true } = {}) {
    const dir = join(modulePath(moduleName), STUDIO_MARKER, kindFolder(kind));
    if (migrate) migrateKindFolder(moduleName, kind, dir);
    return dir;
}

function entityReadDirs(moduleName, kind, { migrate = true } = {}) {
    const current = kindDir(moduleName, kind, { migrate });
    if (migrate || checkKind(kind) !== "addon") return [current];
    // Read-only Generate/Validate still see legacy screens, but do not move them.
    const legacy = join(modulePath(moduleName), STUDIO_MARKER, "addon");
    return current === legacy ? [current] : [current, legacy];
}

export function listEntities(moduleName, kind, { migrate = true } = {}) {
    const entities = [];
    const seenFiles = new Set();
    for (const dir of entityReadDirs(moduleName, kind, { migrate })) {
        if (!existsSync(dir)) continue;
        for (const file of readdirSync(dir)) {
            if (!file.endsWith(".json") || seenFiles.has(file)) continue;
            try {
                const data = JSON.parse(readFileSync(join(dir, file), "utf8"));
                // Чужой json (например tsconfig.json от tswow) записью не считается:
                // иначе он попадал в списки как безымянная запись и шёл в сборку.
                if (!data || typeof data !== "object" || !data.id || typeof data.kind !== "string") continue;
                seenFiles.add(file); // актуальная content/ui-версия выигрывает у legacy
                entities.push(data);
            } catch (error) {
                seenFiles.add(file);
                entities.push({ id: file.replace(/\.json$/, ""), broken: true, error: error.message });
            }
        }
    }
    return entities.sort((left, right) => (left.id ?? "").localeCompare(right.id ?? "", "ru"));
}

export function listAllEntities(moduleName, { migrate = true } = {}) {
    const all = {};
    for (const kind of Object.keys(KINDS)) all[kind] = listEntities(moduleName, kind, { migrate });
    return all;
}

export function readEntity(moduleName, kind, id) {
    const file = join(kindDir(moduleName, kind), `${slugify(id)}.json`);
    if (!existsSync(file)) return undefined;
    return JSON.parse(readFileSync(file, "utf8"));
}

const HISTORY_LIMIT = 20;

/** Папка истории: content/.history/<kind>/<id>/<время>.json */
function historyDir(moduleName, kind, id) {
    // kind и id приходят прямо из адреса запроса — без проверки отсюда читался бы любой файл
    return join(modulePath(moduleName), STUDIO_MARKER, ".history", kindFolder(kind), slugify(id));
}

function conflictError(moduleName, kind, id) {
    const error = new Error(`Запись «${id}» в модуле «${moduleName}» уже существует.`);
    error.status = 409;
    error.details = { module: moduleName, kind, id };
    return error;
}

function pruneHistorySnapshots(moduleName, kind, id) {
    try {
        const history = historyDir(moduleName, kind, id);
        const versions = readdirSync(history).filter((name) => name.endsWith(".json")).sort();
        for (const stale of versions.slice(0, Math.max(0, versions.length - HISTORY_LIMIT))) rmSync(join(history, stale));
    } catch {
        /* ограничение истории не должно превращать успешную запись в ошибку */
    }
}

function saveHistorySnapshot(moduleName, kind, id, file, { required = false } = {}) {
    if (!existsSync(file)) return "";
    try {
        const previous = readFileSync(file, "utf8");
        const history = historyDir(moduleName, kind, id);
        mkdirSync(history, { recursive: true });
        const base = new Date().toISOString().replace(/[:.]/g, "-");
        let stamp = base;
        for (let counter = 2; existsSync(join(history, `${stamp}.json`)); counter++) stamp = `${base}-${counter}`;
        const snapshot = join(history, `${stamp}.json`);
        // Неполный snapshot не должен выглядеть как доступная версия.
        writeFileAtomic(snapshot, previous, { encoding: "utf8" });
        // Для обязательного snapshot очистка откладывается до успешной замены:
        // ошибка commit не должна заодно удалить старую версию истории.
        if (!required) pruneHistorySnapshots(moduleName, kind, id);
        return snapshot;
    } catch (error) {
        if (required) throw error;
        return "";
    }
}

export function saveEntity(moduleName, entity, { onConflict = "suffix", requireHistory = false } = {}) {
    const kind = entity.kind;
    const dir = kindDir(moduleName, kind);
    mkdirSync(dir, { recursive: true });
    // Имя может быть заполнено на любом языке: у англоязычного русского попросту нет,
    // а идентификатор ему всё равно нужен.
    let id = slugify(entity.id || locText(entity.name, loadConfig().primaryLocale) || "content");
    // previousId — под каким именем запись лежит на диске сейчас. Без него смена
    // идентификатора создавала ВТОРУЮ запись, а первая оставалась в модуле и дальше
    // собиралась (в аддоне это выглядело как «каждая сборка делает новое окно»).
    const previousId = entity.previousId ? slugify(entity.previousId) : "";
    let renamedFrom = "";
    // Разные названия дают один идентификатор («Кольцо огня» и «Кольцо, огня»), и новая
    // запись затирала чужую. Своим считается файл, из которого запись пришла: у неё есть
    // updated и совпадающий previousId. Всё остальное — чужая запись, её не трогаем.
    const ownFile = Boolean(entity.updated) && (!previousId || previousId === id);
    if (!ownFile && existsSync(join(dir, `${id}.json`))) {
        if (onConflict === "error") throw conflictError(moduleName, kind, id);
        if (onConflict !== "overwrite") {
            const base = id;
            for (let counter = 2; existsSync(join(dir, `${id}.json`)); counter++) id = `${base}-${counter}`;
            renamedFrom = base;
        }
    }
    const file = join(dir, `${id}.json`);

    // Предыдущая версия уходит в историю — к ней можно вернуться.
    const historySnapshot = saveHistorySnapshot(moduleName, kind, id, file, { required: requireHistory });

    const stored = { ...entity, id, kind, updated: new Date().toISOString() };
    // Служебные поля обмена с формой: клиент присылает обратно то, что получил,
    // и без чистки они бы накапливались в самом файле записи.
    delete stored.previousId;
    delete stored.renamedFrom;
    delete stored.movedFrom;
    try {
        const serialized = `${JSON.stringify(stored, null, 4)}\n`;
        writeFileAtomic(file, serialized, { encoding: "utf8" });
    } catch (error) {
        // Обязательный snapshot относится только к успешной замене. Если commit
        // не состоялся, убираем именно созданную здесь версию, не затрагивая старые.
        if (requireHistory && historySnapshot) {
            try { rmSync(historySnapshot, { force: true }); } catch { /* исходная ошибка важнее cleanup */ }
        }
        throw error;
    }
    if (requireHistory) pruneHistorySnapshots(moduleName, kind, id);
    // Переезд: старый файл убираем последним, уже после удачной записи нового.
    let movedFrom = "";
    if (previousId && previousId !== id) {
        const old = join(dir, `${previousId}.json`);
        if (existsSync(old)) {
            rmSync(old);
            movedFrom = previousId;
        }
    }
    if (!renamedFrom && !movedFrom) return stored;
    return { ...stored, ...(renamedFrom ? { renamedFrom } : {}), ...(movedFrom ? { movedFrom } : {}) };
}

/** Список сохранённых версий записи (новые первыми). */
export function listHistory(moduleName, kind, id) {
    const history = historyDir(moduleName, kind, id);
    if (!existsSync(history)) return [];
    return readdirSync(history)
        .filter((name) => name.endsWith(".json"))
        .sort()
        .reverse()
        .map((name) => ({ stamp: name.replace(/\.json$/, ""), when: name.replace(/\.json$/, "").replace(/-(\d\d)-(\d\d)-(\d\d\d)Z$/, ":$1:$2Z") }));
}

/** Возвращает содержимое версии (без восстановления). */
export function readHistory(moduleName, kind, id, stamp) {
    const name = String(stamp ?? "");
    if (!/^[A-Za-z0-9-]+$/.test(name)) throw new Error("Версия не найдена.");
    const file = join(historyDir(moduleName, kind, id), `${name}.json`);
    if (!existsSync(file)) throw new Error("Версия не найдена.");
    return JSON.parse(readFileSync(file, "utf8"));
}

/** Все записи модуля одним документом — для переноса. */
export function exportModule(moduleName, { migrate = false } = {}) {
    return {
        tool: "tswow-content-studio",
        format: 1,
        module: moduleName,
        exported: new Date().toISOString(),
        entities: listAllEntities(moduleName, { migrate }),
    };
}

/**
 * Вливает записи из экспорта. Совпадающие id по умолчанию не трогаем —
 * так случайный повторный импорт ничего не портит.
 */
export function importModule(moduleName, payload, { overwrite = false, faults = {} } = {}) {
    return runImportBatch(moduleName, payload, { overwrite, faults });
}

/** Копия записи в другой модуль (или в этот же под новым id). */
export function copyEntity(moduleName, kind, id, targetModule, newId, { overwrite = false, mode = "entity", faults = {} } = {}) {
    const result = runCopyBatch(moduleName, kind, id, targetModule, newId, { overwrite, mode, faults });
    Object.defineProperties(result.entity, {
        copied: { value: result.copied, enumerable: false },
        report: { value: result.report, enumerable: false },
    });
    return result.entity;
}

export function deleteEntity(moduleName, kind, id) {
    const file = join(kindDir(moduleName, kind), `${slugify(id)}.json`);
    if (existsSync(file)) rmSync(file);
    // История удалённой записи сиротеет: восстанавливать её нечем, в списки она
    // больше не попадёт, а место занимает. Раньше такие папки копились навсегда.
    const history = historyDir(moduleName, kind, id);
    if (existsSync(history)) rmSync(history, { recursive: true, force: true });
}

// ── Запись сгенерированного кода ────────────────────────────────────────────

export function generatedDir(moduleName) {
    return join(modulePath(moduleName), GENERATED_DIR);
}

function generatedSwapDirectories(parent) {
    if (!existsSync(parent)) return [];
    return readdirSync(parent).filter((name) => {
        if (!name.startsWith(GENERATED_STAGING_PREFIX)) return false;
        try {
            return statSync(join(parent, name)).isDirectory();
        } catch {
            return false;
        }
    });
}

function entryPointSnapshotPath(directory) {
    return join(directory, GENERATED_ENTRYPOINT_SNAPSHOT);
}

function journalEntryPointState(snapshot) {
    return {
        exists: snapshot.exists,
        file: snapshot.file,
        bytes: snapshot.file ? snapshot.bytes.toString("base64") : null,
    };
}

function parseJournalEntryPointState(value, entry) {
    if (
        !value ||
        typeof value.exists !== "boolean" ||
        typeof value.file !== "boolean" ||
        (value.file && (!value.exists || typeof value.bytes !== "string")) ||
        (!value.file && value.bytes !== null)
    ) {
        throw new Error("invalid generated entrypoint recovery snapshot");
    }
    const bytes = value.file ? Buffer.from(value.bytes, "base64") : null;
    if (value.file && bytes.toString("base64") !== value.bytes) {
        throw new Error("invalid generated entrypoint recovery bytes");
    }
    return { entry, exists: value.exists, file: value.file, bytes };
}

/** Сохранить before/expected-after байты entrypoint внутри аварийного backup. */
function persistEntryPointSnapshot(directory, before, expectedAfter) {
    const journal = {
        version: 2,
        before: journalEntryPointState(before),
        expectedAfter: journalEntryPointState(expectedAfter),
    };
    writeFileAtomic(entryPointSnapshotPath(directory), `${JSON.stringify(journal, null, 4)}\n`, { encoding: "utf8" });
}

function readEntryPointSnapshot(directory, entry) {
    const path = entryPointSnapshotPath(directory);
    if (!existsSync(path)) return null;
    const journal = JSON.parse(readFileSync(path, "utf8"));
    if (journal?.version === 1) {
        // Legacy journal не знает expected-after. Он безопасен только когда
        // entrypoint уже совпадает с before; любое другое состояние — конфликт.
        return {
            before: parseJournalEntryPointState(journal, entry),
            expectedAfter: null,
        };
    }
    if (journal?.version !== 2) throw new Error("invalid generated entrypoint recovery snapshot");
    return {
        before: parseJournalEntryPointState(journal.before, entry),
        expectedAfter: parseJournalEntryPointState(journal.expectedAfter, entry),
    };
}

function restorePersistedEntryPoint(directory, entry) {
    const journal = readEntryPointSnapshot(directory, entry);
    if (!journal) return false;
    restoreEntryPointTransaction(journal.before, journal.expectedAfter);
    rmSync(entryPointSnapshotPath(directory), { force: true });
    return true;
}

function applyPersistedExpectedEntryPoint(directory, entry) {
    const journal = readEntryPointSnapshot(directory, entry);
    if (!journal) return false;
    const expectedAfter = journal.expectedAfter ?? expectedEntryPointSnapshot(journal.before);
    applyExpectedEntryPoint(journal.before, expectedAfter);
    // Journal остаётся в marker до атомарной commit-метки. Kill между patch и
    // marker rename тогда всё ещё обнаружит последующую ручную правку.
    return true;
}

/**
 * Восстановить публикацию, оборванную между rename старого и cleanup backup.
 * Backup старого generated всегда откатываем; полностью подготовленную первую
 * публикацию (старой версии не было) безопасно докатываем и повторяем entrypoint.
 */
function recoverGeneratedUnlocked(moduleName) {
    const generated = generatedDir(moduleName);
    const parent = dirname(generated);
    cleanupAtomicTemps(parent);
    const artifacts = generatedSwapDirectories(parent);
    const backups = artifacts.filter((name) => name.endsWith(GENERATED_BACKUP_SUFFIX));
    const noPrevious = artifacts.filter((name) => name.endsWith(GENERATED_NO_PREVIOUS_SUFFIX));
    const committed = artifacts.filter((name) => name.endsWith(GENERATED_COMMITTED_SUFFIX));
    if (backups.length + noPrevious.length + committed.length > 1) {
        throw new Error(`multiple generated recovery backups (${backups.length + noPrevious.length + committed.length})`);
    }

    let action = "none";
    if (committed.length === 1) {
        const tombstone = join(parent, committed[0]);
        const firstPublication = committed[0].endsWith(`${GENERATED_NO_PREVIOUS_SUFFIX}${GENERATED_COMMITTED_SUFFIX}`);
        if (firstPublication) {
            if (existsSync(generated) && hasValidGeneratedManifest(generated)) {
                // Для первой публикации tombstone — только marker+journal, а не
                // старый snapshot. Валидный target уже является commit-результатом.
                rmSync(tombstone, { recursive: true, force: true });
                action = "cleaned-committed-first";
            } else {
                // Target исчез/повреждён после commit: откатываем только support,
                // затем выбрасываем пустой marker. Переименовывать его в generated нельзя.
                restorePersistedEntryPoint(tombstone, join(parent, "datascripts.ts"));
                if (existsSync(generated)) rmSync(generated, { recursive: true, force: true });
                rmSync(tombstone, { recursive: true, force: true });
                action = "discarded-committed-first";
            }
        // Переименование backup в committed — атомарная точка commit. Если новый
        // generated на месте, частично удалённый tombstone больше не источник истины.
        } else if (existsSync(generated) && hasValidGeneratedManifest(generated)) {
            rmSync(tombstone, { recursive: true, force: true });
            action = "cleaned-committed";
        } else {
            restorePersistedEntryPoint(tombstone, join(parent, "datascripts.ts"));
            if (existsSync(generated)) rmSync(generated, { recursive: true, force: true });
            renameSync(tombstone, generated);
            action = "restored-committed";
        }
    } else if (backups.length === 1) {
        const backup = join(parent, backups[0]);
        // Наличие старого snapshot означает, что commit не дошёл до удаления
        // backup. Даже полностью записанный новый candidate откатываем: старый
        // каталог — единственная версия, про которую точно известно, что она была
        // опубликована до прерывания.
        // Сначала проверяем/восстанавливаем entrypoint. При ручной правке после
        // crash это бросит conflict, оставив оба generated snapshot нетронутыми.
        restorePersistedEntryPoint(backup, join(parent, "datascripts.ts"));
        if (existsSync(generated)) rmSync(generated, { recursive: true, force: true });
        renameSync(backup, generated);
        action = "rolled-back";
    } else if (noPrevious.length === 1) {
        const marker = join(parent, noPrevious[0]);
        if (existsSync(generated) && hasValidGeneratedManifest(generated)) {
            // Первая публикация уже прошла swap: candidate был полностью записан
            // до rename. Journal не даёт перезаписать ручную правку после crash.
            const entry = join(parent, "datascripts.ts");
            if (!applyPersistedExpectedEntryPoint(marker, entry)) {
                // Старый/частичный orphan без journal нельзя использовать как
                // разрешение дописать рукописный файл. Принимаем его только если
                // entrypoint уже явно подключает generated и запись не требуется.
                const current = snapshotEntryPoint(entry);
                if (!current.file || !entryPointContainsGenerated(current.bytes.toString("utf8"))) {
                    throw entryPointConflict(entry);
                }
            }
            const committedMarker = `${marker}${GENERATED_COMMITTED_SUFFIX}`;
            renameSync(marker, committedMarker);
            rmSync(committedMarker, { recursive: true, force: true });
            action = "rolled-forward";
        } else {
            restorePersistedEntryPoint(marker, join(parent, "datascripts.ts"));
            if (existsSync(generated)) rmSync(generated, { recursive: true, force: true });
            rmSync(marker, { recursive: true, force: true });
            action = "discarded-first";
        }
    }

    // Без backup это только staging до swap. Удаляем исключительно каталоги с
    // внутренним префиксом Studio; generated и любые рукописные siblings не трогаем.
    for (const name of generatedSwapDirectories(parent)) {
        rmSync(join(parent, name), { recursive: true, force: true });
    }
    // Temp-файлы entrypoint принадлежат общему atomic writer и чистятся им по
    // собственному префиксу/возрасту; recovery generated не угадывает их имена.
    return { recovered: action !== "none" || artifacts.length > 0, action };
}

function generatedPublicationLock(moduleName) {
    return join(modulePath(moduleName), GENERATED_PUBLICATION_LOCK);
}

function generatedBusyError(moduleName, error) {
    error.status = 409;
    error.message = `Module "${moduleName}" is already being generated by another Studio process. Retry after Generate completes.`;
    error.details = { module: moduleName, operation: "generate", owner: error.owner ?? null };
    return error;
}

/** Recovery выполняется под тем же per-module lock, что и публикация. */
export function recoverGenerated(moduleName, { skipBusy = false } = {}) {
    const parent = dirname(generatedDir(moduleName));
    // Нет swap-артефактов — нет и destructive recovery. В частности, не создаём
    // lock-каталог при каждом обычном listModules.
    if (generatedSwapDirectories(parent).length === 0) {
        cleanupAtomicTemps(parent);
        return { recovered: false, action: "none" };
    }

    let lock;
    try {
        lock = acquireProcessLock(generatedPublicationLock(moduleName));
    } catch (error) {
        if (error?.code === "STUDIO_LOCK_BUSY" && skipBusy) {
            return { recovered: false, action: "busy", busy: true };
        }
        if (error?.code === "STUDIO_LOCK_BUSY") throw generatedBusyError(moduleName, error);
        throw error;
    }
    try {
        return recoverGeneratedUnlocked(moduleName);
    } finally {
        releaseProcessLock(lock);
    }
}

function generatedManifest(outputs) {
    return {
        tool: "tswow-content-studio",
        version: STUDIO_VERSION,
        files: ["index.ts", ...outputs.map((output) => `${output.file}.ts`)].sort(),
    };
}

function hasValidGeneratedManifest(dir) {
    try {
        const manifest = JSON.parse(readFileSync(join(dir, GENERATED_MANIFEST), "utf8"));
        return (
            manifest?.tool === "tswow-content-studio" &&
            typeof manifest.version === "string" &&
            Array.isArray(manifest.files) &&
            manifest.files.includes("index.ts") &&
            manifest.files.every((file) => /^[A-Za-z0-9._-]+\.ts$/.test(file) && existsSync(join(dir, file)))
        );
    } catch {
        return false;
    }
}

/** Записать полный снимок generated в указанную директорию. */
export function writeGeneratedSnapshot(dir, outputs) {
    mkdirSync(dir, { recursive: true });

    const written = [];
    const existing = existsSync(dir) ? readdirSync(dir).filter((file) => file.endsWith(".ts")) : [];
    const keep = new Set(["index.ts", ...outputs.map((output) => `${output.file}.ts`)]);

    for (const output of outputs) {
        const path = join(dir, `${output.file}.ts`);
        writeFileAtomic(path, output.code, { encoding: "utf8" });
        written.push(path);
    }

    // Файлы исчезнувших разделов удаляем, иначе в модуле останется мёртвый код.
    for (const file of existing) {
        if (!keep.has(file)) rmSync(join(dir, file));
    }

    const index = [
        "/**",
        " * Точка сборки контента, созданного визуальным конструктором.",
        " * Файл создаётся автоматически — не редактируйте его вручную.",
        " */",
        "",
        ...outputs.map((output) => `import "./${output.file}";`),
        "",
    ].join("\n");
    writeFileAtomic(join(dir, "index.ts"), localizeCode(index), { encoding: "utf8" });
    written.push(join(dir, "index.ts"));
    // Manifest пишется последним внутри staging: его наличие означает, что все
    // перечисленные файлы snapshot уже закрыты и candidate можно переименовывать.
    writeFileAtomic(join(dir, GENERATED_MANIFEST), `${JSON.stringify(generatedManifest(outputs), null, 4)}\n`, { encoding: "utf8" });

    return written;
}

/**
 * Записывает файлы генератора и подключает их к точке входа датаскриптов.
 * @param {string} moduleName
 * @param {{file: string, code: string}[]} outputs
 */
function writeGeneratedLocked(moduleName, outputs) {
    const generated = generatedDir(moduleName);
    const parent = dirname(generated);
    // mkdtempSync создаёт папку сразу, поэтому staging уникален и не требует
    // отдельного «проверить, что имя свободно». Это sibling generated, а не его
    // вложенная папка: на Windows такой каталог можно безопасно переименовать.
    mkdirSync(parent, { recursive: true });
    const staging = mkdtempSync(join(parent, GENERATED_STAGING_PREFIX));
    let backup = "";
    let committedBackup = "";
    const entry = join(parent, "datascripts.ts");
    const originalEntry = snapshotEntryPoint(entry);
    const expectedEntry = expectedEntryPointSnapshot(originalEntry);
    let backupPrepared = false;
    let hadGenerated = false;
    let swapped = false;
    let ensureStarted = false;
    let committed = false;
    let restored = false;

    try {
        // Пока staging не переименован, рабочий generated не затрагивается даже
        // если запись одного из файлов снимка завершится ошибкой.
        const staged = writeGeneratedSnapshot(staging, outputs);

        // renameSync не заменяет существующую папку на Windows, поэтому сначала
        // уводим старую версию в отдельный sibling backup.
        hadGenerated = existsSync(generated);
        backup = `${staging}${hadGenerated ? GENERATED_BACKUP_SUFFIX : GENERATED_NO_PREVIOUS_SUFFIX}`;
        if (hadGenerated) {
            renameSync(generated, backup);
        } else {
            // Имя каталога само кодирует отсутствие прошлой версии: при kill нет
            // окна между созданием marker и записью его содержимого.
            mkdirSync(backup);
        }
        backupPrepared = true;
        // Снимок лежит внутри старого generated backup и тем самым разделяет его
        // судьбу: pre-commit recovery вернёт и каталог, и рукописный entrypoint;
        // commit tombstone, напротив, удалит оба как одну завершённую транзакцию.
        persistEntryPointSnapshot(backup, originalEntry, expectedEntry);
        renameSync(staging, generated);
        swapped = true;

        // Entry point — часть публикации: ошибка здесь должна вернуть generated
        // ровно к состоянию до начала операции.
        ensureStarted = true;
        applyExpectedEntryPoint(originalEntry, expectedEntry);
        // И backup старой версии, и no-previous marker сначала атомарно получают
        // commit-суффикс. Kill во время rm тогда однозначно продолжает commit.
        committedBackup = `${backup}${GENERATED_COMMITTED_SUFFIX}`;
        renameSync(backup, committedBackup);
        committed = true;
        const written = staged.map((file) => join(generated, relative(staging, file)));
        return written;
    } catch (error) {
        let rollbackError;
        try {
            // При синхронной ошибке восстанавливаем entrypoint до того, как
            // удалять persistent snapshot: если это не удастся, startup recovery
            // получит и старый generated, и исходные байты.
            if (ensureStarted) restoreEntryPointTransaction(originalEntry, expectedEntry);
            if (swapped) rmSync(generated, { recursive: true, force: true });
            if (backupPrepared && hadGenerated) {
                rmSync(entryPointSnapshotPath(backup), { force: true });
                // Явное удаление назначения обязательно для Windows rename.
                if (existsSync(generated)) rmSync(generated, { recursive: true, force: true });
                renameSync(backup, generated);
            } else if (backupPrepared) {
                rmSync(backup, { recursive: true, force: true });
            }
            restored = true;
        } catch (caught) {
            rollbackError = caught;
        }
        if (rollbackError?.code === "GENERATED_ENTRYPOINT_CONFLICT") {
            rollbackError.cause = error;
            throw rollbackError;
        }
        if (rollbackError) error.rollbackError = rollbackError;
        throw error;
    } finally {
        // В успешной ветке backup больше не нужен; после удачного rollback он
        // уже переименован обратно. При сбое самого rollback сохраняем backup
        // как последний аварийный экземпляр старого generated.
        if (committed || restored) {
            try { rmSync(staging, { recursive: true, force: true }); } catch { /* best effort */ }
            if (committedBackup) try { rmSync(committedBackup, { recursive: true, force: true }); } catch { /* best effort */ }
            if (backup) try { rmSync(backup, { recursive: true, force: true }); } catch { /* best effort */ }
        } else {
            try { rmSync(staging, { recursive: true, force: true }); } catch { /* best effort */ }
        }
    }
}

export function writeGenerated(moduleName, outputs) {
    let lock;
    try {
        // Lock берётся до staging/manifest/entrypoint writes. Если другая Studio
        // уже публикует этот модуль, текущая Generate не меняет ни одного файла.
        lock = acquireProcessLock(generatedPublicationLock(moduleName));
    } catch (error) {
        if (error?.code === "STUDIO_LOCK_BUSY") throw generatedBusyError(moduleName, error);
        throw error;
    }
    try {
        recoverGeneratedUnlocked(moduleName);
        return writeGeneratedLocked(moduleName, outputs);
    } finally {
        releaseProcessLock(lock);
    }
}

/** Снимок entry point для отката, если его запись завершится исключением. */
function snapshotEntryPoint(entry) {
    if (!existsSync(entry)) return { entry, exists: false, file: false, bytes: null };
    try {
        if (!statSync(entry).isFile()) return { entry, exists: true, file: false, bytes: null };
        return { entry, exists: true, file: true, bytes: readFileSync(entry) };
    } catch {
        // Неизвестный тип/состояние безопаснее оставить нетронутым при rollback.
        return { entry, exists: true, file: false, bytes: null };
    }
}

function sameEntryPointSnapshot(left, right) {
    return (
        left?.exists === right?.exists &&
        left?.file === right?.file &&
        (!left?.file || left.bytes.equals(right.bytes))
    );
}

function entryPointContainsGenerated(text) {
    return text.includes('from "./generated"') || text.includes(IMPORT_LINE) || text.includes("'./generated'");
}

function defaultEntryPointText() {
    return localizeCode([
        "// Точка входа датаскриптов модуля.",
        "//",
        "// Строка ниже подключает контент, собранный визуальным конструктором.",
        "// Свой код можно писать прямо в этом файле — конструктор его не трогает.",
        "",
        IMPORT_LINE,
        "",
    ].join("\n"));
}

/** Точные байты, которые idempotent ensureEntryPoint получит из before. */
function expectedEntryPointSnapshot(before) {
    if (!before.exists) {
        return { entry: before.entry, exists: true, file: true, bytes: Buffer.from(defaultEntryPointText()) };
    }
    if (!before.file) return { ...before };
    const text = before.bytes.toString("utf8");
    if (entryPointContainsGenerated(text)) return { ...before, bytes: Buffer.from(before.bytes) };
    const patched = `${text.trimEnd()}\n\n${localizeCode("// Контент, собранный визуальным конструктором.")}\n${IMPORT_LINE}\n`;
    return { entry: before.entry, exists: true, file: true, bytes: Buffer.from(patched) };
}

function entryPointConflict(entry) {
    const error = new Error(`Generated entrypoint changed after interrupted publication; recovery stopped: ${entry}`);
    error.code = "GENERATED_ENTRYPOINT_CONFLICT";
    error.status = 409;
    error.details = { entry };
    return error;
}

function applyExpectedEntryPoint(before, expectedAfter) {
    if (before.exists && !before.file) throw new Error("generated entrypoint target is not a file");
    const current = snapshotEntryPoint(before.entry);
    if (sameEntryPointSnapshot(current, expectedAfter)) return { created: false, patched: false };
    if (!sameEntryPointSnapshot(current, before)) throw entryPointConflict(before.entry);
    writeFileAtomic(before.entry, expectedAfter.bytes, { encoding: "utf8" });
    return { created: !before.exists, patched: before.exists };
}

/** Восстановить before только из точно ожидаемого post-ensure состояния. */
function restoreEntryPointTransaction(before, expectedAfter) {
    const current = snapshotEntryPoint(before.entry);
    if (sameEntryPointSnapshot(current, before)) return false;
    if (!expectedAfter || !sameEntryPointSnapshot(current, expectedAfter)) {
        throw entryPointConflict(before.entry);
    }
    restoreEntryPoint(before, { strict: true });
    return true;
}

function restoreEntryPoint(snapshot, { strict = false } = {}) {
    try {
        if (!snapshot.exists) {
            if (!existsSync(snapshot.entry)) return true;
            if (!statSync(snapshot.entry).isFile()) throw new Error("entrypoint recovery target is not a file");
            rmSync(snapshot.entry, { force: true });
            return true;
        }
        if (!snapshot.file) return true;
        if (!existsSync(snapshot.entry)) {
            writeFileAtomic(snapshot.entry, snapshot.bytes);
            return true;
        }
        if (!statSync(snapshot.entry).isFile()) throw new Error("entrypoint recovery target is not a file");
        writeFileAtomic(snapshot.entry, snapshot.bytes);
        return true;
    } catch (error) {
        if (strict) throw error;
        /* rollback generated важнее вторичной ошибки восстановления entry point */
        return false;
    }
}

const IMPORT_LINE = 'import "./generated";';

/** Создаёт (или дополняет) datascripts.ts, чтобы сгенерированный код исполнялся. */
export function ensureEntryPoint(moduleName) {
    const entry = join(modulePath(moduleName), "datascripts", "datascripts.ts");
    const before = snapshotEntryPoint(entry);
    const expected = expectedEntryPointSnapshot(before);
    return applyExpectedEntryPoint(before, expected);
}

/**
 * Применяет стартовый набор: подставляет префикс в идентификаторы и связывает
 * записи набора между собой локальными ссылками.
 */
export function applyKit(moduleName, kit, prefixRaw, { faults = {} } = {}) {
    const result = runKitBatch(moduleName, kit, prefixRaw, { faults });
    Object.defineProperty(result.entities, "report", { value: result.report, enumerable: false });
    return result.entities;
}

/** Убирает связь с конструктором: код остаётся, JSON-исходники удаляются. */
export function ejectModule(moduleName, { preserveContentLock = false } = {}) {
    const contentDir = join(modulePath(moduleName), STUDIO_MARKER);
    if (existsSync(contentDir) && preserveContentLock) {
        for (const name of readdirSync(contentDir)) {
            if (name === CONTENT_WRITE_LOCK) continue;
            rmSync(join(contentDir, name), { recursive: true, force: true });
        }
    } else if (existsSync(contentDir)) rmSync(contentDir, { recursive: true, force: true });
    return { detached: true };
}
