// Примерочная: модель персонажа выбранной расы и пола.
//
// Персонаж в клиенте — не одна готовая вещь, а сборка из трёх справочников.
// ChrRaces говорит, как называется папка модели (ClientFilestring: Human,
// BloodElf, Scourge), CharSections — какие картинки натянуть на тело и волосы,
// а сама модель .m2 хранит только номера слотов текстур, но не имена файлов.
// Поэтому «просто показать HumanMale.m2» даёт серую глину: имена файлов надо
// подставить самому, и именно этим занят этот файл.
//
// Второе, о чём молчит .m2: клиент рисует не все подсетки сразу. Модель расы
// несёт в себе все причёски, все бороды и всю геометрию под броню, а клиент
// выбирает по одной из каждой группы. Без такого выбора персонаж выходит
// клубком из семнадцати причёсок разом, так что группы разбираются здесь же.

import { characterTextures } from "./charsections.mjs";
import { openDbc } from "./dbc.mjs";
import { run as runJob } from "./jobs.mjs";
import { extractClientFiles, meshToolsReady, modelMeshAny } from "./m2.mjs";

/** Пути внутри архивов клиента всегда с обратной косой. */
const SEP = "\\";

/**
 * Тексты для человека. Часть уже переведена (см. shared/i18n/en.json) — их
 * важно писать слово в слово, иначе английский интерфейс останется без перевода.
 */
const NOTE = {
    noDataset: "Список рас недоступен — проверьте, что выбран датасет с DBC.",
    noClient: "Клиент игры не подключён — модель персонажа брать неоткуда.",
    unknownLook: "Такой расы или пола среди играбельных нет.",
    noMesh: "Модель персонажа не разобралась.",
    bald: "У этой причёски нет своей текстуры — в клиенте это лысый вариант.",
    noItem: "Такого внешнего вида нет в списке моделей вещей.",
    noArmor: "У этой вещи нет кусков текстуры брони: она либо надевается своей моделью, либо не носится вовсе.",
    armorPieces: "Броня надевается кусками текстуры на развёртку тела — здесь они показаны по отдельности.",
    armorMissing: "Куски текстуры брони записаны в справочнике, но в архивах клиента не нашлись.",
    armorNoClient: "Клиент игры не подключён — куски брони распаковать не из чего.",
};

/**
 * Младший бит ChrRaces.Flags — «не для игроков». Проверено на датасете: без
 * него остаются ровно десять рас WotLK, а весь зверинец (гоблины, наги,
 * врайкулы, лесные тролли) отсеивается. Ни FactionID, ни Required_Expansion
 * так не умеют: у человека фракция 1, как у мусорных рас.
 */
const NOT_PLAYABLE = 0x1;

/** Слои CharSections, из которых берутся варианты внешности. */
const SECTION_SKIN = 0;
const SECTION_HAIR = 3;

/**
 * Куски текстуры брони в ItemDisplayInfo.Texture[8]. Имена колонок в
 * определениях tswow нет — там один массив из восьми строк, — но порядок
 * читается по хвостам самих файлов (_AU, _AL, _HA, _TU, _TL, _LU, _LL, _FO)
 * и совпадает с папками клиента.
 */
const ARMOR_SLOTS = [
    { slot: "armUpper", folder: "ArmUpperTexture" },
    { slot: "armLower", folder: "ArmLowerTexture" },
    { slot: "hand", folder: "HandTexture" },
    { slot: "torsoUpper", folder: "TorsoUpperTexture" },
    { slot: "torsoLower", folder: "TorsoLowerTexture" },
    { slot: "legUpper", folder: "LegUpperTexture" },
    { slot: "legLower", folder: "LegLowerTexture" },
    { slot: "foot", folder: "FootTexture" },
];

let races = null;
let displays = null;
const hairGeosets = new Map();
const lookRanges = new Map();
const geosetsOfModel = new Map();

/** Имя файла без папок — этого хватает, чтобы узнать модель в полосе состояния. */
function shortName(path) {
    const text = String(path);
    return text.slice(text.lastIndexOf(SEP) + 1);
}

/** Путь к модели в едином виде: .mdx из DBC — это тот же .m2. */
function normalize(path) {
    return String(path ?? "").replace(/\//g, SEP).replace(/\.(mdx|m2)$/i, ".m2").toLowerCase();
}

/** Играбельные расы датасета; пустой список означает «справочников нет». */
function racesIndex() {
    if (races) return races;
    try {
        const dbc = openDbc("ChrRaces");
        const rows = [];
        for (let row = 0; row < dbc.rowCount; row++) {
            if (dbc.number(row, "Flags") & NOT_PLAYABLE) continue;
            const filestring = dbc.string(row, "ClientFilestring");
            if (!filestring) continue;
            rows.push({
                id: dbc.number(row, "ID"),
                name: dbc.loc(row, "Name"),
                // Английское имя держим отдельно: на русском клиенте иначе не
                // подписать расу в английском интерфейсе студии.
                nameEn: dbc.loc(row, "Name", ["enGB"], { strict: true }),
                filestring,
                // Внешние виды расы: из них берётся множитель размера (у таурена
                // он 1.35, у гнома 1.15) и запасной путь к модели.
                display: [dbc.number(row, "MaleDisplayId"), dbc.number(row, "FemaleDisplayId")],
            });
        }
        rows.sort((left, right) => left.id - right.id);
        races = { rows, byId: new Map(rows.map((race) => [race.id, race])), ok: true };
    } catch {
        races = { rows: [], byId: new Map(), ok: false };
    }
    return races;
}

/**
 * Размер и путь модели по внешнему виду расы. CreatureDisplayInfo огромен, так
 * что за один проход собираем только те двадцать записей, что нужны.
 */
function displayIndex() {
    if (displays) return displays;
    displays = new Map();
    const wanted = new Set(racesIndex().rows.flatMap((race) => race.display).filter(Boolean));
    if (wanted.size === 0) return displays;
    try {
        const display = openDbc("CreatureDisplayInfo");
        const models = new Map();
        for (let row = 0; row < display.rowCount; row++) {
            const id = display.number(row, "ID");
            if (!wanted.has(id)) continue;
            const entry = { scale: display.number(row, "CreatureModelScale") || 1, modelId: display.number(row, "ModelID"), model: "" };
            displays.set(id, entry);
            models.set(entry.modelId, entry);
        }
        const modelData = openDbc("CreatureModelData");
        for (let row = 0; row < modelData.rowCount; row++) {
            const entry = models.get(modelData.number(row, "ID"));
            if (entry) entry.model = modelData.string(row, "ModelName");
        }
    } catch {
        // Без справочника обойдёмся единичным масштабом и собранным путём.
    }
    return displays;
}

/**
 * Пути к модели персонажа: сначала тот, что записан в CreatureModelData,
 * потом собранный из ClientFilestring. Оба сверены на всех десяти расах и
 * совпали, но у своей расы из модуля запись в DBC может быть какой угодно —
 * пусть побеждает она, а собранный путь останется запасным.
 */
function modelCandidates(race, sex) {
    const folder = sex === 1 ? "Female" : "Male";
    const built = ["Character", race.filestring, folder, `${race.filestring}${folder}.m2`].join(SEP);
    const fromDbc = displayIndex().get(race.display[sex])?.model ?? "";
    const list = fromDbc ? [fromDbc] : [];
    if (!list.some((path) => normalize(path) === normalize(built))) list.push(built);
    return list;
}

/** Геосет причёски: CharHairGeosets отвечает, какой кусок модели — эта причёска. */
function hairGeosetOf(race, sex, variation) {
    const key = `${race}|${sex}`;
    if (!hairGeosets.has(key)) {
        const byVariation = new Map();
        try {
            const dbc = openDbc("CharHairGeosets");
            for (let row = 0; row < dbc.rowCount; row++) {
                if (dbc.number(row, "RaceID") !== race || dbc.number(row, "SexID") !== sex) continue;
                byVariation.set(dbc.number(row, "VariationID"), dbc.number(row, "GeosetID"));
            }
        } catch {
            // Нет справочника — покажем персонажа без причёски, это не смертельно.
        }
        hairGeosets.set(key, byVariation);
    }
    return hairGeosets.get(key).get(variation) ?? 0;
}

/** Сколько у расы и пола вариантов кожи и причёсок — чтобы форме было чем крутить. */
function lookRangeOf(race, sex) {
    const key = `${race}|${sex}`;
    if (lookRanges.has(key)) return lookRanges.get(key);
    const range = { skins: 0, hairs: 0, hairColors: 0 };
    try {
        const dbc = openDbc("CharSections");
        const skins = new Set();
        const hairs = new Set();
        const hairColors = new Set();
        for (let row = 0; row < dbc.rowCount; row++) {
            if (dbc.number(row, "RaceID") !== race || dbc.number(row, "SexID") !== sex) continue;
            const section = dbc.number(row, "BaseSection");
            // Цвет кожи в CharSections лежит в ColorIndex, а VariationIndex у
            // слоя кожи всегда ноль — отсюда и «skin» на самом деле номер цвета.
            if (section === SECTION_SKIN) skins.add(dbc.number(row, "ColorIndex"));
            if (section === SECTION_HAIR) {
                hairs.add(dbc.number(row, "VariationIndex"));
                hairColors.add(dbc.number(row, "ColorIndex"));
            }
        }
        range.skins = skins.size;
        range.hairs = hairs.size;
        range.hairColors = hairColors.size;
    } catch {
        // Справочника нет — переключать всё равно нечего.
    }
    lookRanges.set(key, range);
    return range;
}

/**
 * Номера геосетов подсеток модели — в том же порядке, в каком m2.mjs выдаёт
 * parts. Разбор .m2 их не отдаёт, а лезть в чужой файл ради одного поля нельзя,
 * поэтому .skin читается тут ещё раз: цена — одна распаковка на модель за
 * запуск, зато примерочная показывает одну причёску, а не все сразу.
 */
function geosetIdsOf(model) {
    const key = normalize(model);
    if (geosetsOfModel.has(key)) return geosetsOfModel.get(key);
    const promise = runJob(`char-geosets:${key}`, `Модель ${shortName(model)}`, async (report) => {
        // Вид модели лежит отдельным файлом: <модель без .m2>00.skin — как в m2.mjs.
        const skinPath = `${String(model).replace(/\//g, SEP).replace(/\.(mdx|m2)$/i, "")}00.skin`;
        const files = await extractClientFiles([skinPath], { signal: report.signal });
        const skin = files?.get(skinPath);
        if (!skin || skin.length < 48 || skin.toString("latin1", 0, 4) !== "SKIN") return null;
        const size = skin.readUInt32LE(28);
        const offset = skin.readUInt32LE(32);
        const ids = [];
        for (let index = 0; index < size; index++) {
            const at = offset + index * 48;
            if (at + 48 > skin.length) break;
            // Пустые подсетки m2.mjs пропускает — пропускаем и мы, иначе списки разъедутся.
            if (!skin.readUInt16LE(at + 10)) continue;
            ids.push(skin.readUInt16LE(at));
        }
        return ids;
    }).catch(() => null);
    geosetsOfModel.set(key, promise);
    // Неудачу не запоминаем: распаковщик изредка возвращается ни с чем (архивы
    // заняты соседним запросом), и запомненный промах оставил бы персонажа со
    // всеми причёсками разом до перезапуска студии.
    promise.then((ids) => {
        if (!ids && geosetsOfModel.get(key) === promise) geosetsOfModel.delete(key);
    });
    return promise;
}

/**
 * Какие подсетки видны у голого персонажа.
 *
 * Правило клиента: в каждой группе (сотня в номере геосета) показан ровно один
 * вариант, а «ничего не надето» — это вариант с номером 1. Плюс тело (геосет 0)
 * и выбранная причёска. Всё остальное — рукава, наплечники, штанины, плащи и
 * прочая геометрия под броню, которой на голом персонаже быть не должно.
 *
 * Нулевая группа (номера меньше сотни) — это сами причёски, и правило «вариант
 * номер один» к ней не применимо: иначе причёска №1 приезжала бы поверх любой
 * выбранной.
 */
function visibleParts(mesh, ids, hairGeoset) {
    if (!Array.isArray(ids) || ids.length !== mesh.parts.length) return { parts: mesh.parts, geosets: [] };
    const keep = (id) => id === 0 || (hairGeoset > 0 && id === hairGeoset) || (id >= 100 && id % 100 === 1);
    const parts = [];
    const geosets = [];
    for (let index = 0; index < mesh.parts.length; index++) {
        if (!keep(ids[index])) continue;
        parts.push(mesh.parts[index]);
        geosets.push(ids[index]);
    }
    // Правило не сошлось (своя раса из модуля, другая раскладка групп) — лучше
    // показать лишнее, чем пустоту.
    return parts.length > 0 ? { parts, geosets } : { parts: mesh.parts, geosets: ids };
}

/**
 * Текстура на слот модели по его типу.
 * 1 — тело, 6 — волосы, 8 — «доп. шкура». 2 — надетая вещь: на голом персонаже
 * пусто, ею занимается armorComponents().
 *
 * Слот 8 есть у тауренов, и туда шла та же строка, что и в слот волос. Это было
 * ошибкой: у таурена первый файл слоя волос одинаков для всех цветов гривы
 * (TaurenMaleFaceLower04_18), а цвет лежит во втором — ScalpLowerHair00_00,
 * _01, _02. Из-за этого смена цвета гривы в примерочной ничего не меняла.
 */
function textureForType(type, look) {
    switch (type) {
        case 1:
            return look.body;
        case 6:
            return look.hair;
        case 8:
            return look.scalpLower || look.scalpUpper || look.hair;
        default:
            return "";
    }
}

/** Играбельные расы датасета: чем подписать переключатель расы. */
export function characterRaces() {
    const index = racesIndex();
    const list = index.rows.map((race) => ({
        id: race.id,
        name: race.name,
        nameEn: race.nameEn,
        filestring: race.filestring,
        sexes: [0, 1],
    }));
    return index.ok && list.length > 0 ? { races: list } : { races: [], note: NOTE.noDataset };
}

/**
 * Модель персонажа с текстурами — в той же форме, что отдаёт modelMeshInfo(),
 * чтобы браузерный просмотрщик показал её без правок.
 *
 * @param {{race: number, sex: number, skin?: number, hair?: number, hairColor?: number}} look
 * @returns {Promise<{model: string, mesh: object|null, textures: string[], scale: number, note: string, look: object}>}
 */
export async function characterMesh({ race, sex, skin = 0, hair = 0, hairColor = 0 } = {}) {
    const empty = (note) => ({ model: "", mesh: null, textures: [], scale: 1, note });

    const index = racesIndex();
    if (!index.ok) return empty(NOTE.noDataset);

    const raceId = Number(race);
    const sexId = Number(sex);
    const entry = index.byId.get(raceId);
    if (!entry || (sexId !== 0 && sexId !== 1)) return empty(NOTE.unknownLook);

    const choice = {
        race: raceId,
        sex: sexId,
        skin: Number(skin) || 0,
        hair: Number(hair) || 0,
        hairColor: Number(hairColor) || 0,
    };
    const look = characterTextures(choice, "");
    // Что выбрано и из чего выбирать — форме нужны границы переключателей. Это
    // всё из датасета, а не из клиента, поэтому считается до проверки клиента:
    // без клиента модели не будет, а список цветов кожи по-прежнему есть.
    const chosen = { ...choice, ...lookRangeOf(raceId, sexId), body: look.body, hair: look.hair };
    const scale = displayIndex().get(entry.display[sexId])?.scale ?? 1;
    if (!meshToolsReady()) return { ...empty(NOTE.noClient), scale, look: chosen };

    const candidates = modelCandidates(entry, sexId);
    const mesh = await modelMeshAny(candidates);
    if (!mesh) return { ...empty(NOTE.noMesh), scale, look: chosen };

    const types = mesh.textureTypes ?? [];
    // Тип 0 — имя прописано в самой модели (свечение глаз), его не трогаем.
    const textures = mesh.textures.map((own, position) => own || textureForType(types[position], look));

    const { parts, geosets } = visibleParts(mesh, await geosetIdsOf(mesh.model), hairGeosetOf(raceId, sexId, choice.hair));
    const notes = [];
    if (!look.hair) notes.push(NOTE.bald);

    return {
        model: mesh.model,
        // Размер внешнего вида расы: без него таурен и гном оказываются одного роста.
        scale,
        note: notes.join(" "),
        textures,
        look: chosen,
        mesh: { ...mesh, parts, geosets, textures },
    };
}

/**
 * Куски текстуры брони этого внешнего вида вещи.
 *
 * Разведка к 8Б: броня в клиенте — не модель, а восемь картинок, которые
 * ложатся на развёртку тела. Здесь они только находятся и проверяются на
 * наличие в архивах; склейкой занимается браузер.
 *
 * @param {number} itemDisplayId номер записи ItemDisplayInfo
 * @param {{sex?: number}} options пол нужен только для выбора файла: часть
 *        кусков лежит общей «_U», часть — раздельными «_M» и «_F»
 * @returns {Promise<{available: boolean, components: Array<{slot: string, name: string, file: string}>, note: string}>}
 */
export async function armorComponents(itemDisplayId, { sex = 0 } = {}) {
    const id = Number(itemDisplayId) || 0;
    if (!id) return { available: false, components: [], note: NOTE.noItem };

    let names = [];
    try {
        const dbc = openDbc("ItemDisplayInfo");
        let found = -1;
        for (let row = 0; row < dbc.rowCount; row++) {
            if (dbc.number(row, "ID") !== id) continue;
            found = row;
            break;
        }
        if (found < 0) return { available: false, components: [], note: NOTE.noItem };
        names = ARMOR_SLOTS.map((_, position) => dbc.string(found, "Texture", position));
    } catch {
        return { available: false, components: [], note: NOTE.noDataset };
    }

    const wanted = ARMOR_SLOTS.map((entry, position) => ({ ...entry, name: names[position] })).filter((entry) => entry.name);
    if (wanted.length === 0) return { available: false, components: [], note: NOTE.noArmor };

    const bare = wanted.map((entry) => ({ slot: entry.slot, name: entry.name, file: "" }));
    if (!meshToolsReady()) return { available: false, components: bare, note: NOTE.armorNoClient };

    // Порядок хвостов: сперва общий для обоих полов, потом свой, потом чужой —
    // у брони встречаются все три случая, и «чужой» лучше пустого места.
    const own = sex === 1 ? "_F" : "_M";
    const other = sex === 1 ? "_M" : "_F";
    const pathsOf = (entry) => ["_U", own, other].map((suffix) => ["Item", "TextureComponents", entry.folder, `${entry.name}${suffix}.blp`].join(SEP));

    const files = await runJob(`armor:${id}|${sex === 1 ? 1 : 0}`, `Броня ${id}`, async (report) => {
        const paths = wanted.flatMap(pathsOf);
        return extractClientFiles(paths, { signal: report.signal });
    }).catch(() => null);

    const components = wanted.map((entry) => ({
        slot: entry.slot,
        name: entry.name,
        file: pathsOf(entry).find((path) => files?.get(path)?.length) ?? "",
    }));
    const available = components.some((component) => component.file);
    return { available, components, note: available ? NOTE.armorPieces : NOTE.armorMissing };
}

/** Сбросить справочники примерочной (смена датасета или клиента). */
export function resetCharacter() {
    races = null;
    displays = null;
    hairGeosets.clear();
    lookRanges.clear();
    geosetsOfModel.clear();
}
