// Разбор построек клиента (.wmo) в геометрию для предпросмотра.
//
// Модели в WoW бывают двух видов. Существа, сундуки и мелкие декорации — это
// .m2 (в базе они записаны как .mdx), их читает m2.mjs. А всё крупное — дома,
// ворота, стены, корабли, залы подземелий — это .wmo, совсем другой формат:
// набор чанков, где сама постройка разбита на группы-комнаты, и каждая группа
// лежит отдельным файлом рядом с корнем (Stormwind.wmo → Stormwind_000.wmo).
//
// Разбор идёт по описанию формата из WMVx (src/core/modeling/WMOM2Definitions.h):
// в корне MOHD (сколько групп), MOTX (имена текстур одним блоком) и MOMT
// (материалы, каждый ссылается на MOTX смещением), в группе — MOGP, внутри
// которого MOVT (вершины), MONR (нормали), MOTV (развёртка), MOVI (индексы),
// MOPY (материал каждого треугольника) и MOBA (блоки отрисовки).
//
// Группы берём не все: у Штормграда их сотни, а для предпросмотра хватает
// первых — иначе распаковка растянется на минуту ради картинки 190×190.

import { extractFiles } from "./m2.mjs";
import { safePath } from "./textures.mjs";
import { cachedMesh, storeMesh } from "./meshcache.mjs";

/** Сколько групп-комнат разбирать и сколько вершин считать пределом. */
const MAX_GROUPS = 24;
const MAX_VERTICES = 240000;
const MATERIAL_SIZE = 64;
const BATCH_SIZE = 24;
/** Заголовок группы перед вложенными чанками. */
const GROUP_HEADER = 68;
/** Материал 0xFF в MOPY — невидимая геометрия столкновений. */
const COLLISION_MATERIAL = 0xff;

/**
 * Перебор чанков: имя записано задом наперёд (MVER лежит как REVM).
 * @param {Buffer} data
 * @param {number} from откуда начинать
 * @param {number} to где остановиться
 */
function* chunks(data, from = 0, to = data.length) {
    let at = from;
    while (at + 8 <= to) {
        const name = data.toString("latin1", at, at + 4).split("").reverse().join("");
        const size = data.readUInt32LE(at + 4);
        const start = at + 8;
        if (size > to - start) return;
        yield { name, start, size };
        at = start + size;
    }
}

/** Первый чанк с таким именем — или null. */
function findChunk(data, name, from = 0, to = data.length) {
    for (const chunk of chunks(data, from, to)) if (chunk.name === name) return chunk;
    return null;
}

/** Строка из блока MOTX по смещению (строки идут подряд через ноль). */
function stringAt(data, blob, offset) {
    if (!blob || offset >= blob.size) return "";
    const start = blob.start + offset;
    let end = start;
    while (end < blob.start + blob.size && data[end] !== 0) end++;
    return data.toString("latin1", start, end);
}

/**
 * Текстуры материалов постройки: на каждый материал — путь к его картинке.
 * @returns {string[]} по индексу материала
 */
function materialTextures(root) {
    const motx = findChunk(root, "MOTX");
    const momt = findChunk(root, "MOMT");
    if (!momt) return [];
    const list = [];
    for (let index = 0; index * MATERIAL_SIZE < momt.size; index++) {
        const at = momt.start + index * MATERIAL_SIZE;
        // Первая текстура материала — та, что видно; вторая нужна для смешивания.
        list.push(stringAt(root, motx, root.readUInt32LE(at + 12)));
    }
    return list;
}

/** Имена файлов групп: Stormwind.wmo → Stormwind_000.wmo, _001.wmo… */
function groupPaths(model, count) {
    const base = model.slice(0, -4);
    const paths = [];
    for (let index = 0; index < Math.min(count, MAX_GROUPS); index++) {
        paths.push(`${base}_${String(index).padStart(3, "0")}.wmo`);
    }
    return paths;
}

/**
 * Геометрия постройки для предпросмотра — в том же виде, что и у m2.mjs.
 * @param {string} modelPath путь в клиенте (.wmo)
 * @returns {{model: string, positions: number[], normals: number[], uvs: number[], indices: number[], parts: Array, textures: string[], bounds: object, note?: string}|null}
 */
export function wmoMesh(modelPath) {
    const model = String(modelPath ?? "").replace(/\//g, "\\");
    if (!model || !/\.wmo$/i.test(model) || !safePath(model)) return null;
    // Постройка из двух десятков комнат распаковывается дольше всего — кэш здесь особенно кстати.
    const cached = cachedMesh(model);
    if (cached) return cached;

    const rootFile = extractFiles([model])?.get(model);
    if (!rootFile || rootFile.length < 64) return null;
    const mohd = findChunk(rootFile, "MOHD");
    if (!mohd) return null;
    const groupCount = rootFile.readUInt32LE(mohd.start + 4);
    if (!groupCount) return null;

    const wanted = groupPaths(model, groupCount);
    const files = extractFiles(wanted);
    if (!files || files.size === 0) return null;

    const materials = materialTextures(rootFile);
    // Текстуры отдаём одним списком без повторов: подсетки ссылаются на него номером.
    const textures = [];
    const textureIndex = new Map();
    const textureFor = (material) => {
        const path = materials[material] ?? "";
        if (!textureIndex.has(path)) {
            textureIndex.set(path, textures.length);
            textures.push(path);
        }
        return textureIndex.get(path);
    };

    const positions = [];
    const normals = [];
    const uvs = [];
    const indices = [];
    const parts = [];
    const bounds = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
    let usedGroups = 0;

    for (const path of wanted) {
        const group = files.get(path);
        if (!group) continue;
        const mogp = findChunk(group, "MOGP");
        if (!mogp) continue;
        // Внутри MOGP сначала заголовок группы, дальше обычные чанки.
        const from = mogp.start + GROUP_HEADER;
        const to = mogp.start + mogp.size;
        const movt = findChunk(group, "MOVT", from, to);
        const movi = findChunk(group, "MOVI", from, to);
        if (!movt || !movi) continue;
        const monr = findChunk(group, "MONR", from, to);
        const motv = findChunk(group, "MOTV", from, to);
        const mopy = findChunk(group, "MOPY", from, to);
        const moba = findChunk(group, "MOBA", from, to);

        const vertexCount = Math.floor(movt.size / 12);
        if (positions.length / 3 + vertexCount > MAX_VERTICES) break;
        const vertexBase = positions.length / 3;
        const indexBase = indices.length;

        for (let index = 0; index < vertexCount; index++) {
            const at = movt.start + index * 12;
            // Клиент держит Z вверх, а вебгл — Y: меняем оси сразу здесь.
            const x = group.readFloatLE(at);
            const y = group.readFloatLE(at + 4);
            const z = group.readFloatLE(at + 8);
            positions.push(x, z, -y);
            if (monr && monr.start + index * 12 + 12 <= group.length) {
                normals.push(group.readFloatLE(monr.start + index * 12), group.readFloatLE(monr.start + index * 12 + 8), -group.readFloatLE(monr.start + index * 12 + 4));
            } else {
                normals.push(0, 1, 0);
            }
            if (motv && motv.start + index * 8 + 8 <= group.length) {
                uvs.push(group.readFloatLE(motv.start + index * 8), group.readFloatLE(motv.start + index * 8 + 4));
            } else {
                uvs.push(0, 0);
            }
            bounds.min[0] = Math.min(bounds.min[0], x);
            bounds.min[1] = Math.min(bounds.min[1], z);
            bounds.min[2] = Math.min(bounds.min[2], -y);
            bounds.max[0] = Math.max(bounds.max[0], x);
            bounds.max[1] = Math.max(bounds.max[1], z);
            bounds.max[2] = Math.max(bounds.max[2], -y);
        }

        const triangleCount = Math.floor(movi.size / 6);
        for (let index = 0; index < triangleCount * 3; index++) {
            indices.push(group.readUInt16LE(movi.start + index * 2) + vertexBase);
        }

        if (moba) {
            for (let index = 0; index * BATCH_SIZE < moba.size; index++) {
                const at = moba.start + index * BATCH_SIZE;
                const start = group.readUInt32LE(at + 12);
                const count = group.readUInt16LE(at + 16);
                const material = group.readUInt8(at + 23);
                if (!count || material === COLLISION_MATERIAL) continue;
                parts.push({ start: indexBase + start, count, texture: textureFor(material) });
            }
        } else if (mopy) {
            // Блоков отрисовки нет — раскладываем треугольники по материалам из MOPY.
            let runStart = 0;
            let runMaterial = -1;
            const flush = (end) => {
                if (runMaterial >= 0 && runMaterial !== COLLISION_MATERIAL && end > runStart) {
                    parts.push({ start: indexBase + runStart * 3, count: (end - runStart) * 3, texture: textureFor(runMaterial) });
                }
            };
            for (let triangle = 0; triangle < triangleCount; triangle++) {
                const material = group.readUInt8(mopy.start + triangle * 2 + 1);
                if (material !== runMaterial) {
                    flush(triangle);
                    runStart = triangle;
                    runMaterial = material;
                }
            }
            flush(triangleCount);
        } else {
            parts.push({ start: indexBase, count: triangleCount * 3, texture: textureFor(0) });
        }
        usedGroups++;
    }

    if (positions.length === 0) return null;
    if (textures.length === 0) textures.push("");
    const note = usedGroups < groupCount ? `Постройка из ${groupCount} частей — показаны первые ${usedGroups}.` : "";
    return storeMesh(model, { model, positions, normals, uvs, indices, parts, textures, bounds, note, groups: usedGroups, groupCount });
}
