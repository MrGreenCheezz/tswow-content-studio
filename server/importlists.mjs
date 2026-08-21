// Списки записей игры для кнопки «Из игры…» в тех разделах, где своего поиска нет.
//
// У заклинаний, предметов, существ, объектов и заданий выбор уже есть — он идёт
// через мировую базу или DBC заклинаний. А профессий, достижений, игровых
// событий и веток талантов в игре немного: сотни, а не десятки тысяч. Поэтому
// список отдаётся целиком, а фильтрует его сам браузер — так не приходится
// заводить ещё один поисковый механизм ради 33 строк TalentTab.

import { openDbc, spellIconIndex } from "./dbc.mjs";
import { query } from "./sql.mjs";

/** Профессии и линии навыков: категория 11 — основная, 9 — второстепенная. */
function professions() {
    const dbc = openDbc("SkillLine");
    const rows = [];
    for (let row = 0; row < dbc.rowCount; row++) {
        const category = dbc.number(row, "CategoryID");
        if (category !== 11 && category !== 9) continue;
        rows.push({
            id: dbc.number(row, "ID"),
            name: dbc.loc(row, "DisplayName", ["ruRU", "enGB"]) || `#${dbc.number(row, "ID")}`,
            hint: category === 11 ? "основная профессия" : "второстепенная",
        });
    }
    return rows.sort((left, right) => left.name.localeCompare(right.name, "ru"));
}

/** Достижения: имя, очки и категория — большего для выбора не нужно. */
function achievements() {
    const dbc = openDbc("Achievement");
    const rows = [];
    for (let row = 0; row < dbc.rowCount; row++) {
        const name = dbc.loc(row, "Title", ["ruRU", "enGB"]);
        if (!name) continue;
        const points = dbc.number(row, "Points");
        rows.push({
            id: dbc.number(row, "ID"),
            name,
            hint: points ? `${points} очк.` : "без очков",
        });
    }
    return rows.sort((left, right) => left.name.localeCompare(right.name, "ru"));
}

/** Игровые события — только из живой мировой базы: в офлайн-дампе таблицы нет. */
async function gameEvents() {
    const rows = await query("SELECT eventEntry, description, occurence FROM game_event ORDER BY eventEntry");
    return rows.map(([id, description, occurence]) => ({
        id: Number(id),
        name: description || `Событие #${id}`,
        // Период в минутах: год — это 525600 минут, сутки — 1440.
        hint: Number(occurence) >= 525600 ? "раз в год" : Number(occurence) >= 10080 ? "раз в неделю или реже" : "часто",
    }));
}

/** Ветки талантов: только классов игрока — ветки питомцев в студии не правятся. */
function talentTabs() {
    const dbc = openDbc("TalentTab");
    const classes = openDbc("ChrClasses");
    const classNames = new Map();
    for (let row = 0; row < classes.rowCount; row++) {
        classNames.set(classes.number(row, "ID"), classes.loc(row, "Name", ["ruRU", "enGB"]));
    }
    const rows = [];
    for (let row = 0; row < dbc.rowCount; row++) {
        const mask = dbc.number(row, "ClassMask");
        if (!mask) continue; // 0 — ветка питомца
        const owner = [...classNames.keys()].find((id) => mask & (1 << (id - 1)));
        rows.push({
            id: dbc.number(row, "ID"),
            name: dbc.loc(row, "Name", ["ruRU", "enGB"]) || `#${dbc.number(row, "ID")}`,
            hint: classNames.get(owner) || `маска классов ${mask}`,
            icon: spellIconIndex().get(dbc.number(row, "SpellIconID")) ?? "",
        });
    }
    return rows.sort((left, right) => (left.hint ?? "").localeCompare(right.hint ?? "", "ru") || left.name.localeCompare(right.name, "ru"));
}

/**
 * Что можно взять из игры в этом разделе.
 * @param {"profession"|"achievement"|"world"|"classkit"} kind
 * @returns {Promise<{items: Array<{id: number, name: string, hint?: string}>, note?: string}>}
 */
export async function importList(kind) {
    switch (kind) {
        case "profession":
            return { items: professions(), note: "Выберите профессию целиком; отдельный рецепт берётся кнопкой «Из игры…» при выбранном рецепте крафта." };
        case "achievement":
            return { items: achievements() };
        case "world":
            try {
                return { items: await gameEvents() };
            } catch (error) {
                throw new Error(`Игровые события читаются только из живой мировой базы: ${error.message}`);
            }
        case "classkit":
            return { items: talentTabs(), note: "Ветка переносится целиком: имя, иконка и все таланты с их требованиями." };
        default:
            throw new Error(`Для раздела «${kind}» списка записей игры нет.`);
    }
}
