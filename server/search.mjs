// Поиск по спискам справочников: ранжирование, постраничная выдача, total.
//
// Раньше каждый поиск просто шёл по списку сверху и обрывался на первых N
// совпадениях по возрастанию id. На 72 тысячах заклинаний это значит, что
// «Огненный шар» мог не попасть в выдачу вовсе, а пользователь видел обрывок
// списка без единого намёка, что за ним есть ещё. Здесь совпадения оцениваются
// (точное имя → начало → начало слова → просто подстрока), сортируются по
// оценке и режутся окном offset/limit, а вызывающий получает ещё и общее число
// найденного — чтобы показать «показано 40 из 1234» и кнопку «показать ещё».

/** Запрос → список токенов в нижнем регистре (пустой, если искать нечего). */
export function queryTokens(query) {
    return String(query ?? "")
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean);
}

/** Символы, после которых начинается «слово»: spell_fire_flamebolt → fire, flamebolt. */
const BOUNDARY = /[\s_\-\\/.,:;()[\]]/;

/**
 * Оценка совпадения токена в одном поле: чем меньше, тем лучше.
 * 0 — поле целиком равно токену, 1 — начинается с него, 2 — начало слова
 * внутри поля, 3 — просто подстрока. -1 — токена в поле нет.
 */
export function fieldScore(text, token) {
    if (!text || !token) return -1;
    const at = text.indexOf(token);
    if (at < 0) return -1;
    if (text.length === token.length) return 0;
    if (at === 0) return 1;
    return BOUNDARY.test(text[at - 1]) ? 2 : 3;
}

/** Насколько «дешевле» совпадение в первом поле по сравнению со следующим. */
const FIELD_PENALTY = 0.25;

/**
 * Ранжированный поиск по списку.
 *
 * @param {Array} items          что ищем (порядок списка — запасной критерий сортировки)
 * @param {string} query         строка запроса; пустая — просто окно из начала списка
 * @param {object} options
 * @param {Array<(item:any)=>string|number>} options.fields поля по важности: имя, английское имя, id…
 * @param {number} [options.limit]  сколько вернуть
 * @param {number} [options.offset] сколько пропустить (постраничная подгрузка)
 * @returns {{items: Array, total: number, offset: number, limit: number}}
 */
export function rankedSearch(items, query, { fields, limit = 50, offset = 0 } = {}) {
    const from = Math.max(0, Math.floor(offset) || 0);
    const size = Math.max(1, Math.floor(limit) || 1);
    const tokens = queryTokens(query);

    if (tokens.length === 0) {
        return { items: items.slice(from, from + size), total: items.length, offset: from, limit: size };
    }

    const found = [];
    for (const item of items) {
        let score = 0;
        let matched = true;
        for (const token of tokens) {
            let best = -1;
            for (let index = 0; index < fields.length; index++) {
                const text = String(fields[index](item) ?? "").toLowerCase();
                const value = fieldScore(text, token);
                if (value < 0) continue;
                const weighted = value + index * FIELD_PENALTY;
                if (best < 0 || weighted < best) best = weighted;
            }
            if (best < 0) {
                matched = false;
                break;
            }
            score += best;
        }
        if (matched) found.push({ item, score });
    }

    // Сортировка стабильная: при равной оценке остаётся исходный порядок списка
    // (обычно по id или по алфавиту) — выдача не «прыгает» между запросами.
    found.sort((left, right) => left.score - right.score);

    return {
        items: found.slice(from, from + size).map((entry) => entry.item),
        total: found.length,
        offset: from,
        limit: size,
    };
}
