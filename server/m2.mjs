// Разбор моделей клиента (.m2 + .skin) в геометрию для предпросмотра.
//
// Структуры взяты из WMVx (src/core/modeling/M2Definitions.h): вершина WotLK —
// позиция, веса и индексы костей, нормаль, UV и два float (48 байт), а вид
// (.skin, версия 264) — это id[4] и пять массивов: indices, triangles,
// properties, submeshes, textureUnits, дальше boneCountMax.
//
// Кости и анимацию не трогаем: для предпросмотра достаточно позы привязки —
// именно её и хранят вершины. Зато честно раскладываем модель по подсеткам и
// подбираем каждой свою текстуру, иначе существо вышло бы одноцветным.

import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { STUDIO_ROOT } from "./config.mjs";
import { detectClientPath } from "./icons.mjs";
import { hasContent, safePath } from "./textures.mjs";
import { cachedMesh, storeMesh } from "./meshcache.mjs";
import { runProcess } from "./proc.mjs";
import { run as runJob } from "./jobs.mjs";

const TEMP_ROOT = join(STUDIO_ROOT, "cache", "m2.tmp");

/**
 * Своя папка на каждую распаковку. Раньше все запросы делили одну, и это было
 * безопасно: распаковщик запускался через spawnSync, так что пока он работал,
 * второму запросу всё равно было не подойти. Теперь запуск асинхронный, и общая
 * папка означала бы, что два запроса выносят файлы друг у друга.
 */
let tempCounter = 0;
function newTemp() {
    // Общую папку не чистим НИКОГДА. Прежняя уборка «мусора от прошлого запуска»
    // при первой же распаковке сносила TEMP_ROOT целиком — вместе с папками
    // чужих процессов, которые распаковывали прямо в этот момент. Ловилось это
    // как EBUSY на ровном месте: студия открыта, тесты идут, и кто-то из двоих
    // теряет файлы. Своя папка на распаковку убирается сама (см. вызовы rmSync
    // ниже), а осиротевшие после аварийного завершения подбирает sweepTemp().
    tempCounter += 1;
    const dir = join(TEMP_ROOT, `${process.pid}-${tempCounter}`);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    return dir;
}

/**
 * Убрать из временной папки чужие брошенные подпапки — те, чей процесс уже не жив.
 * Вызывается один раз при старте студии, а не при распаковке: только в этот
 * момент можно быть уверенным, что мы никому не мешаем.
 *
 * Функция общая: тем же способом временную папку заводит server/models.mjs.
 */
export function sweepTempRoot(root) {
    let names = [];
    try {
        names = readdirSync(root);
    } catch {
        return 0;
    }
    let removed = 0;
    for (const name of names) {
        const pid = Number(String(name).split("-")[0]);
        if (!Number.isFinite(pid) || pid === process.pid) continue;
        try {
            // Сигнал 0 ничего не посылает — только проверяет, жив ли процесс.
            process.kill(pid, 0);
            continue; // жив: его папка не наша забота
        } catch (error) {
            // EPERM означает «процесс есть, но не наш» — тоже не трогаем.
            if (error?.code === "EPERM") continue;
        }
        try {
            rmSync(join(root, name), { recursive: true, force: true });
            removed += 1;
        } catch {
            /* занято прямо сейчас — оставим на следующий раз */
        }
    }
    return removed;
}

/** Уборка временной папки разбора моделей. */
export function sweepTemp() {
    return sweepTempRoot(TEMP_ROOT);
}

/** Строка списка для mpqextractor: «плоскоеИмя.расширение<таб>путь в клиенте». */
function listLine(path) {
    return `${flatName(path)}${path.slice(path.lastIndexOf("."))}\t${path}`;
}

/** Что из заказанного действительно распаковалось: путь в клиенте → содержимое файла. */
function collect(temp, paths) {
    const found = new Map();
    for (const path of paths) {
        const file = join(temp, `${flatName(path)}${path.slice(path.lastIndexOf("."))}`);
        if (hasContent(file)) found.set(path, readFileSync(file));
    }
    return found;
}

/** Смещения полей заголовка M2 (версия 264, WotLK). */
const HEADER = {
    vertices: 60, // размер и смещение массива вершин
    skinProfiles: 68,
    textures: 80,
    textureCombos: 128, // таблица подстановки текстур (uint16)
};
const VERTEX_SIZE = 48;
/** Запись подсетки в .skin: id, level, начало и число вершин, начало и число индексов. */
const SUBMESH_SIZE = 48;
/** Запись блока отрисовки (M2Batch) в .skin версии 264. */
const BATCH_SIZE = 24;

function flatName(path) {
    return String(path)
        .replace(/\//g, "\\")
        .replace(/\.(m2|mdx|skin|blp|wmo)$/i, "")
        .toLowerCase()
        .replace(/[^a-z0-9_\\-]/g, "-")
        .split("\\")
        .join("__");
}

/**
 * Достаёт файлы клиента во временную папку.
 * @returns {Promise<Map<string, Buffer>|null>} путь в клиенте → содержимое файла
 */
export async function extractClientFiles(paths, { signal } = {}) {
    const client = detectClientPath();
    const extractor = join(STUDIO_ROOT, "tools", "mpqextractor.exe");
    if (!client || !existsSync(extractor) || paths.length === 0) return null;
    const temp = newTemp();
    try {
        const list = join(temp, "list.txt");
        writeFileSync(list, paths.map(listLine).join("\n"), "utf8");
        await runProcess(extractor, [client, temp, list], { signal });
        return collect(temp, paths);
    } finally {
        rmSync(temp, { recursive: true, force: true });
    }
}

/**
 * Синхронный вариант — остался ради wmo.mjs: постройки разбираются там без
 * обещаний, а перевод wmoMesh() на асинхронность — правка в другом файле.
 * Всё остальное в студии ходит через extractClientFiles().
 */
export function extractFiles(paths) {
    const client = detectClientPath();
    const extractor = join(STUDIO_ROOT, "tools", "mpqextractor.exe");
    if (!client || !existsSync(extractor) || paths.length === 0) return null;
    const temp = newTemp();
    try {
        const list = join(temp, "list.txt");
        writeFileSync(list, paths.map(listLine).join("\n"), "utf8");
        spawnSync(extractor, [client, temp, list], { windowsHide: true, encoding: "utf8" });
        return collect(temp, paths);
    } finally {
        rmSync(temp, { recursive: true, force: true });
    }
}

function readArray(data, at) {
    return { size: data.readUInt32LE(at), offset: data.readUInt32LE(at + 4) };
}

/** Путь к модели в том виде, в каком он лежит в архивах: .mdx из DBC — это .m2. */
function modelPathOf(value) {
    const model = String(value ?? "").replace(/\//g, "\\").replace(/\.(mdx|m2)$/i, ".m2");
    return model && safePath(model) ? model : "";
}

/**
 * Геометрия модели для предпросмотра.
 * @param {string} modelPath путь в клиенте (.mdx из DBC тоже подойдёт)
 * @returns {Promise<{positions: number[], normals: number[], uvs: number[], parts: Array, textures: string[], bounds: object}|null>}
 */
export function modelMesh(modelPath) {
    return modelMeshAny([modelPath]);
}

/**
 * То же, но из нескольких путей-кандидатов: берём первый, который нашёлся.
 * Это нужно предметам — клиент раскладывает их модели по папкам (оружие, шлемы,
 * щиты), а в DBC записано одно голое имя файла. Распаковка идёт одним заходом.
 * @param {string[]} candidates
 */
export async function modelMeshAny(candidates) {
    const models = (Array.isArray(candidates) ? candidates : [candidates]).map(modelPathOf).filter(Boolean);
    if (models.length === 0) return null;
    // Разобранное уже лежит рядом: в кэш попадает только тот путь, который нашёлся,
    // так что попадание сразу отвечает и на вопрос «какой из кандидатов верный».
    for (const model of models) {
        const cached = cachedMesh(model);
        if (cached) return cached;
    }
    // Ключ задачи — весь набор кандидатов: у вещи их полдюжины, распаковка всё
    // равно идёт одним заходом, и делить её на отдельные задачи нечего.
    return runJob(`model:${models.join("|").toLowerCase()}`, `Модель ${shortName(models[0])}`, async (report) => {
        // Вид модели лежит отдельным файлом: <модель без .m2>00.skin
        const skinOf = (model) => `${model.slice(0, -3)}00.skin`;
        const files = await extractClientFiles(models.flatMap((model) => [model, skinOf(model)]), { signal: report.signal });
        report.check();
        for (const model of models) {
            const mesh = meshOf(model, files?.get(model), files?.get(skinOf(model)));
            if (mesh) return storeMesh(model, mesh);
        }
        return null;
    });
}

/** Имя файла без папок — этого хватает, чтобы узнать модель в полосе состояния. */
function shortName(path) {
    const text = String(path);
    return text.slice(text.lastIndexOf("\\") + 1);
}

/** Разбор уже распакованных файлов модели и её вида. */
function meshOf(model, data, skin) {
    if (!data || data.length < 200 || data.toString("latin1", 0, 4) !== "MD20") return null;

    const vertices = readArray(data, HEADER.vertices);
    if (!vertices.size || vertices.offset + vertices.size * VERTEX_SIZE > data.length) return null;

    const positions = new Array(vertices.size * 3);
    const normals = new Array(vertices.size * 3);
    const uvs = new Array(vertices.size * 2);
    const bounds = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
    for (let index = 0; index < vertices.size; index++) {
        const at = vertices.offset + index * VERTEX_SIZE;
        // Клиент держит Z вверх, а вебгл — Y: меняем оси сразу здесь.
        const x = data.readFloatLE(at);
        const y = data.readFloatLE(at + 4);
        const z = data.readFloatLE(at + 8);
        positions[index * 3] = x;
        positions[index * 3 + 1] = z;
        positions[index * 3 + 2] = -y;
        normals[index * 3] = data.readFloatLE(at + 20);
        normals[index * 3 + 1] = data.readFloatLE(at + 28);
        normals[index * 3 + 2] = -data.readFloatLE(at + 24);
        uvs[index * 2] = data.readFloatLE(at + 32);
        uvs[index * 2 + 1] = data.readFloatLE(at + 36);
        bounds.min[0] = Math.min(bounds.min[0], x);
        bounds.min[1] = Math.min(bounds.min[1], z);
        bounds.min[2] = Math.min(bounds.min[2], -y);
        bounds.max[0] = Math.max(bounds.max[0], x);
        bounds.max[1] = Math.max(bounds.max[1], z);
        bounds.max[2] = Math.max(bounds.max[2], -y);
    }

    // Имена текстур модели (см. типы слотов ниже).
    const textureArray = readArray(data, HEADER.textures);
    const textures = [];
    const textureTypes = [];
    for (let index = 0; index < textureArray.size; index++) {
        const at = textureArray.offset + index * 16;
        if (at + 16 > data.length) break;
        // Тип слота: 0 — имя в самой модели, 1 — склеенное тело персонажа,
        // 2 — надетая вещь, 6 — волосы, 11..13 — «шкуры» из CreatureDisplayInfo.
        textureTypes.push(data.readUInt32LE(at));
        const name = readArray(data, at + 8);
        const value = name.size && name.offset + name.size <= data.length ? data.toString("latin1", name.offset, name.offset + name.size).replace(/\0+$/, "") : "";
        textures.push(value);
    }
    const combos = readArray(data, HEADER.textureCombos);

    const parts = [];
    const indices = [];
    if (skin && skin.length > 48 && skin.toString("latin1", 0, 4) === "SKIN") {
        const skinIndices = readArray(skin, 4);
        const skinTriangles = readArray(skin, 12);
        const submeshes = readArray(skin, 28);
        const batches = readArray(skin, 36);

        // Треугольники ссылаются на массив indices, а тот — уже на вершины модели.
        const lookup = (position) => skin.readUInt16LE(skinIndices.offset + position * 2);
        for (let index = 0; index < skinTriangles.size; index++) {
            indices.push(lookup(skin.readUInt16LE(skinTriangles.offset + index * 2)));
        }

        // Какая текстура у какой подсетки — из блоков отрисовки.
        const textureBySubmesh = new Map();
        for (let index = 0; index < batches.size; index++) {
            const at = batches.offset + index * BATCH_SIZE;
            if (at + BATCH_SIZE > skin.length) break;
            const submesh = skin.readUInt16LE(at + 6);
            const comboIndex = skin.readUInt16LE(at + 16);
            const textureIndex = combos.size && combos.offset + comboIndex * 2 + 2 <= data.length ? data.readUInt16LE(combos.offset + comboIndex * 2) : 0;
            if (!textureBySubmesh.has(submesh)) textureBySubmesh.set(submesh, textureIndex);
        }

        for (let index = 0; index < submeshes.size; index++) {
            const at = submeshes.offset + index * SUBMESH_SIZE;
            if (at + SUBMESH_SIZE > skin.length) break;
            const level = skin.readUInt16LE(at + 2);
            const indexStart = skin.readUInt16LE(at + 8) + level * 0x10000;
            const indexCount = skin.readUInt16LE(at + 10);
            if (!indexCount) continue;
            parts.push({
                start: indexStart,
                count: indexCount,
                texture: textureBySubmesh.get(index) ?? 0,
            });
        }
    }

    // Вида нет — рисуем всё подряд, чтобы хоть силуэт был виден.
    if (parts.length === 0) {
        for (let index = 0; index < vertices.size; index++) indices.push(index);
        parts.push({ start: 0, count: indices.length, texture: 0 });
    }

    return { model, positions, normals, uvs, indices, parts, textures, textureTypes, bounds };
}

/** Есть ли у клиента распакованный инструмент для чтения архивов. */
export function meshToolsReady() {
    return existsSync(join(STUDIO_ROOT, "tools", "mpqextractor.exe")) && Boolean(detectClientPath());
}

/** Служебное: сколько файлов лежит во временной папке (для диагностики). */
export function tempFiles() {
    try {
        return readdirSync(TEMP_ROOT).length;
    } catch {
        return 0;
    }
}
