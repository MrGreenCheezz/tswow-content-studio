// Симулятор добычи: «что на самом деле выпадет, если убить существо тысячу раз».
//
// Файл живёт в shared/, потому что это чистая логика без DOM и без ввода-вывода:
// одну и ту же функцию зовут форма (web/forms.mjs) и тесты. Проценты в таблице
// добычи обманчивы — группы, разброс количества и независимые броски смешиваются
// так, что на глаз итог не считается; прогон показывает его как есть.

/**
 * Детерминированный ГПСЧ (xorshift32).
 *
 * Math.random() здесь не годится: прогон обязан повторяться до последнего числа,
 * иначе тесты нечем закрепить, а человек не сможет сравнить две правки таблицы
 * между собой — разница выпадений утонет в разнице случайных чисел.
 */
function rng(seed) {
    // Ноль — неподвижная точка xorshift: сдвиги оставят его нулём навсегда.
    let state = (Number(seed) >>> 0) || 0x9e3779b9;
    return () => {
        state ^= state << 13;
        state ^= state >>> 17;
        state ^= state << 5;
        state >>>= 0;
        return state / 4294967296;
    };
}

function round(value, digits) {
    const factor = 10 ** digits;
    return Math.round(value * factor) / factor;
}

/** Пустое поле — это не ноль: у количества и шанса свои значения по умолчанию. */
function numberOr(value, fallback) {
    if (value === undefined || value === null || value === "") return fallback;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * Ключ предмета. В одном столбце живут номер из игры (число) и ссылка на запись
 * этого же модуля ({local, id}) — номер у неё появится только после сборки, так
 * что складывать их можно только по строковому ключу.
 * @returns {string} пустая строка, если предмет не выбран
 */
export function lootItemKey(item) {
    if (item && typeof item === "object" && item.local) return `local:${item.local}:${item.id}`;
    const number = Math.trunc(numberOr(item, 0));
    return number > 0 ? `#${number}` : "";
}

/** Строка таблицы в пригодном для счёта виде; порядок строк сохраняется — он же порядок в форме. */
function normalize(rows) {
    return (Array.isArray(rows) ? rows : []).map((row, index) => {
        const min = Math.max(0, Math.round(numberOr(row?.min, 1)));
        const max = Math.max(0, Math.round(numberOr(row?.max, min)));
        return {
            index,
            item: row?.item,
            key: lootItemKey(row?.item),
            // Сто, а не ноль. Столько же подставляют форма («+ Строка добычи»)
            // и генератор кода, а прогон, который расходится с напечатанным
            // кодом, хуже, чем отсутствие прогона: строка без шанса
            // симулировалась как «не выпадет никогда» и печаталась как «всегда».
            chance: numberOr(row?.chance, 100),
            min,
            max,
            group: Math.max(0, Math.trunc(numberOr(row?.group, 0))),
        };
    });
}

/**
 * Количество за одно выпадение — равномерно между «от» и «до» включительно.
 * Бросок тратится только когда разброс есть: так прогон с фиксированным
 * количеством не жжёт ГПСЧ впустую и его легче читать в тесте.
 */
function award(gained, row, next) {
    const count = row.max > row.min ? row.min + Math.floor(next() * (row.max - row.min + 1)) : row.min;
    if (count <= 0) return; // «от 0» — строка сработала, но давать нечего
    gained.set(row.key, (gained.get(row.key) ?? 0) + count);
}

/**
 * Проверки, для которых прогон не нужен: их результат висит под таблицей всегда.
 * @returns {Array<{kind: string, text: string, index?: number, group?: number, sum?: number}>}
 *   kind: "empty" | "chance" | "range" | "groupOver" — по нему удобно отличать
 *   случаи в тестах, text — готовая строка для человека.
 */
export function checkLoot(rows) {
    const list = normalize(rows);
    const found = [];

    for (const row of list) {
        const at = row.index + 1;
        if (!row.key) {
            found.push({ kind: "empty", index: row.index, text: `строка ${at}: предмет не выбран — она ничего не даст` });
            continue; // остальные придирки к пустой строке бессмысленны
        }
        if (row.chance < 0 || row.chance > 100) {
            found.push({ kind: "chance", index: row.index, text: `строка ${at}: шанс ${round(row.chance, 2)}% вне диапазона 0…100` });
        }
        if (row.min > row.max) {
            found.push({ kind: "range", index: row.index, text: `строка ${at}: «от» больше «до» — количество будет браться по «от»` });
        }
    }

    // Внутри группы выпадает не больше одной строки, и шансы делят один отрезок
    // от 0 до 100: всё, что вылезло за него, в игре недостижимо.
    const sums = new Map();
    for (const row of list) {
        if (row.group <= 0 || !row.key) continue;
        sums.set(row.group, (sums.get(row.group) ?? 0) + Math.max(0, row.chance));
    }
    for (const [group, sum] of [...sums].sort((left, right) => left[0] - right[0])) {
        if (sum <= 100.0001) continue;
        found.push({ kind: "groupOver", group, sum: round(sum, 2), text: `в группе ${group} сумма шансов ${round(sum, 2)}% — часть строк недостижима` });
    }

    return found;
}

/**
 * Прогон таблицы добычи по правилам TrinityCore 3.3.5.
 *
 *  - group === 0 (или не задана) — независимый бросок: шанс проверяется сам по себе,
 *    такая строка может выпасть вместе с любыми другими;
 *  - group > 0 — из всей группы выпадает не больше одной строки. Один бросок на
 *    группу ложится на отрезок 0…100, шансы строк выстраиваются на нём подряд:
 *    строка выигрывает, если бросок попал в её кусок. Значит, при сумме меньше 100
 *    из группы честно может не выпасть ничего, а при сумме больше 100 хвост группы
 *    недостижим — ровно об этом предупреждает checkLoot().
 *
 * Строки с одним и тем же предметом складываются в одну итоговую: человеку важен
 * предмет, а не то, из скольких мест он пришёл.
 *
 * @param {Array<{item, chance, min, max, group}>} rows строки таблицы добычи
 * @param {{runs?: number, seed?: number}} options
 * @returns {{runs: number, seed: number, rows: Array<{item, key, drops, rate, avgCount, killsPer, count}>,
 *            warnings: Array<object>, emptyRuns: number, rarest: object|null}}
 */
export function simulateLoot(rows, { runs = 1000, seed = 1 } = {}) {
    const asked = Math.trunc(Number(runs));
    const total = Number.isFinite(asked) && asked > 0 ? asked : 1000;
    const warnings = checkLoot(rows);

    // Строку без предмета игра просто не создаст — из прогона она выпадает целиком,
    // в том числе из суммы шансов своей группы.
    const playable = normalize(rows).filter((row) => row.key);
    const singles = playable.filter((row) => row.group === 0);

    const buckets = [];
    const byGroup = new Map();
    for (const row of playable) {
        if (row.group === 0) continue;
        let bucket = byGroup.get(row.group);
        if (!bucket) {
            bucket = { group: row.group, rows: [] };
            byGroup.set(row.group, bucket);
            buckets.push(bucket);
        }
        bucket.rows.push(row);
    }

    // Накопитель по предметам заводим заранее и в порядке строк: предмет, который
    // ни разу не выпал, обязан попасть в таблицу с нулём, а не исчезнуть из неё.
    const stats = new Map();
    for (const row of playable) {
        if (!stats.has(row.key)) stats.set(row.key, { item: row.item, key: row.key, drops: 0, count: 0 });
    }

    const next = rng(seed);
    const gained = new Map();
    let emptyRuns = 0;

    for (let run = 0; run < total; run++) {
        gained.clear();
        for (const row of singles) {
            if (next() * 100 < row.chance) award(gained, row, next);
        }
        for (const bucket of buckets) {
            const roll = next() * 100;
            let edge = 0;
            for (const row of bucket.rows) {
                edge += Math.max(0, row.chance);
                if (roll < edge) {
                    award(gained, row, next);
                    break;
                }
            }
        }
        if (gained.size === 0) emptyRuns++;
        for (const [key, count] of gained) {
            const entry = stats.get(key);
            entry.drops++;
            entry.count += count;
        }
    }

    const result = [...stats.values()].map((entry) => ({
        item: entry.item,
        key: entry.key,
        drops: entry.drops,
        rate: round((entry.drops / total) * 100, 2),
        avgCount: entry.drops ? round(entry.count / entry.drops, 2) : 0,
        killsPer: entry.drops ? round(total / entry.drops, 1) : null,
        count: entry.count,
    }));
    // Сортировка по ключу при равенстве — чтобы один и тот же seed давал не просто
    // те же числа, а тот же порядок строк (сравнение прогонов идёт целиком).
    result.sort((left, right) => right.drops - left.drops || (left.key < right.key ? -1 : left.key > right.key ? 1 : 0));

    const dropped = result.filter((row) => row.drops > 0);
    return {
        runs: total,
        seed,
        rows: result,
        warnings,
        emptyRuns,
        rarest: dropped.length ? dropped[dropped.length - 1] : null,
    };
}
