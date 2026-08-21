// Карта зоны: точку появления удобнее ткнуть мышью, чем набирать три числа.
//
// Границы зоны лежат в WorldMapArea.dbc, картинка — в клиенте: карта каждой зоны
// нарезана на двенадцать плиток 256×256 (сетка 4 столбца × 3 строки), а видима из
// них только левая верхняя область 1002×668 — ровно столько отведено фрейму
// WorldMapDetailFrame в FrameXML клиента, остальное обрезается.
//
// Одних плиток мало: они рисуют пустой пергамент с горами и подписями соседей —
// это карта неисследованной зоны. Деревни, дороги и озёра лежат отдельными кусками
// (WorldMapOverlay.dbc), которые игра накладывает поверх по мере исследования. Для
// выбора точки нужна полная картина, поэтому кладём все куски сразу — как у игрока,
// открывшего карту целиком.
//
// Плитки склеиваются в один PNG (cache/worldmap/<имя>.png). Можно было бы отдавать
// их браузеру по одной, но тогда поправку на невидимые поля пришлось бы повторять
// в вёрстке: у страницы была бы сетка 1024×768, а координаты считались бы от
// 1002×668, и любая ошибка вылезла бы кривой меткой. После склейки у картинки и у
// формулы одна система координат, а браузеру достаётся один <img>.
//
// Строки индексируются ТОЛЬКО по WorldMapArea.ID: AreaID у четырёх строк нулевой
// (материки Kalimdor, Azeroth, Expansion01, Northrend) — по нему они схлопнулись
// бы в одну зону.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { deflateSync, inflateSync } from "node:zlib";
import { join } from "node:path";
import { installPaths, STUDIO_ROOT } from "./config.mjs";
import { areaIndex, openDbc } from "./dbc.mjs";
import { detectClientPath } from "./icons.mjs";
import { groundAt } from "./terrain.mjs";
import { extractorPath, hasContent, safePath } from "./textures.mjs";
import { runProcess } from "./proc.mjs";
import { run as runJob } from "./jobs.mjs";

/** Размер видимой части карты зоны в пикселях (WorldMapDetailFrame в FrameXML). */
export const MAP_WIDTH = 1002;
export const MAP_HEIGHT = 668;

/** Раскладка плиток в клиенте: 12 картинок 256×256, слева направо и сверху вниз. */
const TILE_SIZE = 256;
const TILE_COLUMNS = 4;
const TILE_COUNT = 12;

/** Склеенные карты (в .gitignore) и рабочая папка распаковки — по одной на зону. */
const CACHE_ROOT = join(STUDIO_ROOT, "cache", "worldmap");
const TEMP_ROOT = join(STUDIO_ROOT, "cache", "worldmap.tmp");

let zones = null;
let zonesById = null;

/** Читает WorldMapArea и подставляет человеческие названия зон и карт. */
function buildIndex() {
    const dbc = openDbc("WorldMapArea");
    const areas = new Map(areaIndex().map((area) => [area.id, area.name]));

    const maps = new Map();
    const mapDbc = openDbc("Map");
    for (let row = 0; row < mapDbc.rowCount; row++) {
        maps.set(mapDbc.number(row, "ID"), mapDbc.loc(row, "MapName"));
    }

    const list = [];
    for (let row = 0; row < dbc.rowCount; row++) {
        const bounds = {
            left: dbc.number(row, "LocLeft"),
            right: dbc.number(row, "LocRight"),
            top: dbc.number(row, "LocTop"),
            bottom: dbc.number(row, "LocBottom"),
        };
        // Три строки (Даларан, Нексус, крепость Утгард) заполнены нулями: карты у них
        // нет, а деление на нулевую ширину дало бы бесконечность вместо координат.
        if (bounds.left === bounds.right || bounds.top === bounds.bottom) continue;

        const id = dbc.number(row, "ID");
        const area = dbc.number(row, "AreaID");
        const map = dbc.number(row, "MapID");
        // AreaName в WorldMapArea — техническое имя папки с картинками (Elwynn),
        // человеческое приходится брать из AreaTable, а у материков — из Map.
        const file = dbc.string(row, "AreaName");
        list.push({
            id,
            map,
            mapName: maps.get(map) ?? "",
            area,
            name: (area ? areas.get(area) : maps.get(map)) || file || `#${id}`,
            file,
            width: MAP_WIDTH,
            height: MAP_HEIGHT,
            bounds,
        });
    }

    // Зоны одной карты держим рядом: в списке выбора так проще искать глазами.
    list.sort((left, right) => left.mapName.localeCompare(right.mapName, "ru") || left.name.localeCompare(right.name, "ru"));
    zones = list;
    zonesById = new Map(list.map((zone) => [zone.id, zone]));
}

function index() {
    if (!zones) buildIndex();
    return zones;
}

/**
 * Зоны, у которых есть карта: строки WorldMapArea с ненулевыми границами.
 * @returns {Array<{id: number, map: number, mapName: string, area: number, name: string, file: string, width: number, height: number}>}
 *          id — номер строки WorldMapArea (не AreaID!), width/height — размер картинки в пикселях
 */
export function zoneList() {
    return index().map(({ bounds, ...zone }) => zone);
}

/**
 * Одна зона вместе с границами в мировых координатах.
 * @param {number} id номер строки WorldMapArea
 * @returns {{id: number, map: number, mapName: string, area: number, name: string, file: string, width: number, height: number, bounds: {left: number, right: number, top: number, bottom: number}}|null}
 */
export function zoneById(id) {
    index();
    return zonesById.get(Number(id)) ?? null;
}

/**
 * Мировые координаты по доле картинки.
 * В WoW ось X смотрит на север, ось Y — на запад, поэтому доля по горизонтали
 * даёт Y, а по вертикали — X. Доли за пределами 0..1 подрезаются: щелчок всегда
 * внутри картинки, а лишние знаки после запятой уводили бы точку из зоны.
 * @param {number} id номер строки WorldMapArea
 * @param {number} fx доля слева направо, 0..1
 * @param {number} fy доля сверху вниз, 0..1
 * @returns {{map: number, x: number, y: number}|null}
 */
export function worldFromFraction(id, fx, fy) {
    const zone = zoneById(id);
    if (!zone) return null;
    const { left, right, top, bottom } = zone.bounds;
    const clampedX = clamp(fx);
    const clampedY = clamp(fy);
    return {
        map: zone.map,
        x: top + (bottom - top) * clampedY,
        y: left + (right - left) * clampedX,
    };
}

/**
 * Точка появления по щелчку: мировые координаты и высота земли под ними.
 *
 * Держится отдельно от worldFromFraction, потому что высота приходит из другого
 * места — из карт высот датасета (terrain.mjs), а не из границ зоны. Обратный
 * пересчёт (fractionFromWorld) высоты не касается вовсе: метку на картинке
 * ставят по X и Y.
 * @param {number} id номер строки WorldMapArea
 * @param {number} fx доля слева направо, 0..1
 * @param {number} fy доля сверху вниз, 0..1
 * @returns {{map: number, x: number, y: number, z: number|null,
 *            liquid: {level: number, type: string}|null, reason?: string}|null}
 */
export function pointFromFraction(id, fx, fy) {
    const point = worldFromFraction(id, fx, fy);
    return point ? { ...point, ...groundAt(point.map, point.x, point.y) } : null;
}

/**
 * Доля картинки по мировым координатам — обратно к worldFromFraction.
 * Не подрезается намеренно: значение вне 0..1 означает, что точка лежит за
 * пределами зоны, и вызывающему это надо видеть.
 * @returns {{fx: number, fy: number}|null}
 */
export function fractionFromWorld(id, x, y) {
    const zone = zoneById(id);
    if (!zone) return null;
    const { left, right, top, bottom } = zone.bounds;
    return {
        fx: (left - Number(y)) / (left - right),
        fy: (top - Number(x)) / (top - bottom),
    };
}

/**
 * Какой зоне принадлежит точка — чтобы открыть карту сразу на нужном месте.
 *
 * Прямоугольники зон перекрываются: материк накрывает их все, город лежит внутри
 * своей зоны (Штормград внутри Элвиннского леса), а соседи задевают друг друга
 * углами — точка Драконьего Погоста попадает и в рамку озера Ледяных Оков.
 * Поэтому отбор в три шага: материки (AreaID = 0) уступают обычным зонам;
 * из обычных отбрасываются задетые краем (запас до границы рамки вдвое меньше,
 * чем у лучшего кандидата); из оставшихся берётся самая мелкая рамка, то есть
 * самая подробная карта. Проверено на 1554 спавнах с заполненным zoneId:
 * такой отбор угадывает зону в 98% случаев против 93% у «самой глубокой» и
 * 87% у «самой мелкой» по отдельности.
 * @param {number} map номер карты
 * @param {number} x мировая координата X
 * @param {number} y мировая координата Y
 * @returns {{zone: object, fx: number, fy: number}|null}
 */
export function zoneAtWorld(map, x, y) {
    const found = [];
    for (const zone of index()) {
        if (zone.map !== Number(map)) continue;
        const { fx, fy } = fractionFromWorld(zone.id, x, y);
        if (fx < 0 || fx > 1 || fy < 0 || fy > 1) continue;
        const { left, right, top, bottom } = zone.bounds;
        found.push({ zone, fx, fy, margin: Math.min(fx, 1 - fx, fy, 1 - fy), size: Math.abs((left - right) * (top - bottom)) });
    }
    if (found.length === 0) return null;

    const real = found.filter((candidate) => candidate.zone.area !== 0);
    const pool = real.length > 0 ? real : found;
    const deepest = pool.reduce((best, candidate) => (candidate.margin > best.margin ? candidate : best));
    const solid = pool.filter((candidate) => candidate.margin >= deepest.margin / 2);
    const best = solid.reduce((left, right) => (right.size < left.size ? right : left));
    return { zone: { ...best.zone }, fx: best.fx, fy: best.fy };
}

function clamp(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return 0;
    return number < 0 ? 0 : number > 1 ? 1 : number;
}

/**
 * Готовая картинка карты зоны: путь к PNG в cache/worldmap/.
 * Первый вызов достаёт плитки из клиента и склеивает их (секунда-другая),
 * дальше отдаётся готовый файл. Имя файла — техническое имя зоны, а не её номер:
 * картинка зависит только от клиента, и две строки WorldMapArea с одной папкой
 * (обе арены Серебряного Турнира) честно делят один файл.
 * @param {number} id номер строки WorldMapArea
 * @returns {Promise<string>} путь к PNG на диске
 * @throws {Error} с понятным текстом, если зоны нет или картинку собрать не из чего
 */
export async function zoneTile(id) {
    const zone = zoneById(id);
    if (!zone) throw new Error(`Зоны с номером ${id} нет среди карт мира.`);
    if (!zone.file || !safePath(zone.file)) throw new Error(`У зоны «${zone.name}» негодное имя папки с картой: «${zone.file}».`);

    const target = join(CACHE_ROOT, `${zone.file.toLowerCase()}.png`);
    if (hasContent(target)) return target;
    // Ключ по папке, а не по номеру: две строки WorldMapArea (обе арены
    // Серебряного Турнира) делят одну картинку — и должны делить одну работу.
    await runJob(`worldmap:${zone.file.toLowerCase()}`, `Карта зоны «${zone.name}»`, (report) => buildZonePng(zone, target, report));
    return target;
}

/** Сброс кэшей: перечитать WorldMapArea (например, после смены датасета). Склеенные PNG не трогаем — они зависят от клиента, а не от датасета. */
export function resetWorldMap() {
    zones = null;
    zonesById = null;
}

// ── Сборка картинки ───────────────────────────────────────────────────────────

function converterPath() {
    return join(installPaths().root, "bin", "BLPConverter", "blpconverter.exe");
}

/**
 * Достаёт плитки основы и все куски-оверлеи зоны, конвертирует и склеивает в PNG.
 * Своя временная папка на каждую зону — общую (как в m2.mjs) чистят в начале и в
 * конце работы, и два одновременных запроса вынесли бы файлы друг у друга.
 */
async function buildZonePng(zone, target, report) {
    const client = detectClientPath();
    const extractor = extractorPath();
    const converter = converterPath();
    if (!client) throw new Error("Не указана папка клиента игры — брать картинки карт неоткуда.");
    if (!existsSync(extractor)) throw new Error("Не найден tools/mpqextractor.exe рядом со студией.");
    if (!existsSync(converter)) throw new Error("В инсталяции tswow нет bin/BLPConverter/blpconverter.exe.");

    const temp = join(TEMP_ROOT, zone.file.toLowerCase());
    rmSync(temp, { recursive: true, force: true });
    mkdirSync(temp, { recursive: true });
    try {
        const overlays = overlaysFor(zone.id);
        report?.("распаковка плиток");
        const prefix = await extractPictures(client, extractor, zone, overlays, temp, report);
        if (!prefix) throw new Error(`В клиенте нет картинки карты для зоны «${zone.name}» (папка Interface\\WorldMap\\${zone.file}).`);
        report?.("перевод в PNG");
        await convertPictures(converter, temp, report);
        report?.check();

        report?.("склейка");
        const canvas = Buffer.alloc(MAP_WIDTH * MAP_HEIGHT * 4);
        let drawn = 0;
        for (let index = 0; index < TILE_COUNT; index++) {
            const tile = readPng(join(temp, `${prefix}${index + 1}.png`));
            if (!tile) continue;
            // Основа кладётся как есть: плитки не перекрываются, смешивать нечего.
            drawTile(canvas, tile, (index % TILE_COLUMNS) * TILE_SIZE, Math.floor(index / TILE_COLUMNS) * TILE_SIZE, tile.width, tile.height);
            drawn++;
        }
        if (drawn === 0) throw new Error(`Плитки карты зоны «${zone.name}» не удалось прочитать: конвертер BLP не дал ни одного PNG.`);

        for (const overlay of overlays) {
            for (const piece of overlayTiles(overlay)) {
                const tile = readPng(join(temp, `${piece.name}.png`));
                if (tile) blendTile(canvas, tile, piece.x, piece.y, piece.width, piece.height);
            }
        }

        mkdirSync(CACHE_ROOT, { recursive: true });
        // Пишем через временное имя: оборванная запись не оставит куска картинки,
        // который потом сойдёт за готовый файл.
        const part = `${target}.part`;
        writeFileSync(part, writePng(MAP_WIDTH, MAP_HEIGHT, canvas));
        renameSync(part, target);
    } finally {
        rmSync(temp, { recursive: true, force: true });
    }
}

/**
 * Куски исследованной карты для зоны. Размер и место каждого заданы в пикселях
 * того же прямоугольника 1002×668, что и основа.
 * @returns {Array<{id: number, texture: string, width: number, height: number, offsetX: number, offsetY: number}>}
 */
function overlaysFor(zoneId) {
    let dbc;
    try {
        dbc = openDbc("WorldMapOverlay");
    } catch {
        // Датасет без этого DBC — обойдёмся голой основой, это лучше, чем совсем без карты.
        return [];
    }
    const list = [];
    for (let row = 0; row < dbc.rowCount; row++) {
        if (dbc.number(row, "MapAreaID") !== zoneId) continue;
        const texture = dbc.string(row, "TextureName");
        const width = dbc.number(row, "TextureWidth");
        const height = dbc.number(row, "TextureHeight");
        if (!texture || !safePath(texture) || width <= 0 || height <= 0) continue;
        list.push({ id: dbc.number(row, "ID"), texture, width, height, offsetX: dbc.number(row, "OffsetX"), offsetY: dbc.number(row, "OffsetY") });
    }
    return list;
}

/**
 * Плитки одного куска: слева направо, сверху вниз, номер дописывается к имени.
 * У крайних столбца и строки полезна лишь часть файла — клиент дополняет их до
 * степени двойки (кусок 240×220 лежит в файле 256×256), поэтому нужную ширину и
 * высоту считаем сами и лишнее не рисуем.
 */
function overlayTiles(overlay) {
    const columns = Math.ceil(overlay.width / TILE_SIZE);
    const rows = Math.ceil(overlay.height / TILE_SIZE);
    const tiles = [];
    for (let row = 0; row < rows; row++) {
        for (let column = 0; column < columns; column++) {
            const number = row * columns + column + 1;
            tiles.push({
                name: `o${overlay.id}_${number}`,
                path: `${overlay.texture}${number}`,
                x: overlay.offsetX + column * TILE_SIZE,
                y: overlay.offsetY + row * TILE_SIZE,
                width: column === columns - 1 ? overlay.width - column * TILE_SIZE : TILE_SIZE,
                height: row === rows - 1 ? overlay.height - row * TILE_SIZE : TILE_SIZE,
            });
        }
    }
    return tiles;
}

/**
 * Распаковка всех картинок зоны одним заходом. Имя плитки основы зависит от того,
 * есть ли у карты этажи: обычные зоны это <Имя><номер>.blp, подземелья —
 * <Имя>1_<номер>.blp (в клиенте так же: FrameXML дописывает номер этажа перед
 * номером плитки). Поле DefaultDungeonFloor различать их не помогает — оно нулевое
 * у 103 зон из 105, поэтому спрашиваем оба имени сразу и смотрим, что нашлось.
 * @returns {Promise<string>} префикс найденной основы («t» или «f»), пустая строка — основы нет
 */
async function extractPictures(client, extractor, zone, overlays, temp, report) {
    const folder = `Interface\\WorldMap\\${zone.file}`;
    const lines = [];
    for (let index = 1; index <= TILE_COUNT; index++) {
        lines.push(`t${index}.blp\t${folder}\\${zone.file}${index}.blp`);
        lines.push(`f${index}.blp\t${folder}\\${zone.file}1_${index}.blp`);
    }
    for (const overlay of overlays) {
        for (const piece of overlayTiles(overlay)) lines.push(`${piece.name}.blp\t${folder}\\${piece.path}.blp`);
    }
    const list = join(temp, "list.txt");
    writeFileSync(list, lines.join("\n"), "utf8");
    await runProcess(extractor, [client, temp, list], { signal: report?.signal });
    return hasContent(join(temp, "t1.blp")) ? "t" : hasContent(join(temp, "f1.blp")) ? "f" : "";
}

/** BLP → PNG. Конвертер многопоточный: одна битая плитка роняет всю пачку, поэтому добиваем поштучно. */
async function convertPictures(converter, temp, report) {
    const names = readdirSync(temp).filter((name) => /\.blp$/i.test(name) && hasContent(join(temp, name)));
    if (names.length === 0) return;
    const signal = report?.signal;
    const result = await runProcess(converter, names, { cwd: temp, signal });
    if (result.code === 0) return;
    let done = 0;
    for (const name of names) {
        report?.check();
        if (!hasContent(join(temp, name.replace(/\.blp$/i, ".png")))) {
            await runProcess(converter, [name], { cwd: temp, signal });
        }
        report?.("перевод в PNG", ++done, names.length);
    }
}

/** Кладёт плитку в холст поверх старого содержимого, обрезая всё за пределами 1002×668. */
function drawTile(canvas, tile, originX, originY, drawWidth, drawHeight) {
    const columns = Math.min(drawWidth, tile.width, MAP_WIDTH - originX);
    if (columns <= 0) return;
    for (let row = 0; row < Math.min(drawHeight, tile.height); row++) {
        const y = originY + row;
        if (y >= MAP_HEIGHT) return;
        if (y < 0) continue;
        tile.pixels.copy(canvas, (y * MAP_WIDTH + originX) * 4, row * tile.width * 4, (row * tile.width + columns) * 4);
    }
}

/** Накладывает плитку с прозрачностью (обычное «source over»): у кусков карты мягкие края. */
function blendTile(canvas, tile, originX, originY, drawWidth, drawHeight) {
    const columns = Math.min(drawWidth, tile.width);
    const rows = Math.min(drawHeight, tile.height);
    for (let row = 0; row < rows; row++) {
        const y = originY + row;
        if (y < 0 || y >= MAP_HEIGHT) continue;
        for (let column = 0; column < columns; column++) {
            const x = originX + column;
            if (x < 0 || x >= MAP_WIDTH) continue;
            const from = (row * tile.width + column) * 4;
            const alpha = tile.pixels[from + 3];
            if (alpha === 0) continue;
            const to = (y * MAP_WIDTH + x) * 4;
            if (alpha === 255) {
                tile.pixels.copy(canvas, to, from, from + 4);
                continue;
            }
            const source = alpha / 255;
            const under = (canvas[to + 3] / 255) * (1 - source);
            const result = source + under;
            for (let channel = 0; channel < 3; channel++) {
                canvas[to + channel] = Math.round((tile.pixels[from + channel] * source + canvas[to + channel] * under) / result);
            }
            canvas[to + 3] = Math.round(result * 255);
        }
    }
}

// ── PNG без библиотек ─────────────────────────────────────────────────────────
//
// Сжатие в PNG — это обычный zlib, который есть в самом Node, так что и разбор,
// и запись укладываются в полсотни строк и не тянут за собой зависимостей.

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const BYTES_PER_PIXEL = 4;

const CRC_TABLE = (() => {
    const table = new Int32Array(256);
    for (let index = 0; index < 256; index++) {
        let value = index;
        for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
        table[index] = value;
    }
    return table;
})();

function crc32(buffer) {
    let value = -1;
    for (let at = 0; at < buffer.length; at++) value = CRC_TABLE[(value ^ buffer[at]) & 0xff] ^ (value >>> 8);
    return (value ^ -1) >>> 0;
}

/**
 * Чтение PNG-плитки. blpconverter отдаёт 8 бит на канал, RGBA, без чересстрочности —
 * только такой случай и разбираем: всё остальное честнее считать не нашей картинкой.
 * @returns {{width: number, height: number, pixels: Buffer}|null}
 */
function readPng(file) {
    let data;
    try {
        data = readFileSync(file);
    } catch {
        return null;
    }
    if (data.length < 8 || !data.subarray(0, 8).equals(PNG_SIGNATURE)) return null;

    let width = 0;
    let height = 0;
    let depth = 0;
    let color = 0;
    let interlace = 0;
    const parts = [];
    let at = 8;
    while (at + 8 <= data.length) {
        const size = data.readUInt32BE(at);
        const type = data.toString("latin1", at + 4, at + 8);
        const body = data.subarray(at + 8, at + 8 + size);
        if (type === "IHDR" && body.length >= 13) {
            width = body.readUInt32BE(0);
            height = body.readUInt32BE(4);
            depth = body[8];
            color = body[9];
            interlace = body[12];
        } else if (type === "IDAT") {
            parts.push(body);
        } else if (type === "IEND") {
            break;
        }
        at += 12 + size;
    }
    if (depth !== 8 || color !== 6 || interlace !== 0 || !width || !height || parts.length === 0) return null;

    let raw;
    try {
        raw = inflateSync(Buffer.concat(parts));
    } catch {
        return null;
    }
    const stride = width * BYTES_PER_PIXEL;
    if (raw.length < (stride + 1) * height) return null;
    return { width, height, pixels: unfilter(raw, width, height) };
}

/** Снимает построчные фильтры PNG (каждая строка предсказана по соседям слева и сверху). */
function unfilter(raw, width, height) {
    const stride = width * BYTES_PER_PIXEL;
    const pixels = Buffer.alloc(stride * height);
    let at = 0;
    for (let row = 0; row < height; row++) {
        const filter = raw[at++];
        const start = row * stride;
        const above = start - stride;
        for (let byte = 0; byte < stride; byte++) {
            const left = byte >= BYTES_PER_PIXEL ? pixels[start + byte - BYTES_PER_PIXEL] : 0;
            const up = row > 0 ? pixels[above + byte] : 0;
            const corner = row > 0 && byte >= BYTES_PER_PIXEL ? pixels[above + byte - BYTES_PER_PIXEL] : 0;
            const value = raw[at++];
            pixels[start + byte] =
                filter === 1 ? value + left
                : filter === 2 ? value + up
                : filter === 3 ? value + ((left + up) >> 1)
                : filter === 4 ? value + paeth(left, up, corner)
                : value;
        }
    }
    return pixels;
}

/** Предсказатель Пэта из спецификации PNG: берётся сосед, ближайший к сумме «слева + сверху − по диагонали». */
function paeth(left, up, corner) {
    const guess = left + up - corner;
    const toLeft = Math.abs(guess - left);
    const toUp = Math.abs(guess - up);
    const toCorner = Math.abs(guess - corner);
    return toLeft <= toUp && toLeft <= toCorner ? left : toUp <= toCorner ? up : corner;
}

/** Запись RGBA-картинки в PNG. Фильтр не подбираем: карта пишется один раз и лежит в кэше. */
function writePng(width, height, pixels) {
    const stride = width * BYTES_PER_PIXEL;
    const raw = Buffer.alloc((stride + 1) * height);
    for (let row = 0; row < height; row++) {
        raw[row * (stride + 1)] = 0;
        pixels.copy(raw, row * (stride + 1) + 1, row * stride, (row + 1) * stride);
    }
    const header = Buffer.alloc(13);
    header.writeUInt32BE(width, 0);
    header.writeUInt32BE(height, 4);
    header[8] = 8; // бит на канал
    header[9] = 6; // RGBA
    return Buffer.concat([PNG_SIGNATURE, chunk("IHDR", header), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

/** Блок PNG: длина, тип, тело и контрольная сумма типа с телом. */
function chunk(type, body) {
    const block = Buffer.alloc(body.length + 12);
    block.writeUInt32BE(body.length, 0);
    block.write(type, 4, "latin1");
    body.copy(block, 8);
    block.writeUInt32BE(crc32(block.subarray(4, 8 + body.length)), 8 + body.length);
    return block;
}
