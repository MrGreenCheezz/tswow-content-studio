// Высота земли в точке мира — тем же расчётом, что и у сервера.
//
// Карта зоны плоская: щелчок по ней даёт X и Y, а Z взять неоткуда — в
// WorldMapArea.dbc высоты нет вовсе. Раньше её приходилось уточнять в игре
// командой .gps, то есть запускать сервер ради одного числа.
//
// Рельеф лежит в датасете рядом с DBC: maps/<карта><X><Y>.map — это карта высот,
// которую tswow достаёт из клиента (mapextractor) и по которой сервер потом
// считает Map::GetHeight. Мир нарезан на квадраты 533.33 ярда (по 64 в каждую
// сторону от центра), внутри квадрата — две сетки высот: V9 129×129 по углам
// клеток и V8 128×128 по их серединам. Клетка режется на четыре треугольника,
// высота внутри берётся по тому из них, в который попала точка.
//
// Разбор — построчный перенос GridMap из ядра (Map.cpp: loadHeightData,
// getHeightFromFloat/Uint16/Uint8, getLiquidLevel, isHole). Своей формулы здесь
// быть не должно: любое расхождение с ядром означает, что студия показывает
// одну высоту, а существо появляется на другой.
//
// Чего этот расчёт не знает — построек. Рельеф есть рельеф: под Ебонхольдом он
// покажет землю в 154 ярда вместо цитадели в 426, а внутри склепа Дэднолла —
// холм над ним. Коллизия зданий лежит отдельно (vmaps), и это отдельная работа.

import { closeSync, existsSync, openSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import { currentDataset } from "./config.mjs";

/** Размер квадрата карты в ярдах и номер центрального — как SIZE_OF_GRIDS и CENTER_GRID_ID в ядре. */
const SIZE_OF_GRIDS = 533.3333;
const CENTER_GRID_ID = 32;

/** Сколько клеток в квадрате по стороне: сетки высот 129×129 (V9) и 128×128 (V8). */
const MAP_RESOLUTION = 128;

/** Флаги упаковки высот из map_heightHeader (Map.h). */
const MAP_HEIGHT_NO_HEIGHT = 0x0001;
const MAP_HEIGHT_AS_INT16 = 0x0002;
const MAP_HEIGHT_AS_INT8 = 0x0004;

/** Флаги map_liquidHeader: без типа и без карты уровней — тогда на весь квадрат одно значение. */
const MAP_LIQUID_NO_TYPE = 0x0001;
const MAP_LIQUID_NO_HEIGHT = 0x0002;

/** Названия жидкостей по битам type_flags (MAP_LIQUID_TYPE_* в Map.h). */
const LIQUID_NAMES = [
    [0x01, "вода"],
    [0x02, "океан"],
    [0x04, "лава"],
    [0x08, "слизь"],
];

/**
 * Сколько разобранных квадратов держим в памяти. Каждый — примерно 130 КБ
 * распакованных высот, а ходят по карте обычно вокруг одного места.
 */
const CACHE_LIMIT = 24;

/** Разобранные квадраты: ключ «карта:X:Y», значение — рельеф или null, если файла нет. */
const tiles = new Map();

/** Папка с картами высот текущего датасета — та же, что сервер получает как DataDir. */
function mapsDir() {
    const dataset = currentDataset();
    return dataset ? join(dataset.path, "maps") : null;
}

const pad = (value, width) => String(value).padStart(width, "0");

/**
 * Читает один квадрат карты высот. Файл открывается по кускам, а не целиком:
 * заголовок говорит, где лежат высоты, вода и дырки, и лишнее читать незачем.
 * @returns {object|null} разобранный квадрат или null, если файла нет
 */
function readTile(mapId, gx, gy) {
    const dir = mapsDir();
    if (!dir) return null;
    const file = join(dir, `${pad(mapId, 3)}${pad(gx, 2)}${pad(gy, 2)}.map`);
    if (!existsSync(file)) return null;

    const handle = openSync(file, "r");
    try {
        const read = (offset, length) => {
            const buffer = Buffer.alloc(length);
            readSync(handle, buffer, 0, length, offset);
            return buffer;
        };

        // map_fileheader: сигнатура, версия, сборка и по паре «смещение + размер»
        // на каждый слой. Сигнатуру не проверяем — файл собирал сам tswow, а
        // версии у него менялись чаще, чем раскладка полей.
        const header = read(0, 44);
        const size = statSync(file).size;
        const tile = { gridHeight: 0, flat: true, liquidLevel: null };

        const heightOffset = header.readUInt32LE(20);
        if (heightOffset && heightOffset + 16 <= size) loadHeight(read, heightOffset, tile);

        const liquidOffset = header.readUInt32LE(28);
        if (liquidOffset && liquidOffset + 16 <= size) loadLiquid(read, liquidOffset, tile);

        const holesOffset = header.readUInt32LE(36);
        const holesSize = header.readUInt32LE(40);
        if (holesOffset && holesSize >= 512) tile.holes = read(holesOffset, 512);

        return tile;
    } finally {
        closeSync(handle);
    }
}

/** Высоты квадрата: float как есть, uint16/uint8 — доли между минимумом и максимумом. */
function loadHeight(read, offset, tile) {
    const head = read(offset, 16);
    const flags = head.readUInt32LE(4);
    const gridHeight = head.readFloatLE(8);
    const gridMaxHeight = head.readFloatLE(12);
    tile.gridHeight = gridHeight;

    if (flags & MAP_HEIGHT_NO_HEIGHT) return; // Квадрат плоский: одна высота на всё.

    const V9_COUNT = 129 * 129;
    const V8_COUNT = 128 * 128;
    let at = offset + 16;

    if (flags & MAP_HEIGHT_AS_INT16) {
        const step = (gridMaxHeight - gridHeight) / 65535;
        const data = read(at, (V9_COUNT + V8_COUNT) * 2);
        tile.V9 = Float32Array.from({ length: V9_COUNT }, (_, i) => gridHeight + data.readUInt16LE(i * 2) * step);
        tile.V8 = Float32Array.from({ length: V8_COUNT }, (_, i) => gridHeight + data.readUInt16LE((V9_COUNT + i) * 2) * step);
    } else if (flags & MAP_HEIGHT_AS_INT8) {
        const step = (gridMaxHeight - gridHeight) / 255;
        const data = read(at, V9_COUNT + V8_COUNT);
        tile.V9 = Float32Array.from({ length: V9_COUNT }, (_, i) => gridHeight + data[i] * step);
        tile.V8 = Float32Array.from({ length: V8_COUNT }, (_, i) => gridHeight + data[V9_COUNT + i] * step);
    } else {
        const data = read(at, (V9_COUNT + V8_COUNT) * 4);
        tile.V9 = Float32Array.from({ length: V9_COUNT }, (_, i) => data.readFloatLE(i * 4));
        tile.V8 = Float32Array.from({ length: V8_COUNT }, (_, i) => data.readFloatLE((V9_COUNT + i) * 4));
    }
    tile.flat = false;
}

/** Вода, океан, лава и слизь: где они есть в квадрате и на какой высоте поверхность. */
function loadLiquid(read, offset, tile) {
    const head = read(offset, 16);
    const flags = head.readUInt8(4);
    tile.liquidGlobalFlags = head.readUInt8(5);
    tile.liquidOffX = head.readUInt8(8);
    tile.liquidOffY = head.readUInt8(9);
    tile.liquidWidth = head.readUInt8(10);
    tile.liquidHeight = head.readUInt8(11);
    tile.liquidLevel = head.readFloatLE(12);

    let at = offset + 16;
    if (!(flags & MAP_LIQUID_NO_TYPE)) {
        // Типы (uint16 на клетку 8×8) нам не нужны, а флаги за ними — нужны:
        // по ним видно, есть ли в клетке жидкость вообще.
        at += 16 * 16 * 2;
        tile.liquidFlags = read(at, 16 * 16);
        at += 16 * 16;
    }
    if (!(flags & MAP_LIQUID_NO_HEIGHT) && tile.liquidWidth && tile.liquidHeight) {
        const count = tile.liquidWidth * tile.liquidHeight;
        const data = read(at, count * 4);
        tile.liquidMap = Float32Array.from({ length: count }, (_, i) => data.readFloatLE(i * 4));
    }
}

/** Разобранный квадрат из кэша либо с диска. */
function tileAt(mapId, gx, gy) {
    const key = `${mapId}:${gx}:${gy}`;
    if (!tiles.has(key)) {
        if (tiles.size >= CACHE_LIMIT) tiles.delete(tiles.keys().next().value);
        tiles.set(key, readTile(mapId, gx, gy));
    }
    return tiles.get(key);
}

/** Дырка в рельефе — вход в пещеру или подземелье: высоты под ней нет. */
function isHole(tile, row, col) {
    if (!tile.holes) return false;
    const cellRow = Math.trunc(row / 8);
    const cellCol = Math.trunc(col / 8);
    const holeRow = Math.trunc((row % 8) / 2);
    const holeCol = Math.trunc((col - cellCol * 8) / 2);
    return (tile.holes.readUInt16LE((cellRow * 16 + cellCol) * 2) & (1 << (holeRow * 4 + holeCol))) !== 0;
}

/** Уровень жидкости в точке, если она там есть. */
function liquidAt(tile, wx, wy) {
    if (!tile || tile.liquidLevel === null) return null;

    const cx = MAP_RESOLUTION * (CENTER_GRID_ID - wx / SIZE_OF_GRIDS);
    const cy = MAP_RESOLUTION * (CENTER_GRID_ID - wy / SIZE_OF_GRIDS);
    const xInt = Math.trunc(cx) & (MAP_RESOLUTION - 1);
    const yInt = Math.trunc(cy) & (MAP_RESOLUTION - 1);

    const cell = (xInt >> 3) * 16 + (yInt >> 3);
    const type = tile.liquidFlags ? tile.liquidFlags[cell] : tile.liquidGlobalFlags;
    if (!type) return null;

    let level = tile.liquidLevel;
    if (tile.liquidMap) {
        // Карта уровней покрывает не весь квадрат, а только его мокрую часть —
        // отсюда сдвиги. Внимание: X берётся со сдвигом Y и наоборот, как в ядре.
        const lx = xInt - tile.liquidOffY;
        const ly = yInt - tile.liquidOffX;
        if (lx < 0 || lx >= tile.liquidHeight || ly < 0 || ly >= tile.liquidWidth) return null;
        level = tile.liquidMap[lx * tile.liquidWidth + ly];
    }
    if (!Number.isFinite(level)) return null;

    const name = LIQUID_NAMES.find(([bit]) => type & bit)?.[1] ?? "вода";
    return { level: round(level), type: name };
}

const round = (value) => Math.round(value * 1000) / 1000;

/**
 * Высота земли и жидкость в точке мира.
 *
 * @param {number} mapId номер карты (Map.dbc)
 * @param {number} wx мировая координата X
 * @param {number} wy мировая координата Y
 * @returns {{z: number|null, liquid: {level: number, type: string}|null, reason?: string}}
 *          liquid заполняется, только когда поверхность жидкости выше земли, то
 *          есть точка действительно под водой (лавой, слизью);
 *          z — высота земли; null, если её нет, и тогда reason говорит почему:
 *          "no-maps" — не выбран датасет, "no-tile" — этот кусок мира не собран
 *          в датасете, "hole" — в рельефе дырка (вход в подземелье)
 */
export function groundAt(mapId, wx, wy) {
    if (!Number.isFinite(wx) || !Number.isFinite(wy)) return { z: null, liquid: null, reason: "no-tile" };
    if (!mapsDir()) return { z: null, liquid: null, reason: "no-maps" };

    const gx = Math.trunc(CENTER_GRID_ID - wx / SIZE_OF_GRIDS);
    const gy = Math.trunc(CENTER_GRID_ID - wy / SIZE_OF_GRIDS);
    if (gx < 0 || gx > 63 || gy < 0 || gy > 63) return { z: null, liquid: null, reason: "no-tile" };

    const tile = tileAt(mapId, gx, gy);
    if (!tile) return { z: null, liquid: null, reason: "no-tile" };

    // Уровень жидкости приходит сырым: там, где воды нет, в карте уровней стоит
    // заглушка (-500 и ниже), поэтому сравниваем её с землёй и отдаём наружу
    // только настоящую воду над точкой.
    const liquid = liquidAt(tile, wx, wy);
    const withLiquid = (z) => ({ z, liquid: liquid && z !== null && liquid.level > z ? liquid : null });

    if (tile.flat) return withLiquid(round(tile.gridHeight));

    // Доля внутри квадрата → номер клетки и место внутри неё.
    let x = MAP_RESOLUTION * (CENTER_GRID_ID - wx / SIZE_OF_GRIDS);
    let y = MAP_RESOLUTION * (CENTER_GRID_ID - wy / SIZE_OF_GRIDS);
    let xInt = Math.trunc(x);
    let yInt = Math.trunc(y);
    x -= xInt;
    y -= yInt;
    xInt &= MAP_RESOLUTION - 1;
    yInt &= MAP_RESOLUTION - 1;

    if (isHole(tile, xInt, yInt)) return { ...withLiquid(null), reason: "hole" };

    // Клетка поделена на четыре треугольника с общей вершиной в середине (h5 из
    // сетки V8); углы h1..h4 берутся из V9. Выбираем треугольник по месту внутри
    // клетки и решаем для него h = a*x + b*y + c.
    const { V9, V8 } = tile;
    const h5 = 2 * V8[xInt * 128 + yInt];
    let a;
    let b;
    let c;
    if (x + y < 1) {
        if (x > y) {
            const h1 = V9[xInt * 129 + yInt];
            const h2 = V9[(xInt + 1) * 129 + yInt];
            a = h2 - h1;
            b = h5 - h1 - h2;
            c = h1;
        } else {
            const h1 = V9[xInt * 129 + yInt];
            const h3 = V9[xInt * 129 + yInt + 1];
            a = h5 - h1 - h3;
            b = h3 - h1;
            c = h1;
        }
    } else {
        if (x > y) {
            const h2 = V9[(xInt + 1) * 129 + yInt];
            const h4 = V9[(xInt + 1) * 129 + yInt + 1];
            a = h2 + h4 - h5;
            b = h4 - h2;
            c = h5 - h4;
        } else {
            const h3 = V9[xInt * 129 + yInt + 1];
            const h4 = V9[(xInt + 1) * 129 + yInt + 1];
            a = h4 - h3;
            b = h3 + h4 - h5;
            c = h5 - h4;
        }
    }
    return withLiquid(round(a * x + b * y + c));
}

/** Сброс разобранных квадратов: у нового датасета свой рельеф. */
export function resetTerrain() {
    tiles.clear();
}
