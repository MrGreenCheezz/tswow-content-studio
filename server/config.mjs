// Поиск и хранение настроек студии: где лежит инсталяция tswow, какой датасет
// использовать для справочников, на каком порту работать.
//
// Инструмент задуман универсальным: ни один путь не зашит в код, всё либо
// определяется автоматически, либо задаётся в studio.config.json.

import { existsSync, readFileSync } from "node:fs";
import { readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_VISIBLE, isLocaleCode } from "../shared/locales.mjs";
import { writeFileAtomic } from "./atomic.mjs";

export const STUDIO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
/**
 * Файл настроек. STUDIO_CONFIG подменяет его целиком — это нужно тестам: они
 * поднимают «инсталяцию» во временной папке и не должны трогать настоящую.
 */
const CONFIG_FILE = process.env.STUDIO_CONFIG ? resolve(process.env.STUDIO_CONFIG) : join(STUDIO_ROOT, "studio.config.json");

const DEFAULTS = {
    /** Корень инсталяции tswow (папка, где лежат bin/ и modules/). */
    installPath: "",
    /** Датасет, из которого берутся справочники DBC. Пусто — выбрать первый найденный. */
    dataset: "",
    /** Порт локального веб-сервера. */
    port: 8787,
    /** Открывать браузер при старте. */
    openBrowser: true,
    /** Папка с распакованными PNG-иконками (необязательно, для предпросмотра). */
    iconsPath: "",
    /** Папка клиента игры (для распаковки иконок); пусто — взять из node.conf tswow. */
    clientPath: "",
    /**
     * Главный язык игрового контента: на нём заполняется обязательное поле записи,
     * по нему запись подписана в списках. Пусто — берётся из языка интерфейса.
     * Это НЕ язык самой студии (lang): человек может работать в английском
     * интерфейсе и писать контент по-русски, и наоборот.
     */
    primaryLocale: "",
    /** Какие ещё языки показывать в форме. Главный виден всегда. */
    locales: [],
};

/** @returns {boolean} похожа ли папка на корень инсталяции tswow */
export function looksLikeInstall(path) {
    if (!path) return false;
    try {
        return (
            statSync(path).isDirectory() &&
            existsSync(join(path, "modules")) &&
            existsSync(join(path, "bin", "scripts", "wow", "wotlk", "std"))
        );
    } catch {
        return false;
    }
}

/** Кандидаты на роль инсталяции: соседние папки и родители студии. */
function detectInstall() {
    const parent = resolve(STUDIO_ROOT, "..");
    const candidates = [
        join(parent, "tswow-install"),
        join(parent, "tswow"),
        join(parent, "install"),
        STUDIO_ROOT,
        parent,
        process.cwd(),
    ];
    // Плюс любая соседняя папка, внутри которой есть install-подобная структура.
    try {
        for (const name of readdirSync(parent)) {
            candidates.push(join(parent, name));
            candidates.push(join(parent, name, "tswow-install"));
        }
    } catch {
        /* родительская папка недоступна — не страшно */
    }
    for (const candidate of candidates) {
        if (looksLikeInstall(candidate)) return resolve(candidate);
    }
    return "";
}

/** Все датасеты инсталяции: modules/<mod>/datasets/<name>/dataset.conf */
export function listDatasets(installPath) {
    const found = [];
    const modulesDir = join(installPath, "modules");
    if (!existsSync(modulesDir)) return found;
    for (const mod of readdirSync(modulesDir)) {
        const datasetsDir = join(modulesDir, mod, "datasets");
        if (!existsSync(datasetsDir)) continue;
        for (const name of readdirSync(datasetsDir)) {
            const dir = join(datasetsDir, name);
            if (!existsSync(join(dir, "dataset.conf"))) continue;
            found.push({
                id: `${mod}.${name}`,
                module: mod,
                name,
                path: dir,
                dbc: join(dir, "dbc"),
                hasDbc: existsSync(join(dir, "dbc")),
            });
        }
    }
    return found;
}

let cached = null;

export function loadConfig({ reload = false } = {}) {
    if (cached && !reload) return cached;

    let stored = {};
    if (existsSync(CONFIG_FILE)) {
        try {
            stored = JSON.parse(readFileSync(CONFIG_FILE, "utf8"));
        } catch (error) {
            console.warn(`[студия] studio.config.json повреждён, использую значения по умолчанию: ${error.message}`);
        }
    }

    const config = { ...DEFAULTS, ...stored };
    if (!looksLikeInstall(config.installPath)) config.installPath = detectInstall();

    // Главный язык не задан или задан мусором — идём от языка интерфейса: для
    // большинства это одно и то же, а спрашивать при первом запуске лишнее.
    if (!isLocaleCode(config.primaryLocale)) config.primaryLocale = config.lang === "en" ? "en" : "ru";
    const visible = Array.isArray(config.locales) ? config.locales.filter(isLocaleCode) : [];
    config.locales = visible.length > 0 ? visible : [...DEFAULT_VISIBLE];

    const datasets = config.installPath ? listDatasets(config.installPath) : [];
    if (!datasets.some((set) => set.id === config.dataset)) {
        const preferred = datasets.find((set) => set.hasDbc) ?? datasets[0];
        config.dataset = preferred ? preferred.id : "";
    }

    cached = config;
    return config;
}

export function saveConfig(patch) {
    const config = { ...loadConfig(), ...patch };
    if (patch.installPath !== undefined) {
        // Смена инсталяции сбрасывает выбранный датасет — он ищется заново.
        config.installPath = patch.installPath ? resolve(patch.installPath) : "";
        if (patch.dataset === undefined) config.dataset = "";
    }
    cached = null;
    writeFileAtomic(
        CONFIG_FILE,
        `${JSON.stringify(
            {
                installPath: config.installPath,
                dataset: config.dataset,
                port: config.port,
                openBrowser: config.openBrowser,
                iconsPath: config.iconsPath,
                clientPath: config.clientPath,
                lang: config.lang === "en" ? "en" : "ru",
                primaryLocale: config.primaryLocale,
                locales: config.locales,
            },
            null,
            4,
        )}\n`,
        { encoding: "utf8" },
    );
    return loadConfig({ reload: true });
}

/** Текущий датасет как объект (или undefined). */
export function currentDataset(config = loadConfig()) {
    if (!config.installPath) return undefined;
    const datasets = listDatasets(config.installPath);
    return datasets.find((set) => set.id === config.dataset) ?? datasets[0];
}

/** Пути внутри инсталяции, которые нужны студии. */
export function installPaths(config = loadConfig()) {
    const root = config.installPath;
    return {
        root,
        modules: join(root, "modules"),
        std: join(root, "bin", "scripts", "wow", "wotlk", "std"),
        dbcDefs: join(root, "bin", "scripts", "wow", "wotlk", "dbc"),
        node: join(root, "bin", "node", "node.exe"),
        mysql: join(root, "bin", "mysql", "mysql.exe"),
        nodeModules: join(root, "node_modules"),
    };
}
