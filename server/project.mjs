// Работа с модулями tswow: список, создание, хранение контента и запись кода.
//
// Источник правды — JSON-файлы в <модуль>/content. Код в
// <модуль>/datascripts/generated полностью пересобирается при каждом
// сохранении, поэтому его всегда можно удалить и получить заново.

import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { installPaths, loadConfig } from "./config.mjs";
import { KINDS, slugify } from "../shared/model.mjs";
import { locText } from "../shared/locales.mjs";
import { localizeCode } from "./codegen/emit.mjs";

const STUDIO_MARKER = "content";
const GENERATED_DIR = join("datascripts", "generated");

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
        const path = join(root, name);
        let info;
        try {
            info = statSync(path);
        } catch {
            continue;
        }
        if (!info.isDirectory()) continue;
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
        for (const folder of [kindFolder(kind), kind]) {
            const dir = join(contentDir, folder);
            if (!existsSync(dir)) continue;
            counts[kind] = readdirSync(dir).filter((file) => file.endsWith(".json")).length;
            if (counts[kind]) break;
        }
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

    writeFileSync(join(path, "datascripts", "datascripts.conf"), templateFrom(join("datascripts", "datascripts.conf"), DATASCRIPTS_CONF), "utf8");
    writeFileSync(join(path, "datascripts", "tsconfig.json"), templateFrom(join("datascripts", "tsconfig.json"), ENDPOINT_TSCONFIG), "utf8");
    const moduleTsconfig = templateFrom("tsconfig.json", "");
    if (moduleTsconfig) writeFileSync(join(path, "tsconfig.json"), moduleTsconfig, "utf8");

    writeFileSync(
        join(path, STUDIO_MARKER, "studio.json"),
        `${JSON.stringify({ name, description, tool: "tswow-content-studio", version: 1 }, null, 4)}\n`,
        "utf8",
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
        writeFileSync(marker, `${JSON.stringify({ name, tool: "tswow-content-studio", version: 1 }, null, 4)}\n`, "utf8");
    }
    if (!existsSync(join(path, "datascripts"))) {
        mkdirSync(join(path, "datascripts"), { recursive: true });
        writeFileSync(join(path, "datascripts", "datascripts.conf"), templateFrom(join("datascripts", "datascripts.conf"), DATASCRIPTS_CONF), "utf8");
        writeFileSync(join(path, "datascripts", "tsconfig.json"), templateFrom(join("datascripts", "tsconfig.json"), ENDPOINT_TSCONFIG), "utf8");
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

function kindDir(moduleName, kind) {
    const dir = join(modulePath(moduleName), STUDIO_MARKER, kindFolder(kind));
    migrateKindFolder(moduleName, kind, dir);
    return dir;
}

export function listEntities(moduleName, kind) {
    const dir = kindDir(moduleName, kind);
    if (!existsSync(dir)) return [];
    const entities = [];
    for (const file of readdirSync(dir)) {
        if (!file.endsWith(".json")) continue;
        try {
            const data = JSON.parse(readFileSync(join(dir, file), "utf8"));
            // Чужой json (например tsconfig.json от tswow) записью не считается:
            // иначе он попадал в списки как безымянная запись и шёл в сборку.
            if (!data || typeof data !== "object" || !data.id || typeof data.kind !== "string") continue;
            entities.push(data);
        } catch (error) {
            entities.push({ id: file.replace(/\.json$/, ""), broken: true, error: error.message });
        }
    }
    return entities.sort((left, right) => (left.id ?? "").localeCompare(right.id ?? "", "ru"));
}

export function listAllEntities(moduleName) {
    const all = {};
    for (const kind of Object.keys(KINDS)) all[kind] = listEntities(moduleName, kind);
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

export function saveEntity(moduleName, entity) {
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
        const base = id;
        for (let counter = 2; existsSync(join(dir, `${id}.json`)); counter++) id = `${base}-${counter}`;
        renamedFrom = base;
    }
    const file = join(dir, `${id}.json`);

    // Предыдущая версия уходит в историю — к ней можно вернуться.
    if (existsSync(file)) {
        try {
            const previous = readFileSync(file, "utf8");
            const history = historyDir(moduleName, kind, id);
            mkdirSync(history, { recursive: true });
            const stamp = new Date().toISOString().replace(/[:.]/g, "-");
            writeFileSync(join(history, `${stamp}.json`), previous, "utf8");
            const versions = readdirSync(history).filter((name) => name.endsWith(".json")).sort();
            for (const stale of versions.slice(0, Math.max(0, versions.length - HISTORY_LIMIT))) rmSync(join(history, stale));
        } catch {
            /* история — удобство, не причина срывать сохранение */
        }
    }

    const stored = { ...entity, id, kind, updated: new Date().toISOString() };
    // Служебные поля обмена с формой: клиент присылает обратно то, что получил,
    // и без чистки они бы накапливались в самом файле записи.
    delete stored.previousId;
    delete stored.renamedFrom;
    delete stored.movedFrom;
    writeFileSync(file, `${JSON.stringify(stored, null, 4)}\n`, "utf8");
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
export function exportModule(moduleName) {
    return {
        tool: "tswow-content-studio",
        format: 1,
        module: moduleName,
        exported: new Date().toISOString(),
        entities: listAllEntities(moduleName),
    };
}

/**
 * Вливает записи из экспорта. Совпадающие id по умолчанию не трогаем —
 * так случайный повторный импорт ничего не портит.
 */
export function importModule(moduleName, payload, { overwrite = false } = {}) {
    if (!payload || typeof payload !== "object" || !payload.entities) throw new Error("Это не файл экспорта студии.");
    const existing = listAllEntities(moduleName);
    const result = { added: 0, skipped: 0, replaced: 0 };
    for (const [kind, list] of Object.entries(payload.entities)) {
        if (!Object.hasOwn(KINDS, kind) || !Array.isArray(list)) continue;
        for (const entity of list) {
            if (!entity?.id) continue;
            const clash = (existing[kind] ?? []).some((own) => own.id === entity.id);
            if (clash && !overwrite) {
                result.skipped++;
                continue;
            }
            saveEntity(moduleName, { ...entity, kind });
            clash ? result.replaced++ : result.added++;
        }
    }
    return result;
}

/** Копия записи в другой модуль (или в этот же под новым id). */
export function copyEntity(moduleName, kind, id, targetModule, newId) {
    const entity = readEntity(moduleName, kind, id);
    if (!entity) throw new Error("Запись не найдена.");
    const copy = { ...entity, id: newId ? slugify(newId) : entity.id };
    if (targetModule === moduleName && copy.id === entity.id) copy.id = `${entity.id}-copy`;
    // Только в существующий модуль: иначе копия создавала бы (и «усыновляла») чужую папку
    const target = modulePath(targetModule);
    if (!existsSync(target)) throw new Error(`Модуль «${targetModule}» не найден — создайте его в списке модулей.`);
    if (!existsSync(join(target, STUDIO_MARKER))) adoptModule(targetModule);
    return saveEntity(targetModule, copy);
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

/**
 * Записывает файлы генератора и подключает их к точке входа датаскриптов.
 * @param {string} moduleName
 * @param {{file: string, code: string}[]} outputs
 */
export function writeGenerated(moduleName, outputs) {
    const dir = generatedDir(moduleName);
    mkdirSync(dir, { recursive: true });

    const written = [];
    const existing = existsSync(dir) ? readdirSync(dir).filter((file) => file.endsWith(".ts")) : [];
    const keep = new Set(["index.ts", ...outputs.map((output) => `${output.file}.ts`)]);

    for (const output of outputs) {
        const path = join(dir, `${output.file}.ts`);
        writeFileSync(path, output.code, "utf8");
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
    writeFileSync(join(dir, "index.ts"), localizeCode(index), "utf8");
    written.push(join(dir, "index.ts"));

    ensureEntryPoint(moduleName);
    return written;
}

const IMPORT_LINE = 'import "./generated";';

/** Создаёт (или дополняет) datascripts.ts, чтобы сгенерированный код исполнялся. */
export function ensureEntryPoint(moduleName) {
    const entry = join(modulePath(moduleName), "datascripts", "datascripts.ts");
    if (!existsSync(entry)) {
        writeFileSync(
            entry,
            localizeCode([
                "// Точка входа датаскриптов модуля.",
                "//",
                "// Строка ниже подключает контент, собранный визуальным конструктором.",
                "// Свой код можно писать прямо в этом файле — конструктор его не трогает.",
                "",
                IMPORT_LINE,
                "",
            ].join("\n")),
            "utf8",
        );
        return { created: true, patched: false };
    }
    const text = readFileSync(entry, "utf8");
    if (text.includes('from "./generated"') || text.includes(IMPORT_LINE) || text.includes("'./generated'")) {
        return { created: false, patched: false };
    }
    const patched = `${text.trimEnd()}\n\n${localizeCode("// Контент, собранный визуальным конструктором.")}\n${IMPORT_LINE}\n`;
    writeFileSync(entry, patched, "utf8");
    return { created: false, patched: true };
}

/**
 * Применяет стартовый набор: подставляет префикс в идентификаторы и связывает
 * записи набора между собой локальными ссылками.
 */
export function applyKit(moduleName, kit, prefixRaw) {
    const prefix = slugify(prefixRaw || kit.id);
    const ids = new Map(); // "{p}-elder" → "prefix-elder"
    for (const entity of kit.entities) ids.set(entity.id, entity.id.replace("{p}", prefix));
    const resolve = (value) => (typeof value === "string" ? value.replace(/{p}/g, prefix) : value);
    const created = [];
    for (const raw of kit.entities) {
        const entity = JSON.parse(JSON.stringify(raw), (_key, value) => resolve(value));
        delete entity.note;
        entity.id = ids.get(raw.id) ?? entity.id;
        // Связи внутри набора: локальные ссылки на записи этого же набора
        if (raw.kit?.links) {
            for (const [path, target] of Object.entries(raw.kit.links)) {
                setPath(entity, path, JSON.parse(JSON.stringify(target), (_key, value) => resolve(value)));
            }
        }
        delete entity.kit;
        created.push(saveEntity(moduleName, entity));
    }
    return created;
}

function setPath(target, path, value) {
    const parts = path.split(".");
    let cursor = target;
    for (const part of parts.slice(0, -1)) {
        if (cursor[part] === undefined) cursor[part] = /^d+$/.test(part) ? [] : {};
        cursor = cursor[part];
    }
    cursor[parts[parts.length - 1]] = value;
}

/** Убирает связь с конструктором: код остаётся, JSON-исходники удаляются. */
export function ejectModule(moduleName) {
    const contentDir = join(modulePath(moduleName), STUDIO_MARKER);
    if (existsSync(contentDir)) rmSync(contentDir, { recursive: true, force: true });
    return { detached: true };
}
