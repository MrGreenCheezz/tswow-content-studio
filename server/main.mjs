// Локальный веб-сервер студии контента.
//
// Зависимостей нет: только стандартная библиотека Node. Сервер отдаёт интерфейс
// и небольшой API поверх файлов инсталяции tswow.

import { spawn } from "node:child_process";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { pathToFileURL } from "node:url";
import { currentDataset, listDatasets, loadConfig, looksLikeInstall, saveConfig, STUDIO_ROOT } from "./config.mjs";
import { buildEntityCatalog, resetEntityCatalog } from "./catalog/entities.mjs";
import { buildCatalog, resetCatalog } from "./catalog/index.mjs";
import { resetDbc, searchAreas, searchSpells } from "./dbc.mjs";
import { buildIR, emitEntity, generateModule, inspectGenerationInput, requiredFieldDiagnostics } from "./codegen/index.mjs";
import { extractIcons, iconCatalog, iconFileFor, iconFolders, iconsStatus, resetIcons, searchIcons } from "./icons.mjs";
import { addModuleTexture, moduleTexturePreview, moduleTexturesInfo, removeModuleTexture } from "./assets.mjs";
import { classTalentTabs } from "./talenttabs.mjs";
import { displayOfEntry, modelInfo, modelMeshInfo, textureFile } from "./models.mjs";
import { resetMeshCache } from "./meshcache.mjs";
import { sweepTemp as sweepMeshTemp } from "./m2.mjs";
import { sweepTemp as sweepModelTemp } from "./models.mjs";
import { firstRunOnStart, firstRunStatus, startFirstRun } from "./firstrun.mjs";
import { fractionFromWorld, pointFromFraction, resetWorldMap, zoneAtWorld, zoneById, zoneList, zoneTile } from "./worldmap.mjs";
import { resetTerrain } from "./terrain.mjs";
import { importEntity } from "./importer.mjs";
import { importList } from "./importlists.mjs";
import { diagnosticsFromLegacy, normalizeDiagnostic, normalizeDiagnostics } from "../shared/diagnostics.mjs";
import { KITS, kitById } from "../shared/kits.mjs";
import { recoverBatchTransaction } from "./batch.mjs";
import { checkReferences, lookup, lookupMany, resetLookups } from "./lookup.mjs";
import {
    commitEntityRename,
    dependentsOf,
    previewEntityRename,
    recoverEntityRename,
    stripRefs,
    whereUsed,
    withEntityWriteLock,
} from "./refs.mjs";
import {
    adoptModule,
    applyKit,
    copyEntity,
    createModule,
    deleteEntity,
    ejectModule,
    exportModule,
    generatedDir,
    importModule,
    listAllEntities,
    listHistory,
    listModules,
    modulePath,
    readEntity,
    readHistory,
    saveEntity,
    writeGenerated,
} from "./project.mjs";

/**
 * Памятка «что дальше» после сборки кода: какие команды выполнить в консоли
 * tswow и подключён ли модуль к датасету.
 */
function nextSteps(moduleName) {
    const dataset = currentDataset();
    let modulesSetting = "";
    let attached = null;
    if (dataset) {
        try {
            const conf = readFileSync(join(dataset.path, "dataset.conf"), "utf8");
            const match = conf.match(/^Dataset\.Modules\s*=\s*\[([^\]]*)\]/m);
            modulesSetting = match ? match[1].trim() : "";
            const list = modulesSetting.split(",").map((part) => part.trim().replace(/^"|"$/g, "")).filter(Boolean);
            attached = list.includes("all") || list.includes(moduleName);
        } catch {
            attached = null;
        }
    }
    const root = modulePath(moduleName);
    const has = (folder) => existsSync(join(root, folder));
    const steps = [];
    steps.push({ title: "Открыть консоль tswow", text: "В папке инсталяции: npm start (или уже открытое окно tswow)." });
    steps.push({ title: "Собрать данные", command: "build data", text: "Датаскрипты модуля превратятся в DBC и SQL. Занимает от минуты до нескольких — зависит от размера датасета." });
    // Папку assets к клиенту подключает build data (Dataset.refreshSymlinks вызывается
    // только оттуда), поэтому одной сборки аддона для своих картинок не хватает.
    if (has("assets")) steps.push({ title: "Подключить свои картинки", command: "build data", text: "У модуля есть assets: в клиент они попадают ссылкой, которую обновляет только build data. После одной build addon своей картинки в игре не будет." });
    if (has("livescripts")) steps.push({ title: "Собрать серверные скрипты", command: "build livescripts", text: "У модуля есть livescripts — они собираются отдельно и обновляются без рестарта." });
    if (has("addon")) steps.push({ title: "Собрать аддон", command: "build addon", text: "Аддон попадёт в клиент; клиент нужно перезапустить." });
    steps.push({ title: "Перезапустить клиент игры", text: "Новые DBC (заклинания, предметы, достижения) клиент читает только при старте." });
    steps.push({ title: "Проверить в игре", text: "Для существ и объектов: точки появления заработают после build data; для быстрой проверки — команды .npc add / .gobject add с номером из ids.txt датасета." });
    return {
        module: moduleName,
        dataset: dataset?.id ?? "",
        attached,
        modulesSetting,
        steps,
        idsFile: dataset ? join(dataset.path, "ids.txt") : "",
    };
}
import { resetSql, searchWorld, sqlStatus } from "./sql.mjs";
import { resetSpellInfo, spellInfo } from "./spellinfo.mjs";
import { resetSpellVisuals, searchSpellVisuals, visualOfSpell } from "./spellvisual.mjs";
import { resetSounds, searchSounds, soundFile } from "./sounds.mjs";
import { creatureNorm, itemBudget, resetCurves } from "./curves.mjs";
import { armorComponents, characterMesh, characterRaces, resetCharacter } from "./character.mjs";
import { archiveAddonLogic, buildAddonAndFinalize, buildAddonUnlocked, prepareAddonRename, previewAddon, renameAddonLogic, typecheckAddon } from "./addon.mjs";
import { extractUiTextures, searchUiTextures, uiFileFor, uiTexturesStatus } from "./textures.mjs";
import { eventList, extractFrameXml, frameXmlStatus, resetFrameXml, searchTemplates, standardFrames, templateByName } from "./framexml.mjs";
import { frameTree, frameTrees, globalStrings } from "./framexml-tree.mjs";
import { findDump, resetTdb, tdbIndex } from "./tdb.mjs";
import { cancel as cancelJob, jobs, resetJobs } from "./jobs.mjs";
import { typecheckGeneratedModule } from "./validate.mjs";
import { hasCyrillic, setLanguage, t } from "../shared/i18n.mjs";
import { slugify } from "../shared/model.mjs";

/** Английский словарь (shared/i18n/en.json) — грузится один раз; без него интерфейс остаётся русским. */
let englishDictionary = null;
function loadEnglishDictionary() {
    if (englishDictionary) return englishDictionary;
    try {
        englishDictionary = JSON.parse(readFileSync(join(STUDIO_ROOT, "shared", "i18n", "en.json"), "utf8"));
    } catch {
        englishDictionary = {};
    }
    return englishDictionary;
}

/** Выставить язык текущего запроса по настройке studio.config.json (или заголовку x-studio-lang). */
function applyLanguage(request) {
    const header = String(request.headers["x-studio-lang"] ?? "");
    const language = header === "en" || header === "ru" ? header : loadConfig().lang === "en" ? "en" : "ru";
    setLanguage(language, language === "en" ? loadEnglishDictionary() : undefined);
}

/** Ключи ответа, под которыми лежат сообщения для человека (а не данные пользователя). */
const MESSAGE_KEYS = new Set(["error", "errors", "warnings", "warning", "summary", "message", "note", "hint", "hints", "log", "problems", "explain", "reason", "unavailableReason", "steps"]);

/** Перевести сообщения в ответе API (только под известными ключами, рекурсивно). */
function translateMessages(value, key = "", inside = false) {
    if (typeof value === "string") return inside && hasCyrillic(value) ? t(value) : value;
    if (Array.isArray(value)) return value.map((item) => translateMessages(item, key, inside));
    if (value && typeof value === "object") {
        // fromEntries, а не out[name] = …: ключ «__proto__» из данных пользователя иначе менял бы прототип
        return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, translateMessages(item, name, inside || MESSAGE_KEYS.has(name))]));
    }
    return value;
}

const MIME = {
    ".html": "text/html; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".ico": "image/x-icon",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf",
    // Без этих двух звук уходил бы как application/octet-stream, и играть его
    // или нет, решал бы браузер по догадке.
    ".wav": "audio/wav",
    ".mp3": "audio/mpeg",
};


function sendJson(response, status, payload) {
    const body = JSON.stringify(payload && typeof payload === "object" && response.studioLanguage === "en" ? translateMessages(payload) : payload);
    response.writeHead(status, {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
    });
    response.end(body);
}

function sendFile(response, path) {
    let info;
    try {
        info = statSync(path);
    } catch {
        response.writeHead(404).end("Not found");
        return;
    }
    if (!info.isFile()) {
        response.writeHead(404).end("Not found");
        return;
    }
    const type = extname(path).toLowerCase();
    response.writeHead(200, {
        "content-type": Object.hasOwn(MIME, type) ? MIME[type] : "application/octet-stream",
        "cache-control": "no-cache",
    });
    const stream = createReadStream(path);
    // Заголовки уже ушли: ошибку чтения остаётся только оборвать — без обработчика она убьёт процесс
    stream.on("error", () => response.destroy());
    stream.pipe(response);
}

/** Больше 8 МБ студия не принимает: тело запроса целиком лежит в памяти. */
const BODY_LIMIT = 8 * 1024 * 1024;

async function readBody(request) {
    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
        size += chunk.length;
        if (size > BODY_LIMIT) {
            // Остаток тела читать не будем, поэтому соединение придётся закрыть после
            // ответа — иначе следующий запрос по нему повиснет (см. handle()).
            const error = new Error("Слишком большой запрос: студия принимает не больше 8 МБ за раз.");
            error.closeConnection = true;
            throw error;
        }
        chunks.push(chunk);
    }
    if (chunks.length === 0) return {};
    try {
        return JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch (error) {
        throw new Error(`Некорректный JSON в запросе: ${error.message}`);
    }
}

/**
 * Ограничение выборки из строки запроса. Number("abc") даёт NaN, а с ним
 * сравнение «набралось достаточно» всегда ложно — ответ уходил бы целиком.
 */
function limitOf(url, fallback, max = 1000) {
    const value = Math.floor(Number(url.searchParams.get("limit")));
    if (!Number.isFinite(value) || value <= 0) return fallback;
    return Math.min(value, max);
}

/** Сколько результатов пропустить — подгрузка следующей порции в списках поиска. */
function offsetOf(url) {
    const value = Math.floor(Number(url.searchParams.get("offset")));
    return Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Проверка ссылки. Если справочник не открылся (нет DBC у датасета), ответ
 * «не найдено» был бы неправдой: отвечаем «проверить нельзя» и объясняем причину —
 * интерфейс показывает её подсказкой у номера.
 */
async function lookupSafe(kind, id) {
    try {
        return await lookup(kind, id);
    } catch (error) {
        return { kind, id: Number(id) || 0, found: null, name: "", note: `Проверить нельзя: ${error.message}` };
    }
}

/** Состояние, с которого стартует интерфейс. */
function studioState() {
    const config = loadConfig();
    const installed = looksLikeInstall(config.installPath);
    const dataset = installed ? currentDataset(config) : undefined;
    return {
        config: {
            installPath: config.installPath,
            dataset: config.dataset,
            port: config.port,
            iconsPath: iconFolders()[0] ?? "",
            lang: config.lang === "en" ? "en" : "ru",
            primaryLocale: config.primaryLocale,
            locales: config.locales,
        },
        installed,
        datasets: installed ? listDatasets(config.installPath).map(({ id, module, name, hasDbc }) => ({ id, module, name, hasDbc })) : [],
        dataset: dataset ? { id: dataset.id, hasDbc: dataset.hasDbc } : undefined,
        modules: installed ? listModules() : [],
        icons: iconFolders().length > 0,
    };
}

/**
 * Полный preflight и подготовка кандидата без записи на диск. Вынесено в одно
 * место, чтобы «Собрать» и «Проверить» никогда не расходились: Generate запишет
 * только чистый кандидат, а Validate проверит его в staging.
 */
function prepareGeneration(moduleName) {
    // Generate/Validate are read-only until the candidate is known to be valid.
    // Legacy content/addon records are read in place here: their migration is a
    // separate persistence concern and must not be a side effect of validation.
    const entities = listAllEntities(moduleName, { migrate: false });
    const input = inspectGenerationInput(entities);
    let catalog;
    try {
        // When the installation is healthy, running the emitters even alongside
        // broken JSON lets the user fix every blocker in one pass. If the catalog
        // itself is unavailable, the cheap JSON diagnostics are still useful.
        catalog = buildCatalog();
    } catch (error) {
        if (input.errors.length === 0) throw error;
        const failure = new Error(`Сборка остановлена: проблемных записей — ${input.errors.length}.`);
        failure.status = 422;
        failure.details = { errors: input.errors, warnings: [], excluded: input.excluded, diagnostics: input.diagnostics };
        throw failure;
    }
    const generation = generateModule(moduleName, entities, catalog);
    if (generation.errors.length > 0) {
        const error = new Error(`Сборка остановлена: проблемных записей — ${generation.errors.length}.`);
        error.status = 422;
        error.details = {
            errors: generation.errors,
            warnings: generation.warnings,
            excluded: generation.excluded,
            diagnostics: generation.diagnostics,
        };
        throw error;
    }
    return { generation, entities };
}

function generateChecked(moduleName) {
    const { generation } = prepareGeneration(moduleName);
    const files = writeGenerated(moduleName, generation.outputs);
    return { ...generation, files, directory: generatedDir(moduleName) };
}

/** Отсутствующий mode сохраняет прежнее поведение; валидация остаётся в едином batch-ядре. */
function copyModeOf(body) {
    return body?.mode === undefined ? "entity" : body.mode;
}

function remapContentBusy(error) {
    if (error?.code !== "RENAME_BUSY") throw error;
    error.code = "BATCH_BUSY";
    error.details = { ...(error.details ?? {}), code: error.code };
    throw error;
}

function withBatchContentLock(moduleName, kind, callback) {
    let result;
    try { result = withEntityWriteLock(moduleName, kind, callback); }
    catch (error) { return remapContentBusy(error); }
    if (result && typeof result.then === "function") return Promise.resolve(result).catch(remapContentBusy);
    return result;
}

const ROUTES = [
    {
        method: "GET",
        path: /^\/api\/state$/,
        handle: () => studioState(),
    },
    {
        method: "POST",
        path: /^\/api\/config$/,
        handle: async (_match, request) => {
            const body = await readBody(request);
            const patch = {};
            if (body.installPath !== undefined) patch.installPath = body.installPath;
            if (body.dataset !== undefined) patch.dataset = body.dataset;
            if (body.iconsPath !== undefined) patch.iconsPath = body.iconsPath;
            if (body.clientPath !== undefined) patch.clientPath = body.clientPath;
            if (body.lang !== undefined) patch.lang = body.lang === "en" ? "en" : "ru";
            if (body.primaryLocale !== undefined) patch.primaryLocale = body.primaryLocale;
            if (body.locales !== undefined) patch.locales = body.locales;
            // Смена языка (интерфейса или контента) не трогает справочники: сбрасывать
            // тяжёлые кэши из-за неё — терять минуты на пустом месте.
            const LANGUAGE_KEYS = new Set(["lang", "primaryLocale", "locales"]);
            const onlyLanguage = Object.keys(patch).every((key) => LANGUAGE_KEYS.has(key));
            saveConfig(patch);
            if (onlyLanguage) return studioState();
            resetCatalog();
            resetEntityCatalog();
            resetDbc();
            resetIcons();
            // Клиент мог смениться — разобранные модели больше не про него.
            resetMeshCache();
            // Визуалы читаются из DBC датасета, а распакованный звук — из клиента:
            // сменилось и то и другое, значит справочники больше не про них.
            resetSpellVisuals();
            resetSounds();
            // Эталоны считаны из прежнего датасета, модель персонажа — из прежнего
            // клиента: после смены и то и другое больше не про то, о чём спросят.
            resetCurves();
            resetCharacter();
            resetLookups();
            resetSql();
            resetTdb();
            // Идущие распаковки были про прежний датасет или клиент — их результат
            // теперь не про то, о чём спрашивали.
            resetJobs();
            resetSpellInfo();
            // Карты зон и рельеф тоже из датасета: без сброса студия показывала бы
            // зоны и высоты прежнего.
            resetWorldMap();
            resetTerrain();
            // Исходники интерфейса лежат в самом датасете — у другого датасета они свои.
            resetFrameXml();
            return studioState();
        },
    },
    {
        method: "GET",
        path: /^\/api\/catalog$/,
        handle: () => buildCatalog(),
    },
    {
        method: "GET",
        path: /^\/api\/registries$/,
        handle: () => buildEntityCatalog(),
    },
    {
        method: "GET",
        path: /^\/api\/search\/spells$/,
        // Ответ — окно выдачи плюс total: интерфейс показывает «показано N из M»
        // и умеет догрузить остальное (заклинаний в датасете десятки тысяч).
        handle: (_match, _request, url) => searchSpells(url.searchParams.get("q") ?? "", { limit: limitOf(url, 40), offset: offsetOf(url) }),
    },
    {
        // Визуал заклинания выбирается «как у такого-то»: в SpellVisual.dbc нет ни
        // одной строковой колонки, поэтому образцом служит существующее заклинание.
        method: "GET",
        path: /^\/api\/search\/spell-visuals$/,
        handle: (_match, _request, url) => searchSpellVisuals(url.searchParams.get("q") ?? "", { limit: limitOf(url, 40), offset: offsetOf(url) }),
    },
    {
        method: "GET",
        path: /^\/api\/spell-visual\/(\d+)$/,
        handle: (match) => ({ spell: Number(match[1]), visual: visualOfSpell(Number(match[1])) }),
    },
    {
        method: "GET",
        path: /^\/api\/search\/sounds$/,
        handle: (_match, _request, url) => searchSounds(url.searchParams.get("q") ?? "", { limit: limitOf(url, 40), offset: offsetOf(url) }),
    },
    {
        method: "GET",
        path: /^\/api\/search\/areas$/,
        handle: (_match, _request, url) => searchAreas(url.searchParams.get("q") ?? "", { limit: limitOf(url, 50), offset: offsetOf(url) }),
    },
    {
        method: "GET",
        path: /^\/api\/search\/icons$/,
        // Каталог — все иконки клиента (а не только те, что есть в SpellIcon.dbc);
        // у каждой стоит флаг png: есть ли уже распакованная картинка.
        handle: (_match, _request, url) =>
            searchIcons(url.searchParams.get("q") ?? "", { limit: limitOf(url, 120, 100000), offset: offsetOf(url) }),
    },
    {
        // Мировая база: живой MySQL по реквизитам node.conf или офлайн-дамп TDB.
        method: "GET",
        path: /^\/api\/search\/(items|creatures|quests|gameobjects)$/,
        handle: (match, _request, url) => {
            const kind = { items: "item", creatures: "creature", quests: "quest", gameobjects: "gameobject" }[match[1]];
            return searchWorld(kind, url.searchParams.get("q") ?? "", limitOf(url, 40));
        },
    },
    {
        // Ветки талантов класса со штатными талантами: редактор показывает занятые клетки.
        method: "GET",
        path: /^\/api\/talent-tabs\/(\d+)$/,
        handle: (match) => classTalentTabs(Number(match[1])),
    },
    {
        // Модель по внешнему виду: имя файла и её текстуры (их студия распакует в PNG).
        method: "GET",
        path: /^\/api\/model\/(creature|item|gameobject)\/(\d+)$/,
        handle: (match) => modelInfo(match[1], Number(match[2])),
    },
    {
        // Геометрия модели для показа в браузере: вершины, подсетки, текстуры.
        // ?from=entry — номер не внешнего вида, а самой записи мира: так форма
        // показывает модель объекта-основы, пока свой внешний вид не выбран.
        method: "GET",
        path: /^\/api\/model-mesh\/(creature|item|gameobject)\/(\d+)$/,
        handle: async (match, _request, url) => {
            const kind = match[1];
            const number = Number(match[2]);
            if (url.searchParams.get("from") !== "entry") return modelMeshInfo(kind, number);
            const display = await displayOfEntry(kind, number);
            if (!display) return { model: "", mesh: null, note: "У выбранной основы модель не записана." };
            return { ...(await modelMeshInfo(kind, display)), display, inherited: true };
        },
    },
    {
        // Карта мира: список зон, у которых есть картинка в клиенте.
        method: "GET",
        path: /^\/api\/worldmap\/zones$/,
        handle: () => ({ zones: zoneList() }),
    },
    {
        // Одна зона: границы и ссылка на картинку (её соберём по первому запросу).
        method: "GET",
        path: /^\/api\/worldmap\/zone\/(\d+)$/,
        handle: (match) => {
            const zone = zoneById(Number(match[1]));
            if (!zone) throw new Error(`Зоны с номером ${match[1]} нет среди карт мира.`);
            return { ...zone, image: `/worldmap/${zone.id}.png` };
        },
    },
    {
        // Щелчок по карте (доли 0..1) → мировые координаты и высота земли под ними.
        method: "GET",
        path: /^\/api\/worldmap\/point$/,
        handle: (_match, _request, url) =>
            pointFromFraction(Number(url.searchParams.get("zone")), Number(url.searchParams.get("fx")), Number(url.searchParams.get("fy"))),
    },
    {
        // Мировые координаты → доли, чтобы поставить метку на уже сохранённой точке.
        method: "GET",
        path: /^\/api\/worldmap\/fraction$/,
        handle: (_match, _request, url) =>
            fractionFromWorld(Number(url.searchParams.get("zone")), Number(url.searchParams.get("x")), Number(url.searchParams.get("y"))),
    },
    {
        // В какой зоне лежит точка: чтобы открыть карту сразу на нужной.
        method: "GET",
        path: /^\/api\/worldmap\/locate$/,
        handle: (_match, _request, url) =>
            zoneAtWorld(Number(url.searchParams.get("map")), Number(url.searchParams.get("x")), Number(url.searchParams.get("y"))) ?? { zone: 0 },
    },
    {
        // Что студия делает прямо сейчас: распаковка карт, разбор моделей, индекс дампа.
        // Полоса состояния в шапке опрашивает этот маршрут, пока есть работа.
        method: "GET",
        path: /^\/api\/jobs$/,
        handle: () => ({ jobs: jobs() }),
    },
    {
        method: "POST",
        path: /^\/api\/jobs\/cancel$/,
        handle: async (_match, request) => {
            const body = await readBody(request);
            return { ok: cancelJob(String(body.key ?? "")) };
        },
    },
    {
        // Эталон характеристик из RandPropPoints.dbc: сколько «нормально» для
        // этого уровня и качества. Читается из датасета, база не нужна.
        method: "GET",
        path: /^\/api\/curves\/item$/,
        handle: (_match, _request, url) =>
            itemBudget(Number(url.searchParams.get("level")) || 0, url.searchParams.get("quality") ?? "", url.searchParams.get("slot") ?? undefined),
    },
    {
        // Норма существа по уровню: медиана здоровья и урона в самой игре.
        method: "GET",
        path: /^\/api\/curves\/creature$/,
        handle: (_match, _request, url) => creatureNorm(Number(url.searchParams.get("level")) || 0),
    },
    {
        // Примерочная: играбельные расы клиента.
        method: "GET",
        path: /^\/api\/character\/races$/,
        handle: () => characterRaces(),
    },
    {
        // Модель персонажа выбранной внешности — в том же виде, что и прочие модели.
        method: "GET",
        path: /^\/api\/character\/mesh$/,
        handle: (_match, _request, url) =>
            characterMesh({
                race: Number(url.searchParams.get("race")) || 0,
                sex: Number(url.searchParams.get("sex")) || 0,
                skin: Number(url.searchParams.get("skin")) || 0,
                hair: Number(url.searchParams.get("hair")) || 0,
                hairColor: Number(url.searchParams.get("hairColor")) || 0,
            }),
    },
    {
        // Куски текстуры брони: именно ими игра «надевает» вещь на тело.
        method: "GET",
        path: /^\/api\/character\/armor\/(\d+)$/,
        handle: (match, _request, url) => armorComponents(Number(match[1]), { sex: Number(url.searchParams.get("sex")) || 0 }),
    },
    {
        // Первый запуск: что распаковывается прямо сейчас и что осталось.
        method: "GET",
        path: /^\/api\/firstrun$/,
        handle: () => firstRunStatus(),
    },
    {
        // Повторить распаковку вручную (например, после смены клиента).
        method: "POST",
        path: /^\/api\/firstrun$/,
        handle: async (_match, request) => startFirstRun({ force: Boolean((await readBody(request)).force) }),
    },
    {
        method: "GET",
        path: /^\/api\/sql\/status$/,
        handle: () => sqlStatus(),
    },
    {
        // Карточка заклинания «как в Spell Editor»: всё из DBC, макросы описания раскрыты.
        method: "GET",
        path: /^\/api\/spell-info\/(\d+)$/,
        handle: (match) => spellInfo(Number(match[1])),
    },
    {
        // Текстуры интерфейса клиента для дизайнера аддонов
        method: "GET",
        path: /^\/api\/ui\/status$/,
        handle: () => uiTexturesStatus(),
    },
    {
        method: "POST",
        path: /^\/api\/ui\/extract$/,
        handle: async (_match, request) => extractUiTextures((await readBody(request)).clientPath ?? ""),
    },
    {
        method: "GET",
        path: /^\/api\/ui\/textures$/,
        handle: (_match, _request, url) => searchUiTextures(url.searchParams.get("q") ?? "", url.searchParams.get("folder") ?? "", limitOf(url, 200)),
    },
    {
        // Исходники интерфейса Blizzard (FrameXML) — шаблоны, события, штатные окна
        method: "GET",
        path: /^\/api\/framexml\/status$/,
        handle: () => frameXmlStatus(),
    },
    {
        method: "POST",
        path: /^\/api\/framexml\/extract$/,
        handle: async (_match, request) => extractFrameXml((await readBody(request)).clientPath ?? ""),
    },
    {
        method: "GET",
        path: /^\/api\/framexml\/templates$/,
        handle: (_match, _request, url) => searchTemplates(url.searchParams.get("q") ?? "", url.searchParams.get("type") ?? "", limitOf(url, 100)),
    },
    {
        method: "GET",
        path: /^\/api\/framexml\/template\/([^/]+)$/,
        handle: (match) => ({ template: templateByName(decodeURIComponent(match[1])) ?? null }),
    },
    {
        method: "GET",
        path: /^\/api\/framexml\/events$/,
        handle: () => ({ items: eventList() }),
    },
    {
        method: "GET",
        path: /^\/api\/framexml\/frames$/,
        handle: () => ({ items: standardFrames() }),
    },
    {
        // Полное визуальное дерево штатного окна/шаблона (наследование и $parent раскрыты) — для предпросмотра
        method: "GET",
        path: /^\/api\/framexml\/tree\/([^/]+)$/,
        handle: (match) => ({ tree: frameTree(decodeURIComponent(match[1])) }),
    },
    {
        method: "GET",
        path: /^\/api\/framexml\/trees$/,
        handle: (_match, _request, url) => ({
            trees: frameTrees((url.searchParams.get("names") ?? "").split(",").map((name) => name.trim()).filter(Boolean)),
        }),
    },
    {
        // Строки GlobalStrings.lua по ключам: { strings: { KEY: "…" | null } }
        method: "GET",
        path: /^\/api\/framexml\/strings$/,
        handle: (_match, _request, url) => {
            const all = globalStrings();
            const keys = (url.searchParams.get("keys") ?? "").split(",").map((item) => item.trim()).filter(Boolean);
            // fromEntries: ключ «__proto__» из запроса не должен подменять прототип ответа
            return { strings: Object.fromEntries(keys.map((key) => [key, all.get(key) ?? null])) };
        },
    },
    {
        method: "GET",
        path: /^\/api\/icons\/status$/,
        handle: () => iconsStatus(),
    },
    {
        method: "POST",
        path: /^\/api\/icons\/extract$/,
        handle: async (_match, request) => extractIcons((await readBody(request)).clientPath ?? ""),
    },
    {
        method: "GET",
        path: /^\/api\/import\/([a-z-]+)\/(\d+)$/,
        // recipe — какой именно рецепт раздела нужен: у профессии это «рецепт крафта»
        // или «профессия целиком», и по одному номеру их не различить.
        handle: async (match, _request, url) => ({ entity: await importEntity(match[1], Number(match[2]), url.searchParams.get("recipe") ?? "") }),
    },
    {
        // Что можно взять из игры в разделах без своего поиска: профессии,
        // достижения, игровые события, ветки талантов.
        method: "GET",
        path: /^\/api\/import-list\/([a-z]+)$/,
        handle: (match) => importList(match[1]),
    },
    {
        method: "GET",
        path: /^\/api\/lookup$/,
        handle: (_match, _request, url) => lookupSafe(url.searchParams.get("kind") ?? "", url.searchParams.get("id") ?? 0),
    },
    {
        method: "POST",
        path: /^\/api\/lookup$/,
        handle: async (_match, request) => {
            const list = (await readBody(request)).items;
            // Упал общий справочник (нет DBC) — отвечаем по каждой ссылке отдельно, с причиной
            const fallback = () => Promise.all((Array.isArray(list) ? list : []).slice(0, 500).map((entry) => lookupSafe(entry?.kind ?? "", entry?.id ?? 0)));
            return { items: await lookupMany(list).catch(fallback) };
        },
    },
    {
        method: "GET",
        path: /^\/api\/modules\/([^/]+)\/export$/,
        handle: (match) => exportModule(decodeURIComponent(match[1]), { migrate: false }),
    },
    {
        method: "POST",
        path: /^\/api\/modules\/([^/]+)\/import$/,
        handle: async (match, request) => {
            const body = await readBody(request);
            const moduleName = decodeURIComponent(match[1]);
            return importModule(moduleName, body.payload, { overwrite: body.overwrite === true });
        },
    },
    {
        method: "POST",
        path: /^\/api\/modules\/([^/]+)\/entities\/([^/]+)\/([^/]+)\/copy$/,
        handle: async (match, request) => {
            const body = await readBody(request);
            const kind = decodeURIComponent(match[2]);
            const source = decodeURIComponent(match[1]);
            const mode = copyModeOf(body);
            const entity = copyEntity(
                source,
                kind,
                decodeURIComponent(match[3]),
                body.target,
                body.newId,
                { overwrite: body.overwrite === true, mode },
            );
            return { entity, copied: entity.copied ?? [{ kind: entity.kind, id: entity.id }], report: entity.report };
        },
    },
    {
        method: "GET",
        path: /^\/api\/modules\/([^/]+)\/entities\/([^/]+)\/([^/]+)\/where-used$/,
        handle: (match) => whereUsed(decodeURIComponent(match[1]), decodeURIComponent(match[2]), decodeURIComponent(match[3])),
    },
    {
        method: "POST",
        path: /^\/api\/modules\/([^/]+)\/entities\/([^/]+)\/([^/]+)\/rename\/preview$/,
        handle: async (match, request) => previewEntityRename(
            decodeURIComponent(match[1]),
            decodeURIComponent(match[2]),
            decodeURIComponent(match[3]),
            await readBody(request),
        ),
    },
    {
        method: "POST",
        path: /^\/api\/modules\/([^/]+)\/entities\/([^/]+)\/([^/]+)\/rename$/,
        handle: async (match, request) => commitEntityRename(
            decodeURIComponent(match[1]),
            decodeURIComponent(match[2]),
            decodeURIComponent(match[3]),
            await readBody(request),
        ),
    },
    {
        method: "GET",
        path: /^\/api\/modules\/([^/]+)\/entities\/([^/]+)\/([^/]+)\/history$/,
        handle: (match) => ({ versions: listHistory(decodeURIComponent(match[1]), decodeURIComponent(match[2]), decodeURIComponent(match[3])) }),
    },
    {
        method: "GET",
        path: /^\/api\/modules\/([^/]+)\/entities\/([^/]+)\/([^/]+)\/history\/([^/]+)$/,
        handle: (match) => ({ entity: readHistory(decodeURIComponent(match[1]), decodeURIComponent(match[2]), decodeURIComponent(match[3]), decodeURIComponent(match[4])) }),
    },
    {
        method: "GET",
        path: /^\/api\/modules\/([^/]+)\/next-steps$/,
        handle: (match) => nextSteps(decodeURIComponent(match[1])),
    },
    {
        method: "GET",
        path: /^\/api\/kits$/,
        handle: () => ({ kits: KITS.map(({ id, label, emoji, hint, entities }) => ({ id, label, emoji, hint, count: entities.length })) }),
    },
    {
        method: "POST",
        path: /^\/api\/modules\/([^/]+)\/kits\/([a-z-]+)$/,
        handle: async (match, request) => {
            const kit = kitById(match[2]);
            if (!kit) throw new Error("Набор не найден.");
            const body = await readBody(request);
            const moduleName = decodeURIComponent(match[1]);
            const entities = applyKit(moduleName, kit, body.prefix ?? "");
            return { created: entities.map((entity) => entity.id), report: entities.report };
        },
    },
    {
        method: "GET",
        path: /^\/api\/modules$/,
        handle: () => {
            const modules = listModules();
            for (const module of modules) {
                recoverBatchTransaction(module.name);
                recoverEntityRename(module.name);
            }
            return { modules };
        },
    },
    {
        method: "POST",
        path: /^\/api\/modules$/,
        handle: async (_match, request) => {
            const body = await readBody(request);
            if (!body.name) throw new Error("Не указано имя модуля.");
            return createModule(body.name, { description: body.description ?? "" });
        },
    },
    {
        method: "POST",
        path: /^\/api\/modules\/([^/]+)\/adopt$/,
        handle: (match) => {
            const moduleName = decodeURIComponent(match[1]);
            return withBatchContentLock(moduleName, "", () => adoptModule(moduleName));
        },
    },
    {
        method: "GET",
        path: /^\/api\/modules\/([^/]+)\/entities$/,
        handle: (match) => ({ entities: listAllEntities(decodeURIComponent(match[1]), { migrate: false }) }),
    },
    {
        method: "PUT",
        path: /^\/api\/modules\/([^/]+)\/entities$/,
        handle: async (match, request) => {
            const moduleName = decodeURIComponent(match[1]);
            const body = await readBody(request);
            if (!body.entity?.kind) throw new Error("Не указан тип контента.");
            const previousId = body.entity.previousId ? slugify(body.entity.previousId) : "";
            const nextId = slugify(body.entity.id);
            if (previousId && previousId !== nextId) {
                const error = new Error("Смена идентификатора требует preview и подтверждения полного графа ссылок.");
                error.code = "RENAME_PREVIEW_REQUIRED";
                error.status = 409;
                error.details = { code: error.code, from: previousId, to: nextId };
                throw error;
            }
            return withEntityWriteLock(moduleName, body.entity.kind, () => {
                // У экрана интерфейса имя окна тянется за идентификатором, пока его не задали
                // руками: решаем это до записи на диск, чтобы сохранение осталось одним.
                const stored = body.entity.kind === "addon" ? readEntity(moduleName, "addon", body.entity.previousId || body.entity.id) : null;
                const rename = body.entity.kind === "addon" ? prepareAddonRename(body.entity, stored) : { entity: body.entity, oldName: "", newName: "" };
                const saved = saveEntity(moduleName, rename.entity);
                // Файл логики принадлежит человеку: при переезде записи он едет следом, а при
                // смене имени окна ему правят импорт и create<Имя>.
                if (saved.kind === "addon") renameAddonLogic(moduleName, saved.movedFrom || saved.id, saved.id, rename.oldName, rename.newName);
                return { entity: saved };
            });
        },
    },
    {
        // Кто ссылается на запись. Спрашивается перед удалением, а не после сборки.
        method: "GET",
        path: /^\/api\/modules\/([^/]+)\/entities\/([^/]+)\/([^/]+)\/dependents$/,
        handle: (match) => ({
            dependents: dependentsOf(decodeURIComponent(match[1]), decodeURIComponent(match[2]), decodeURIComponent(match[3])),
        }),
    },
    {
        method: "DELETE",
        path: /^\/api\/modules\/([^/]+)\/entities\/([^/]+)\/([^/]+)$/,
        handle: (match, _request, url) => {
            const moduleName = decodeURIComponent(match[1]);
            const kind = decodeURIComponent(match[2]);
            const id = decodeURIComponent(match[3]);
            return withEntityWriteLock(moduleName, kind, () => {

            // Раньше удаление было просто стиранием файла: квест продолжал ссылаться
            // на исчезнувшее существо, и узнать об этом можно было только на проверке
            // компиляции или уже в игре. Теперь без явного согласия так нельзя.
            const dependents = dependentsOf(moduleName, kind, id);
            if (dependents.length > 0 && url.searchParams.get("force") !== "1") {
                const error = new Error(t("На эту запись ссылаются другие записи модуля: {1}", { 1: dependents.length }));
                error.status = 409;
                error.details = { dependents };
                throw error;
            }

            // Ссылки обнуляем через saveEntity: у каждой правки остаётся своя версия
            // в истории, поэтому «удалил и передумал» откатывается как обычная правка.
            const cleaned = [];
            const targets = new Set(dependents.map((item) => `${item.kind}/${item.id}`));
            for (const target of targets) {
                const at = target.indexOf("/");
                const dependentKind = target.slice(0, at);
                const dependentId = target.slice(at + 1);
                const entity = readEntity(moduleName, dependentKind, dependentId);
                if (!entity) continue;
                const { entity: stripped, replaced } = stripRefs(entity, kind, id);
                if (!replaced) continue;
                saveEntity(moduleName, stripped);
                cleaned.push({ kind: dependentKind, id: dependentId, replaced });
            }

            deleteEntity(moduleName, kind, id);
            // Файл логики удалённого экрана импортирует то, чего больше нет: отключаем его,
            // иначе следующая сборка аддона не компилируется.
            const archived = kind === "addon" ? archiveAddonLogic(moduleName, id) : "";
            return { deleted: true, ...(archived ? { archived } : {}), ...(cleaned.length ? { cleaned } : {}) };
            });
        },
    },
    {
        method: "POST",
        path: /^\/api\/modules\/([^/]+)\/preview$/,
        handle: async (match, request) => {
            const moduleName = decodeURIComponent(match[1]);
            const body = await readBody(request);
            if (body.entity?.kind === "addon") {
                // Экран дизайнера интерфейса: TypeScript аддона + файл логики
                const result = previewAddon(body.entity, moduleName);
                return { code: `${result.code}

// ── ${result.screenName}: файл логики (создаётся один раз) ──
${result.logic}`, warnings: result.warnings, variable: result.screenName, diagnostics: diagnosticsFromLegacy(
                    { warnings: result.warnings },
                    {
                        source: "preflight",
                        warningCode: "GENERATION_WARNING",
                        entity: {
                            kind: String(body.entity.kind ?? ""),
                            id: String(body.entity.id ?? ""),
                            label: String(body.entity.name?.ru || body.entity.name?.en || body.entity.id || ""),
                        },
                    },
                ) };
            }
            const required = requiredFieldDiagnostics(body.entity);
            if (required.length > 0) {
                const error = new Error(`Предпросмотр остановлен: обязательных полей не заполнено — ${required.length}.`);
                error.status = 422;
                error.details = { errors: required, warnings: [], diagnostics: required };
                throw error;
            }
            const result = emitEntity(body.entity, buildCatalog(), moduleName);
            return { code: result.code, warnings: result.warnings, variable: result.variable, diagnostics: result.diagnostics };
        },
    },
    {
        method: "POST",
        path: /^\/api\/modules\/([^/]+)\/addon\/build$/,
        handle: (match) => {
            const moduleName = decodeURIComponent(match[1]);
            return withBatchContentLock(moduleName, "addon", () => buildAddonAndFinalize(moduleName));
        },
    },
    {
        // Свои картинки модуля: список, добавление (PNG → BLP) и удаление.
        method: "GET",
        path: /^\/api\/modules\/([^/]+)\/textures$/,
        handle: (match) => moduleTexturesInfo(decodeURIComponent(match[1])),
    },
    {
        method: "POST",
        path: /^\/api\/modules\/([^/]+)\/textures$/,
        handle: async (match, request) => {
            const body = await readBody(request);
            return addModuleTexture(decodeURIComponent(match[1]), body.name, body.dataUrl);
        },
    },
    {
        method: "DELETE",
        path: /^\/api\/modules\/([^/]+)\/textures\/([^/]+)$/,
        handle: (match) => removeModuleTexture(decodeURIComponent(match[1]), decodeURIComponent(match[2])),
    },
    {
        method: "POST",
        path: /^\/api\/modules\/([^/]+)\/addon\/validate$/,
        handle: async (match) => {
            const result = await typecheckAddon(decodeURIComponent(match[1]));
            const diagnostics = diagnosticsFromLegacy(result, {
                severity: "blocker",
                errorCode: "TYPESCRIPT_ERROR",
                source: "typescript",
            });
            if (!result.ok && !diagnostics.some((diagnostic) => diagnostic.severity === "blocker")) {
                diagnostics.push(
                    normalizeDiagnostic(result.raw || result.summary, {
                        severity: "blocker",
                        code: result.skipped ? "TYPESCRIPT_CHECK_SKIPPED" : "TYPESCRIPT_PROCESS_FAILED",
                        source: "typescript",
                    }),
                );
            }
            return { ...result, diagnostics: normalizeDiagnostics(diagnostics) };
        },
    },
    {
        method: "POST",
        path: /^\/api\/modules\/([^/]+)\/generate$/,
        handle: (match) => {
            const moduleName = decodeURIComponent(match[1]);
            return withBatchContentLock(moduleName, "", () => {
                const { files, warnings, excluded, directory, diagnostics } = generateChecked(moduleName);
                return { files, warnings, excluded, directory, diagnostics };
            });
        },
    },
    {
        method: "POST",
        path: /^\/api\/modules\/([^/]+)\/validate$/,
        handle: async (match) => {
            const moduleName = decodeURIComponent(match[1]);
            return withBatchContentLock(moduleName, "", async () => {
                const { generation, entities } = prepareGeneration(moduleName);
                const result = await typecheckGeneratedModule(moduleName, generation.outputs);
                // Компилятор не знает, есть ли существо №299 в базе — проверяем отдельно.
                try {
                    result.references = await checkReferences(entities, buildIR);
                } catch (error) {
                    // Справочник недоступен: объясняем, но результат компилятора не теряем
                    const note = `Ссылки проверить не удалось: ${error.message}`;
                    result.references = {
                        problems: [],
                        checked: 0,
                        unavailable: true,
                        note,
                        diagnostics: [normalizeDiagnostic(note, { severity: "warning", code: "REFERENCE_CHECK_UNAVAILABLE", source: "references" })],
                    };
                }
                const diagnostics = normalizeDiagnostics([
                    ...diagnosticsFromLegacy(generation, { source: "preflight" }),
                    ...diagnosticsFromLegacy(result, { source: "typescript" }),
                    ...diagnosticsFromLegacy({ references: result.references }, { source: "references" }),
                ]);
                return {
                    ...result,
                    ok: result.ok && !diagnostics.some((diagnostic) => diagnostic.severity === "blocker"),
                    warnings: generation.warnings,
                    excluded: generation.excluded,
                    diagnostics,
                };
            });
        },
    },
    {
        method: "POST",
        path: /^\/api\/modules\/([^/]+)\/eject$/,
        handle: (match) => {
            const moduleName = decodeURIComponent(match[1]);
            return withBatchContentLock(moduleName, "", ({ locks }) => {
                const result = ejectModule(moduleName, { preserveContentLock: true });
                const content = join(modulePath(moduleName), "content");
                const contentLock = locks.find((lock) => lock.parentDirectory === content);
                if (contentLock) contentLock.removeParentOnRelease = true;
                return result;
            });
        },
    },
    {
        method: "GET",
        path: /^\/api\/modules\/([^/]+)\/generated$/,
        handle: (match, _request, url) => {
            const moduleName = decodeURIComponent(match[1]);
            const file = (url.searchParams.get("file") ?? "spells").replace(/[^a-z0-9_-]/gi, "");
            const path = join(generatedDir(moduleName), `${file}.ts`);
            return { file, exists: existsSync(path), code: existsSync(path) ? readFileSync(path, "utf8") : "" };
        },
    },
];

// Карты зон и текстуры моделей распаковываются по первому запросу, а распаковка
// теперь асинхронная — значит, и отдача статики тоже.
async function serveStatic(request, response, url) {
    // Картинка иконки: /icons/spell_fire_flamebolt.png. Номер тоже понимаем —
    // так лежали PNG в старых наборах (<id>.png), и ссылки на них ещё встречаются.
    const iconMatch = /^\/icons\/(.+)\.png$/.exec(url.pathname);
    if (iconMatch) {
        let file = "";
        try {
            file = iconFileFor(decodeURIComponent(iconMatch[1]));
        } catch {
            file = "";
        }
        if (!file) {
            response.writeHead(404).end("no icon");
            return true;
        }
        sendFile(response, file);
        return true;
    }

    // Карта зоны: /worldmap/30.png — склеивается из плиток клиента по первому запросу
    if (url.pathname.startsWith("/worldmap/")) {
        let file = "";
        try {
            file = await zoneTile(Number(url.pathname.slice("/worldmap/".length).replace(/\.png$/i, "")));
        } catch {
            file = "";
        }
        if (!file) {
            response.writeHead(404).end("no map");
            return true;
        }
        sendFile(response, file);
        return true;
    }

    // Текстура модели: /model-texture/Creature/Wolf/Wolf.png — распаковывается по запросу
    if (url.pathname.startsWith("/model-texture/")) {
        let file = "";
        try {
            file = await textureFile(decodeURIComponent(url.pathname.slice("/model-texture/".length)).replace(/\//g, "\\"));
        } catch {
            file = "";
        }
        if (!file) {
            response.writeHead(404).end("no texture");
            return true;
        }
        sendFile(response, file);
        return true;
    }

    // Звук из клиента: /sound/3-0.wav — распаковывается по первому запросу.
    const sound = /^\/sound\/(\d+)-(\d+)\.(wav|mp3)$/i.exec(url.pathname);
    if (sound) {
        let file = "";
        try {
            file = await soundFile(Number(sound[1]), Number(sound[2]));
        } catch {
            file = "";
        }
        if (!file) {
            response.writeHead(404).end("no sound");
            return true;
        }
        sendFile(response, file);
        return true;
    }

    // Распакованные текстуры и шрифты клиента: /ui/Interface/Buttons/X.png, /ui/Fonts/X.TTF
    if (url.pathname.startsWith("/ui/")) {
        let file = "";
        try {
            const wanted = decodeURIComponent(url.pathname.slice(4));
            // Своих картинок модуля в клиенте ещё нет — предпросмотр берём из кэша студии.
            file = uiFileFor(wanted) || moduleTexturePreview(wanted.replace(/\//g, "\\"));
        } catch {
            file = "";
        }
        if (!file) {
            response.writeHead(404).end("no texture");
            return true;
        }
        sendFile(response, file);
        return true;
    }

    const roots = { "/shared/": join(STUDIO_ROOT, "shared"), "/web/": join(STUDIO_ROOT, "web") };
    for (const [prefix, root] of Object.entries(roots)) {
        if (!url.pathname.startsWith(prefix)) continue;
        let relative;
        try {
            relative = normalize(decodeURIComponent(url.pathname.slice(prefix.length))).replace(/^(\.\.[/\\])+/, "");
        } catch {
            // Битая escape-последовательность в адресе (например /web/%zz) — это не файл
            response.writeHead(400).end("Bad request");
            return true;
        }
        const path = join(root, relative);
        if (!path.startsWith(root)) {
            response.writeHead(403).end("Forbidden");
            return true;
        }
        sendFile(response, path);
        return true;
    }

    if (url.pathname === "/" || url.pathname === "/index.html") {
        sendFile(response, join(STUDIO_ROOT, "web", "index.html"));
        return true;
    }
    if (url.pathname === "/favicon.ico") {
        response.writeHead(204).end();
        return true;
    }
    return false;
}

async function handle(request, response) {
    const url = new URL(request.url, "http://localhost");
    applyLanguage(request);
    response.studioLanguage = loadConfig().lang === "en" || request.headers["x-studio-lang"] === "en" ? "en" : "ru";

    if (!url.pathname.startsWith("/api/")) {
        if (await serveStatic(request, response, url)) return;
        response.writeHead(404).end("Not found");
        return;
    }

    for (const route of ROUTES) {
        if (route.method !== request.method) continue;
        const match = route.path.exec(url.pathname);
        if (!match) continue;
        try {
            const payload = await route.handle(match, request, url);
            sendJson(response, 200, payload ?? { ok: true });
        } catch (error) {
            console.error(`[студия] ${request.method} ${url.pathname}: ${error.message}`);
            if (error.closeConnection) {
                // Тело запроса дочитано не будет: отвечаем и закрываем соединение,
                // чтобы клиент не ждал ответа на следующий запрос в той же сессии.
                response.setHeader("connection", "close");
                response.on("finish", () => request.socket?.destroy());
            }
            // Обработчик может уточнить ответ: свой код (409 «есть зависимые») и
            // данные, без которых сообщение бесполезно (список этих зависимых).
            sendJson(response, error.closeConnection ? 413 : (error.status ?? 400), {
                error: error.message,
                ...(error.code && !error.details?.code ? { code: error.code } : {}),
                ...(error.report && !error.details?.report ? { report: error.report } : {}),
                ...(error.details ?? {}),
            });
        }
        return;
    }
    sendJson(response, 404, { error: t(`Неизвестный запрос: {1}`, { 1: url.pathname }) });
}

function openBrowser(address) {
    try {
        if (process.platform === "win32") spawn("cmd", ["/c", "start", "", address], { detached: true, stdio: "ignore" }).unref();
        else if (process.platform === "darwin") spawn("open", [address], { detached: true, stdio: "ignore" }).unref();
        else spawn("xdg-open", [address], { detached: true, stdio: "ignore" }).unref();
    } catch {
        /* браузер можно открыть и вручную */
    }
}

/**
 * Сервер студии сам по себе — без прослушивания порта и без вывода в консоль.
 * Отдельно от start() ради тестов: они поднимают его на свободном порту и
 * закрывают, а баннер и открытие браузера им только мешают.
 */
export function createStudioServer() {
    // Valid interrupted batch/rename transactions are rolled back or cleaned
    // before the first request. Conflicts stay on disk and surface on the next
    // module mutation instead of preventing Studio from starting at all.
    try {
        for (const module of listModules()) {
            try { recoverBatchTransaction(module.name); }
            catch { /* conflict remains intact and is reported by module/mutation routes */ }
            try { recoverEntityRename(module.name); }
            catch { /* conflict remains intact and is reported by module/mutation routes */ }
        }
    } catch {
        // An unconfigured installation is a normal first-run state.
    }
    return createServer((request, response) => {
        handle(request, response).catch((error) => {
            console.error(error);
            if (!response.headersSent) sendJson(response, 500, { error: error.message });
        });
    });
}

function start() {
    const config = loadConfig();
    const port = Number(process.env.PORT ?? config.port ?? 8787);
    const server = createStudioServer();

    server.listen(port, "127.0.0.1", () => {
        const address = `http://localhost:${port}`;
        console.log("");
        console.log("  Студия контента tswow");
        console.log(`  Интерфейс:   ${address}`);
        console.log(`  Инсталяция:  ${config.installPath || "НЕ НАЙДЕНА — укажите путь в интерфейсе"}`);
        console.log(`  Датасет:     ${config.dataset || "—"}`);
        console.log("");
        console.log("  Закройте это окно, чтобы остановить студию.");
        console.log("");
        if (config.openBrowser && !process.argv.includes("--no-open")) openBrowser(address);

        // Тяжёлые справочники прогреваем заранее, чтобы интерфейс не ждал.
        setTimeout(() => {
            try {
                buildCatalog();
                iconCatalog();
            } catch (error) {
                console.warn(`[студия] справочники пока недоступны: ${error.message}`);
            }
            // В репозитории лежит только код: ассеты клиента студия достаёт сама
            // при первом запуске. Дальше эта проверка ничего не делает.
            try {
                firstRunOnStart();
            } catch (error) {
                console.warn(`[студия] первый запуск: ${error.message}`);
            }
            // Папки от аварийно завершённых запусков: подбираем их один раз здесь,
            // а не при распаковке — только сейчас видно, что мы никому не мешаем.
            try {
                const left = sweepModelTemp() + sweepMeshTemp();
                if (left > 0) console.log(`[студия] убрано брошенных временных папок: ${left}`);
            } catch {
                /* не убралось — не беда, попробуем в следующий запуск */
            }
            // Индекс офлайн-дампа собирается пару секунд. Раньше эти секунды ждал
            // первый же поиск по предметам; теперь они проходят до того, как спросят.
            try {
                if (findDump()) tdbIndex().catch(() => {});
            } catch {
                /* дампа нет — искать будем в живой базе */
            }
        }, 50);
    });

    server.on("error", (error) => {
        if (error.code === "EADDRINUSE") {
            console.error(`\n  Порт ${port} занят. Возможно, студия уже запущена: откройте http://localhost:${port}\n`);
        } else {
            console.error(error);
        }
        process.exit(1);
    });
}

// Запускаем только при прямом запуске файла: тесты импортируют main.mjs ради
// createStudioServer(), и поднимать при этом настоящий сервер не нужно.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) start();
