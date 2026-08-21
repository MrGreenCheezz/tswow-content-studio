// Справочник визуалов заклинаний: «пусть выглядит как вот это».
//
// Разведка этапа 7 (см. отчёт) подтвердила, что у tswow есть собственное поле:
// std/Spell/Spell.d.ts:40 — `get Visual(): RefDynamic<this, SpellVisual>`, а в
// собранном Spell.js:84 видно, куда оно смотрит: `this.row.SpellVisualID`,
// нулевой элемент. RefDynamic наследует CellWrapper<number, T>, у которого есть
// `set(value: number): T` — значит номер визуала ставится строкой
// `.Visual.set(67)`, и никакого «заклинания-основы» для внешнего вида не нужно.
//
// Откуда взять сам номер — вопрос отдельный. SpellVisual.dbc состоит из одних
// чисел (ссылки на SpellVisualKit, снаряд, вспышки), ни одной человеческой
// строки в нём нет: показать список «визуал 67, визуал 68…» — значит показать
// девять тысяч ничего не значащих чисел. Поэтому справочник строится наоборот:
// перебираем заклинания и запоминаем, у кого какой визуал. Человек ищет
// «Огненный шар» и получает номер 67 — «выглядит вот так».
//
// Одинаковых пар «имя + визуал» в игре тьма: у «Огненного шара» 145 записей на
// один и тот же визуал 67 (ранги, копии для существ, тестовые). В справочнике
// остаётся одна — самая младшая по номеру: она и есть образец. Разные визуалы у
// одноимённых заклинаний остаются разными строками — это разные внешности.

import { openDbc, spellIndex } from "./dbc.mjs";
import { rankedSearch } from "./search.mjs";

let cache = null;

/** Индекс: номер заклинания → визуал, плюс список образцов для поиска. */
function index() {
    if (cache) return cache;

    // Имена, ранги и иконки уже собраны в dbc.mjs — заново Spell.dbc не читаем,
    // из него берём только колонку визуала.
    const dbc = openDbc("Spell");
    const bySpell = new Map();
    for (let row = 0; row < dbc.rowCount; row++) {
        const id = dbc.number(row, "ID");
        if (!id) continue;
        // SpellVisualID — массив из двух, но второй элемент заполнен у 364 строк
        // из пятидесяти тысяч и клиентом 3.3.5 не используется: берём нулевой.
        bySpell.set(id, dbc.number(row, "SpellVisualID", 0));
    }

    const items = [];
    const seen = new Set();
    for (const spell of spellIndex()) {
        const visual = bySpell.get(spell.id) ?? 0;
        if (!visual) continue;
        const key = `${visual}|${spell.name.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        items.push({
            spell: spell.id,
            visual,
            name: spell.name,
            nameEn: spell.nameEn,
            rank: spell.rank,
            icon: spell.icon,
        });
    }

    cache = { bySpell, items };
    return cache;
}

/**
 * Номер визуала заклинания (Spell.dbc → SpellVisualID).
 * @param {number} spellId
 * @returns {number} 0, если заклинания нет или визуал не задан
 */
export function visualOfSpell(spellId) {
    const id = Number(spellId);
    if (!Number.isFinite(id) || id <= 0) return 0;
    return index().bySpell.get(id) ?? 0;
}

/**
 * Поиск образца: по названию заклинания (русскому и английскому), его номеру и
 * номеру самого визуала — последнее на случай, когда номер уже известен и его
 * просто хотят найти в списке.
 *
 * Выдача ранжированная и с окнами, как у остальных справочников студии.
 *
 * @param {string} query
 * @param {{limit?: number, offset?: number}} [options]
 * @returns {{items: Array<{spell: number, visual: number, name: string, nameEn: string, rank: string, icon: string}>,
 *           total: number, offset: number, limit: number}}
 */
export function searchSpellVisuals(query, { limit = 40, offset = 0 } = {}) {
    return rankedSearch(index().items, query, {
        fields: [
            (entry) => entry.name,
            (entry) => entry.nameEn,
            (entry) => String(entry.spell),
            (entry) => String(entry.visual),
            (entry) => entry.rank,
        ],
        limit,
        offset,
    });
}

/** Сброс кэша (смена датасета или инсталяции). */
export function resetSpellVisuals() {
    cache = null;
}
