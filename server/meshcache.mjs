// Кэш разобранной геометрии моделей.
//
// Разбор модели — это распаковка из архивов клиента (запуск mpqextractor) плюс
// чтение файлов: около трети секунды на каждый показ. Геометрия при этом не
// меняется никогда — файлы клиента лежат в архивах и правке не подлежат, — так
// что разобранную модель достаточно один раз положить рядом с остальным кэшем.
//
// Числа округляются: пятого знака после запятой хватает и глазу, и вебглу,
// а файл от этого становится вдвое меньше.

import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { STUDIO_ROOT } from "./config.mjs";

const CACHE_ROOT = join(STUDIO_ROOT, "cache", "meshes");
/** Версия формата: меняется, когда разбор начинает отдавать другое. */
const FORMAT = 3;

function fileFor(key) {
    const flat = String(key)
        .replace(/\//g, "\\")
        .toLowerCase()
        .replace(/[^a-z0-9_\\.-]/g, "-")
        .split("\\")
        .join("__");
    return join(CACHE_ROOT, `${flat}.json`);
}

const round = (values, digits) => {
    const factor = 10 ** digits;
    return values.map((value) => Math.round(value * factor) / factor);
};

/** Разобранная модель из кэша — или null. */
export function cachedMesh(key) {
    const file = fileFor(key);
    if (!existsSync(file)) return null;
    try {
        const mesh = JSON.parse(readFileSync(file, "utf8"));
        return mesh?.format === FORMAT ? mesh.data : null;
    } catch {
        return null;
    }
}

/** Положить разобранную модель в кэш; возвращает её же, чтобы удобно было в return. */
export function storeMesh(key, mesh) {
    if (!mesh) return mesh;
    try {
        mkdirSync(CACHE_ROOT, { recursive: true });
        const compact = {
            ...mesh,
            positions: round(mesh.positions, 5),
            normals: round(mesh.normals, 4),
            uvs: round(mesh.uvs, 5),
        };
        writeFileSync(fileFor(key), JSON.stringify({ format: FORMAT, data: compact }), "utf8");
    } catch {
        // Кэш — дело добровольное: не записалось, значит просто разберём заново.
    }
    return mesh;
}

/** Сколько всего лежит в кэше моделей: для настроек студии. */
export function meshCacheInfo() {
    try {
        const files = readdirSync(CACHE_ROOT).filter((name) => name.endsWith(".json"));
        const bytes = files.reduce((sum, name) => sum + statSync(join(CACHE_ROOT, name)).size, 0);
        return { models: files.length, bytes };
    } catch {
        return { models: 0, bytes: 0 };
    }
}

/** Очистить кэш моделей (например, если сменили клиент). */
export function resetMeshCache() {
    rmSync(CACHE_ROOT, { recursive: true, force: true });
    return meshCacheInfo();
}
