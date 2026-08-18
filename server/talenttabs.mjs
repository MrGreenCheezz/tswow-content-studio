// Ветки талантов класса из DBC датасета: что уже занято в игре.
//
// Своя ветка талантов почти всегда встраивается в существующую: у класса их
// ровно три, четвёртую окно талантов клиента не показывает. Значит редактор
// должен видеть штатные таланты выбранной ветки — иначе свой талант ляжет в
// занятую клетку и в игре получится каша.

import { openDbc, spellIconIndex } from "./dbc.mjs";

/** Маска класса в DBC: 1 << (номер класса - 1). */
function classMask(cls) {
    const id = Number(cls) || 0;
    return id > 0 ? 1 << (id - 1) : 0;
}

/**
 * Ветки талантов класса вместе со штатными талантами.
 * @param {number} cls номер класса (1 — воин, 2 — паладин, …)
 * @returns {{tabs: Array<{id: number, name: string, orderIndex: number, talents: Array}>}}
 */
export function classTalentTabs(cls) {
    const mask = classMask(cls);
    if (!mask) return { tabs: [] };

    const tabDbc = openDbc("TalentTab");
    const tabs = [];
    for (let row = 0; row < tabDbc.rowCount; row++) {
        if ((tabDbc.number(row, "ClassMask") & mask) === 0) continue;
        tabs.push({
            id: tabDbc.number(row, "ID"),
            name: tabDbc.loc(row, "Name"),
            orderIndex: tabDbc.number(row, "OrderIndex"),
            talents: [],
        });
    }
    tabs.sort((left, right) => left.orderIndex - right.orderIndex || left.id - right.id);

    const byId = new Map(tabs.map((tab) => [tab.id, tab]));
    if (byId.size === 0) return { tabs };

    let icons = new Map();
    try {
        icons = spellIconIndex();
    } catch {
        /* без иконок список всё равно полезен */
    }
    const spellDbc = openDbc("Spell");
    // Имя и иконка таланта берутся у заклинания первого ранга — как в клиенте.
    const spellRow = new Map();
    for (let row = 0; row < spellDbc.rowCount; row++) spellRow.set(spellDbc.number(row, "ID"), row);

    const talentDbc = openDbc("Talent");
    for (let row = 0; row < talentDbc.rowCount; row++) {
        const tab = byId.get(talentDbc.number(row, "TabID"));
        if (!tab) continue;
        const spells = [];
        for (let rank = 0; rank < 9; rank++) {
            const spell = talentDbc.number(row, "SpellRank", rank);
            if (spell > 0) spells.push(spell);
        }
        const first = spells[0] ?? 0;
        const sourceRow = spellRow.get(first);
        const iconPath = sourceRow === undefined ? "" : icons.get(spellDbc.number(sourceRow, "SpellIconID")) ?? "";
        tab.talents.push({
            id: talentDbc.number(row, "ID"),
            row: talentDbc.number(row, "TierID"),
            column: talentDbc.number(row, "ColumnIndex"),
            ranks: spells.length,
            spell: first,
            name: sourceRow === undefined ? "" : spellDbc.loc(sourceRow, "Name"),
            icon: iconPath.slice(iconPath.lastIndexOf("\\") + 1),
        });
    }
    for (const tab of tabs) tab.talents.sort((left, right) => left.row - right.row || left.column - right.column);

    return { tabs };
}
