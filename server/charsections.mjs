// Текстуры персонажей: кожа, лицо, волосы.
//
// Модели рас (Character\Human\Male\HumanMale.m2 и её родня) не хранят имён
// текстур — они хранят номер слота, а файл клиент подставляет сам. Поэтому
// «человеческие» npc в предпросмотре выходили серой глиной.
//
// Что подставлять, написано в CharSections.dbc: строка описывает один слой
// персонажа (кожа, лицо, борода, волосы, бельё) для пары «раса + пол» с
// номером варианта и цвета. Ключ (раса, пол, слой, вариант, цвет) уникален —
// проверено на всех 8958 строках, — так что индекс строится в одну карту.

import { openDbc } from "./dbc.mjs";

/** Слои персонажа: чем именно является строка CharSections. */
const SECTION = {
    skin: 0,
    face: 1,
    facialHair: 2,
    hair: 3,
    underwear: 4,
};

let index = null;
let races = null;

function build() {
    if (index) return index;
    const dbc = openDbc("CharSections");
    index = new Map();
    for (let row = 0; row < dbc.rowCount; row++) {
        const key = [
            dbc.number(row, "RaceID"),
            dbc.number(row, "SexID"),
            dbc.number(row, "BaseSection"),
            dbc.number(row, "VariationIndex"),
            dbc.number(row, "ColorIndex"),
        ].join("|");
        index.set(key, [dbc.string(row, "TextureName", 0), dbc.string(row, "TextureName", 1), dbc.string(row, "TextureName", 2)]);
    }
    return index;
}

/** Раса по папке модели: Character\BloodElf\Male\… → 10. */
export function raceByFolder(model) {
    if (!races) {
        const dbc = openDbc("ChrRaces");
        races = new Map();
        for (let row = 0; row < dbc.rowCount; row++) {
            // Именно Filestring: это кусок пути модели (Human, BloodElf, Scourge).
            const name = dbc.string(row, "ClientFilestring");
            if (name) races.set(name.toLowerCase(), dbc.number(row, "ID"));
        }
    }
    const parts = String(model).replace(/\//g, "\\").split("\\");
    const at = parts.findIndex((part) => part.toLowerCase() === "character");
    if (at < 0 || !parts[at + 1]) return { race: 0, sex: 0 };
    return {
        race: races.get(parts[at + 1].toLowerCase()) ?? 0,
        sex: String(parts[at + 2] ?? "").toLowerCase() === "female" ? 1 : 0,
    };
}

/** Слой персонажа по ключу или пустой список. */
function layer(race, sex, section, variation, color) {
    return build().get([race, sex, section, variation, color].join("|")) ?? ["", "", ""];
}

/**
 * Текстуры персонажа: тело и волосы.
 *
 * Тело у большинства существ уже склеено клиентом заранее (BakeName в
 * CreatureDisplayInfoExtra) — вместе с надетой бронёй. Если склейки нет,
 * берём хотя бы базовую кожу: это честнее серого силуэта.
 *
 * @param {{race: number, sex: number, skin: number, hair: number, hairColor: number}} look
 * @param {string} bakeName готовая склейка из CreatureDisplayInfoExtra
 */
export function characterTextures(look, bakeName = "") {
    const race = Number(look.race) || 0;
    const sex = Number(look.sex) || 0;
    const body = bakeName
        ? `Textures\\BakedNpcTextures\\${bakeName}`
        : layer(race, sex, SECTION.skin, 0, Number(look.skin) || 0)[0];
    // Волосы — отдельная текстура модели, а не часть развёртки тела.
    const hairLayers = layer(race, sex, SECTION.hair, Number(look.hair) || 0, Number(look.hairColor) || 0);
    // Строка слоя волос несёт три файла, и «волосы» — не всегда первый.
    // У человека первый файл меняется вместе с цветом (Hair03_00 → Hair03_01),
    // а у таурена он один и тот же на все цвета (TaurenMaleFaceLower04_18) —
    // цвет гривы лежит во втором и третьем (ScalpLowerHair00_00 → _01).
    // Поэтому отдаём все три: кто рисует модель, тот и выбирает нужный слот.
    return { body, hair: hairLayers[0], scalpLower: hairLayers[1], scalpUpper: hairLayers[2] };
}

/** Сбросить справочники (смена датасета). */
export function resetCharSections() {
    index = null;
    races = null;
}
