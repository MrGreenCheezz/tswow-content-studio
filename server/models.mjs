// Предпросмотр моделей: что за модель стоит у существа, предмета или объекта.
//
// Трёхмерную модель в браузере не покажешь — в клиенте это .m2 со своим
// форматом. Зато можно показать то, из чего она состоит: имя файла модели и её
// текстуры, распакованные из клиента в PNG. Для существа этого достаточно, чтобы
// узнать модель в лицо: скин — это и есть его «шкура».
//
// Пути текстур берутся двумя способами: у существ они прямо в DBC
// (CreatureDisplayInfo.TextureVariation), у предметов и объектов — из самой
// модели: заголовок .m2 хранит список файлов текстур.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { installPaths, STUDIO_ROOT } from "./config.mjs";
import { detectClientPath } from "./icons.mjs";
import { hasContent, safePath } from "./textures.mjs";
import { modelMeshAny } from "./m2.mjs";
import { wmoMesh } from "./wmo.mjs";
import { characterTextures, raceByFolder } from "./charsections.mjs";

const CACHE_ROOT = join(STUDIO_ROOT, "cache", "models");
const TEMP_ROOT = join(STUDIO_ROOT, "cache", "models.tmp");

/** Путь клиента в вид, годный для имени файла: Creature\Wolf\Wolf.blp → creature__wolf__wolf */
function flatName(path) {
    return String(path)
        .replace(/\//g, "\\")
        .replace(/\.(blp|m2|mdx|png)$/i, "")
        .toLowerCase()
        .replace(/[^a-z0-9_\\-]/g, "-")
        .split("\\")
        .join("__");
}

function tools() {
    return {
        extractor: join(STUDIO_ROOT, "tools", "mpqextractor.exe"),
        converter: join(installPaths().root, "bin", "BLPConverter", "blpconverter.exe"),
    };
}

/**
 * Достаёт файлы из архивов клиента во временную папку.
 * @param {Array<{out: string, path: string}>} wanted плоское имя → путь в клиенте
 */
function extract(wanted) {
    const client = detectClientPath();
    const { extractor } = tools();
    if (!client || !existsSync(extractor) || wanted.length === 0) return false;
    rmSync(TEMP_ROOT, { recursive: true, force: true });
    mkdirSync(TEMP_ROOT, { recursive: true });
    const list = join(TEMP_ROOT, "list.txt");
    writeFileSync(list, wanted.map((entry) => `${entry.out}\t${entry.path}`).join("\n"), "utf8");
    const result = spawnSync(extractor, [client, TEMP_ROOT, list], { windowsHide: true, encoding: "utf8" });
    return result.status === 0 || readdirSync(TEMP_ROOT).length > 1;
}

/** Текстура клиента → PNG в кэше студии; возвращает путь к файлу или пустую строку. */
export function textureFile(clientPath) {
    const clean = String(clientPath ?? "").replace(/\//g, "\\");
    if (!clean || !safePath(clean)) return "";
    const target = join(CACHE_ROOT, `${flatName(clean)}.png`);
    if (hasContent(target)) return target;

    const out = `${flatName(clean)}.blp`;
    if (!extract([{ out, path: clean.replace(/\.(png)$/i, ".blp") }])) return "";
    const blp = join(TEMP_ROOT, out);
    if (!hasContent(blp)) return "";
    const { converter } = tools();
    if (!existsSync(converter)) return "";
    spawnSync(converter, [out], { cwd: TEMP_ROOT, windowsHide: true });
    const png = join(TEMP_ROOT, out.replace(/\.blp$/i, ".png"));
    if (!hasContent(png)) return "";
    mkdirSync(CACHE_ROOT, { recursive: true });
    renameSync(png, target);
    rmSync(TEMP_ROOT, { recursive: true, force: true });
    return target;
}

/**
 * Список текстур внутри модели .m2 (в DBC они записаны как .mdx — клиент читает .m2).
 * Заголовок 3.3.5: magic "MD20", дальше по смещениям число и позиция блока текстур,
 * каждая запись — тип, флаги, длина и смещение имени файла.
 */
function modelTextures(clientPath) {
    const model = String(clientPath ?? "").replace(/\//g, "\\").replace(/\.(mdx|m2)$/i, ".m2");
    if (!model || !safePath(model)) return [];
    const out = `${flatName(model)}.m2`;
    if (!extract([{ out, path: model }])) return [];
    const file = join(TEMP_ROOT, out);
    if (!hasContent(file)) return [];

    let data;
    try {
        data = readFileSync(file);
    } catch {
        return [];
    }
    rmSync(TEMP_ROOT, { recursive: true, force: true });
    if (data.length < 80 || data.toString("latin1", 0, 4) !== "MD20") return [];

    // Смещения полей заголовка M2 (WotLK): имя модели, потом блоки; текстуры — 20-е поле.
    const nTextures = data.readUInt32LE(80);
    const ofsTextures = data.readUInt32LE(84);
    const found = [];
    for (let index = 0; index < Math.min(nTextures, 64); index++) {
        const at = ofsTextures + index * 16;
        if (at + 16 > data.length) break;
        const length = data.readUInt32LE(at + 8);
        const offset = data.readUInt32LE(at + 12);
        if (!length || offset + length > data.length) continue;
        const name = data.toString("latin1", offset, offset + length).replace(/\0+$/, "");
        if (name) found.push(name);
    }
    return found;
}

/**
 * Где клиент держит модели вещей: в DBC записано голое имя файла, а лежит оно
 * в одной из папок Item\ObjectComponents. Какая это папка, запись не сообщает,
 * поэтому перебираем — распаковка всё равно идёт одним заходом.
 */
const ITEM_FOLDERS = ["Weapon", "Shield", "Head", "Shoulder", "Quiver", "Cape"];

function itemModelPaths(model) {
    const clean = String(model).replace(/\//g, "\\");
    if (clean.includes("\\")) return [`Item\\ObjectComponents\\${clean}`];
    const bare = clean.replace(/\.(mdx|m2)$/i, "");
    return ITEM_FOLDERS.flatMap((folder) => {
        const path = `Item\\ObjectComponents\\${folder}\\${bare}`;
        // Шлем вырезан под каждую расу отдельно: файла без хвоста вроде _HuM нет.
        return folder === "Head" ? [`${path}_HuM.m2`, `${path}_HuF.m2`] : [`${path}.m2`];
    });
}

/** DBC-читалка нужна только здесь: держим импорт ленивым, чтобы не тянуть датасет зря. */
async function dbc() {
    return import("./dbc.mjs");
}

/**
 * Модель и её текстуры по внешнему виду.
 * @param {"creature"|"item"|"gameobject"} kind
 * @param {number} displayId номер записи *DisplayInfo
 */
export async function modelInfo(kind, displayId) {
    const id = Number(displayId) || 0;
    if (!id) return { model: "", textures: [], note: "" };
    const { openDbc } = await dbc();

    const findRow = (reader, wanted) => {
        for (let row = 0; row < reader.rowCount; row++) if (reader.number(row, "ID") === wanted) return row;
        return -1;
    };

    if (kind === "creature") {
        const display = openDbc("CreatureDisplayInfo");
        const row = findRow(display, id);
        if (row < 0) return { model: "", textures: [], note: "Такого внешнего вида нет в списке моделей существ." };
        const modelData = openDbc("CreatureModelData");
        const modelRow = findRow(modelData, display.number(row, "ModelID"));
        const model = modelRow < 0 ? "" : modelData.string(modelRow, "ModelName");
        // Скины лежат рядом с моделью и записаны в DBC без папки и расширения.
        const folder = model ? dirname(model.replace(/\//g, "\\")) : "";
        const skins = [];
        for (let index = 0; index < 3; index++) {
            const skin = display.string(row, "TextureVariation", index);
            if (skin && folder) skins.push(`${folder}\\${skin}.blp`);
        }
        // Размер в игре — это два множителя: у модели свой, у внешнего вида свой.
        // У большинства моделей первый равен единице, но у некоторых нет.
        const scale = display.number(row, "CreatureModelScale") * (modelRow < 0 ? 1 : modelData.number(modelRow, "ModelScale") || 1);

        // Существа на моделях рас («человеческие» npc) своих шкур не имеют: их
        // тело клиент склеивает заранее и кладёт готовой картинкой, а какой
        // именно — записано в CreatureDisplayInfoExtra.
        const extraId = display.number(row, "ExtendedDisplayInfoID");
        let character = null;
        if (model && /\\character\\/i.test(`\\${model.replace(/\//g, "\\")}`)) {
            const look = { ...raceByFolder(model), skin: 0, hair: 0, hairColor: 0 };
            let bakeName = "";
            if (extraId) {
                const extra = openDbc("CreatureDisplayInfoExtra");
                const extraRow = findRow(extra, extraId);
                if (extraRow >= 0) {
                    look.race = extra.number(extraRow, "DisplayRaceID") || look.race;
                    look.sex = extra.number(extraRow, "DisplaySexID");
                    look.skin = extra.number(extraRow, "SkinID");
                    look.hair = extra.number(extraRow, "HairStyleID");
                    look.hairColor = extra.number(extraRow, "HairColorID");
                    bakeName = extra.string(extraRow, "BakeName");
                }
            }
            character = characterTextures(look, bakeName);
        }
        return { model, textures: skins, scale, character };
    }

    if (kind === "item") {
        const display = openDbc("ItemDisplayInfo");
        const row = findRow(display, id);
        if (row < 0) return { model: "", textures: [], note: "Такого внешнего вида нет в списке моделей вещей." };
        const model = display.string(row, "ModelName", 0);
        const icon = display.string(row, "InventoryIcon", 0);
        if (!model) {
            // У брони отдельной модели нет: она рисуется прямо на персонаже.
            return { model: "", icon, textures: [], note: "У этой вещи нет своей модели — броня надевается на персонажа кусками текстуры, так что в игре её видно только надетой." };
        }
        // Куда именно положен файл, запись не говорит — перебираем папки клиента.
        return { model, icon, textures: [], skin: display.string(row, "ModelTexture", 0), candidates: itemModelPaths(model) };
    }

    const display = openDbc("GameObjectDisplayInfo");
    const row = findRow(display, id);
    if (row < 0) return { model: "", textures: [], note: "Такого внешнего вида нет в списке моделей объектов." };
    const model = display.string(row, "ModelName");
    return { model, textures: model ? modelTextures(model) : [] };
}

/**
 * Внешний вид существующей записи мира. В рецептах объектов модель обычно
 * достаётся от «объекта-основы», а поле внешнего вида остаётся пустым — тогда
 * показываем модель основы, чтобы форма не выглядела пустой.
 * @param {"creature"|"gameobject"} kind
 * @param {number} entry номер в gameobject_template / creature_template
 */
export async function displayOfEntry(kind, entry) {
    const number = Number(entry) || 0;
    if (!number) return 0;
    const { worldRow } = await import("./sql.mjs");
    const table = kind === "creature" ? "creature" : kind === "item" ? "item" : "gameobject";
    const found = await worldRow(table, number);
    const row = found?.row;
    if (!row) return 0;
    // В живой базе и в дампе колонки называются одинаково, но регистр разнится.
    const column = (name) => Object.keys(row).find((key) => key.toLowerCase() === name);
    const key = kind === "creature" ? column("modelid1") : column("displayid");
    return key ? Number(row[key]) || 0 : 0;
}

/**
 * Геометрия модели для показа в браузере: вершины, подсетки и текстуры к ним.
 *
 * У существ текстуры лежат не в модели, а в DBC (шкуры «сменные»), поэтому
 * список из modelInfo подставляется в пустые места, которые оставила модель.
 */
export async function modelMeshInfo(kind, displayId) {
    const info = await modelInfo(kind, displayId);
    if (!info.model) return { ...info, mesh: null };
    // Крупные объекты — дома, ворота, стены, корабли — лежат в другом формате.
    const mesh = /\.wmo$/i.test(info.model) ? wmoMesh(info.model) : modelMeshAny(info.candidates ?? [info.model]);
    if (!mesh) return { ...info, mesh: null, note: info.note || "Модель не удалось разобрать — показаны только её текстуры." };

    // Своих текстур у модели может не быть (существа, вещи): подставляем из DBC.
    // Раздаём строго по типу слота, а не по порядку: у лютоволка, например,
    // слоты идут 12 и 11, и «по порядку» шкуры менялись местами.
    const fromDbc = info.textures ?? [];
    const skin = info.skin ? `${mesh.model.slice(0, mesh.model.lastIndexOf("\\"))}\\${info.skin}.blp` : "";
    const types = mesh.textureTypes ?? [];
    const bySlot = (path, index) => {
        if (path) return path; // тип 0 — имя прописано в самой модели
        switch (types[index]) {
            case 1:
                return info.character?.body || fromDbc[0] || skin || "";
            case 2:
                return ""; // надетая вещь: у показа существа её текстуры нет
            case 6:
                return info.character?.hair || "";
            case 11:
            case 12:
            case 13:
                return fromDbc[types[index] - 11] || "";
            default:
                return fromDbc[index] || skin || fromDbc[0] || "";
        }
    };
    const textures = mesh.textures.map(bySlot);
    if (textures.length === 0 && (fromDbc.length || skin)) textures.push(skin || fromDbc[0]);
    // Шлемы лежат отдельными файлами на каждую расу — показываем один и говорим какой.
    const helmet = /\\Head\\/i.test(mesh.model) ? "Шлем показан в варианте для человека — у других рас своя форма." : "";
    return {
        model: mesh.model || info.model,
        icon: info.icon,
        // Множитель размера: с ним видно, крупная это модель или мелкая.
        scale: info.scale ?? 1,
        // Про урезанную постройку скажет сама форма: у неё есть groups и groupCount.
        note: [info.note, helmet].filter(Boolean).join(" "),
        mesh: { ...mesh, textures },
    };
}
