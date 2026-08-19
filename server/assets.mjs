// Свои картинки модуля: PNG из студии превращается в BLP и ложится в assets
// модуля — оттуда tswow отдаёт его клиенту вместе со сборкой.
//
// Игровой путь получается вида Interface\AddOns\<модуль>-textures\<имя>, то есть
// такой же, как у любой штатной текстуры: его можно вписать в любое поле
// текстуры дизайнера. Рядом, в кэше студии, остаётся исходный PNG — только для
// предпросмотра на холсте (в клиент он не попадает).

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { installPaths, STUDIO_ROOT } from "./config.mjs";
import { listEntities, modulePath } from "./project.mjs";
import { slugify } from "../shared/model.mjs";

/** Куда кладём PNG для предпросмотра: cache/module-textures/<папка>/<имя>.png */
const PREVIEW_ROOT = join(STUDIO_ROOT, "cache", "module-textures");
const TEMP_ROOT = join(STUDIO_ROOT, "cache", "assets.tmp");
/** Ограничение на картинку: больше в аддон класть незачем, а тело запроса у студии 8 МБ. */
const MAX_BYTES = 4 * 1024 * 1024;

/**
 * Имя файла без расширения: латиница, цифры, дефис и подчёркивание.
 *
 * Кириллицу переводит slugify из общей модели — тот же перевод, что у имён записей.
 * Без него «Кнопка1.png» и «Меню1.png» обе превращались в «1» и молча затирали
 * друг друга: от русского названия оставалась только цифра.
 */
export function safeTextureName(name) {
    const withoutExtension = String(name ?? "").trim().replace(/\.[a-z0-9]+$/i, "");
    return slugify(withoutExtension)
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 40)
        .replace(/-+$/g, "");
}

/** Папка картинок модуля внутри клиента (общая часть игрового пути). */
export function moduleTextureFolder(moduleName) {
    return `${safeTextureName(moduleName) || "module"}-textures`;
}

/** Игровой путь картинки — без расширения, как ждёт SetTexture. */
export function moduleTexturePath(moduleName, name) {
    return `Interface\\AddOns\\${moduleTextureFolder(moduleName)}\\${name}`;
}

function assetsDir(moduleName) {
    return join(modulePath(moduleName), "assets", "Interface", "AddOns", moduleTextureFolder(moduleName));
}

function previewDir(moduleName) {
    return join(PREVIEW_ROOT, moduleTextureFolder(moduleName));
}

/**
 * Файл предпросмотра по игровому пути (Interface\AddOns\<папка>\<имя>) — для
 * отдачи в браузер. Пусто, если такой картинки студия не знает.
 */
export function moduleTexturePreview(pathLike) {
    const clean = String(pathLike ?? "").replace(/\//g, "\\").replace(/\.(png|blp)$/i, "");
    const match = /^interface\\addons\\([a-z0-9_-]+)\\([a-z0-9_-]+)$/i.exec(clean);
    if (!match) return "";
    const file = join(PREVIEW_ROOT, match[1].toLowerCase(), `${match[2].toLowerCase()}.png`);
    return existsSync(file) ? file : "";
}

/** Ширина и высота PNG из заголовка IHDR — чтобы предупредить о неподходящем размере. */
function pngSize(buffer) {
    if (buffer.length < 24 || buffer.readUInt32BE(0) !== 0x89504e47) return { width: 0, height: 0 };
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function isPowerOfTwo(value) {
    return value > 0 && (value & (value - 1)) === 0;
}

function run(command, args, options = {}) {
    return new Promise((resolve) => {
        const child = spawn(command, args, { windowsHide: true, ...options });
        let out = "";
        child.stdout?.on("data", (chunk) => (out += chunk.toString()));
        child.stderr?.on("data", (chunk) => (out += chunk.toString()));
        child.on("error", (error) => resolve({ code: -1, out: `${out}${error.message}` }));
        child.on("close", (code) => resolve({ code: code ?? -1, out }));
    });
}

/** Все свои картинки модуля. */
export function listModuleTextures(moduleName) {
    const dir = assetsDir(moduleName);
    // Экраны хранят игровой путь картинки обычной строкой, поэтому ищем прямо в json —
    // так находятся и поля текстур, и путь, вписанный руками. Сравниваем вместе с
    // кавычками: без них «…\btn» совпало бы и с «…\btn2».
    let screens = [];
    try {
        screens = listEntities(moduleName, "addon").map((entity) => ({ id: entity.id, json: JSON.stringify(entity).toLowerCase() }));
    } catch {
        /* модуля без записей достаточно: тогда и ссылок нет */
    }
    let names = [];
    try {
        names = readdirSync(dir).filter((name) => /\.blp$/i.test(name));
    } catch {
        return [];
    }
    return names
        .map((file) => {
            const name = file.replace(/\.blp$/i, "");
            const preview = join(previewDir(moduleName), `${name}.png`);
            let size = 0;
            try {
                size = statSync(join(dir, file)).size;
            } catch {
                /* файл мог исчезнуть */
            }
            const quoted = JSON.stringify(moduleTexturePath(moduleName, name)).toLowerCase();
            return {
                name,
                path: moduleTexturePath(moduleName, name),
                png: existsSync(preview),
                bytes: size,
                usedBy: screens.filter((entity) => entity.json.includes(quoted)).map((entity) => entity.id),
            };
        })
        .sort((left, right) => left.name.localeCompare(right.name));
}

/**
 * Кладёт свою картинку в модуль: PNG → BLP рядом с остальными ассетами.
 * @param {string} moduleName модуль
 * @param {string} rawName    имя файла (расширение необязательно)
 * @param {string} dataUrl    data:image/png;base64,… из браузера
 */
export async function addModuleTexture(moduleName, rawName, dataUrl) {
    const converter = join(installPaths().root, "bin", "BLPConverter", "blpconverter.exe");
    if (!existsSync(converter)) throw new Error("В инсталяции tswow нет bin/BLPConverter/blpconverter.exe — конвертировать нечем.");

    let name = safeTextureName(rawName);
    if (!name) throw new Error("Не разобрал имя картинки: оставьте латиницу, цифры, дефис или подчёркивание.");

    const base64 = String(dataUrl ?? "").replace(/^data:image\/png;base64,/i, "");
    if (!base64 || base64 === dataUrl) throw new Error("Нужен файл PNG: другие форматы клиент не примет.");
    const buffer = Buffer.from(base64, "base64");
    if (buffer.length === 0) throw new Error("Файл пустой.");
    if (buffer.length > MAX_BYTES) throw new Error(`Картинка больше ${Math.round(MAX_BYTES / 1024 / 1024)} МБ — уменьшите её.`);
    const { width, height } = pngSize(buffer);
    if (!width || !height) throw new Error("Это не PNG: студия кладёт в модуль только PNG (их же понимает конвертер tswow).");

    const warnings = [];
    if (!isPowerOfTwo(width) || !isPowerOfTwo(height)) {
        warnings.push(`Стороны картинки ${width}×${height} — не степень двойки. Клиент такие текстуры показывает криво: приведите к 64, 128, 256, 512…`);
    }

    // Разные файлы всё ещё могут дать одно чистое имя — обрезка по длине, одинаковые
    // имена из разных папок. Дальше renameSync стёр бы чужую картинку без единого слова.
    const wanted = name;
    for (let index = 2; existsSync(join(assetsDir(moduleName), `${name}.blp`)); index++) name = `${wanted}-${index}`;
    if (name !== wanted) warnings.push(`Картинка «${wanted}» в модуле уже была — новая легла как «${name}».`);

    rmSync(TEMP_ROOT, { recursive: true, force: true });
    mkdirSync(TEMP_ROOT, { recursive: true });
    const temporaryPng = join(TEMP_ROOT, `${name}.png`);
    writeFileSync(temporaryPng, buffer);

    try {
        // Конвертер кладёт .blp рядом с исходником; имена относительные — командная строка короче.
        const result = await run(converter, [`${name}.png`], { cwd: TEMP_ROOT });
        const temporaryBlp = join(TEMP_ROOT, `${name}.blp`);
        if (!existsSync(temporaryBlp) || statSync(temporaryBlp).size === 0) {
            throw new Error(`Конвертер не сделал BLP: ${result.out.trim() || `код ${result.code}`}`);
        }

        const target = assetsDir(moduleName);
        mkdirSync(target, { recursive: true });
        renameSync(temporaryBlp, join(target, `${name}.blp`));

        // PNG остаётся в кэше студии: он нужен только холсту предпросмотра.
        const preview = previewDir(moduleName);
        mkdirSync(preview, { recursive: true });
        writeFileSync(join(preview, `${name}.png`), buffer);

        return { name, path: moduleTexturePath(moduleName, name), width, height, warnings };
    } finally {
        rmSync(TEMP_ROOT, { recursive: true, force: true });
    }
}

/** Убирает свою картинку из модуля вместе с предпросмотром. */
export function removeModuleTexture(moduleName, rawName) {
    const name = safeTextureName(rawName);
    if (!name) throw new Error("Не разобрал имя картинки.");
    const blp = join(assetsDir(moduleName), `${name}.blp`);
    if (!existsSync(blp)) throw new Error(`Картинки «${name}» в модуле нет.`);
    rmSync(blp, { force: true });
    rmSync(join(previewDir(moduleName), `${name}.png`), { force: true });
    return { name, removed: true };
}

/** Подсказка для интерфейса: куда именно легли файлы. */
export function moduleTexturesInfo(moduleName) {
    return {
        folder: moduleTextureFolder(moduleName),
        directory: assetsDir(moduleName),
        items: listModuleTextures(moduleName),
    };
}
