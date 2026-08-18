// Правила раскладки дерева талантов — ровно те, по которым живёт клиент.
//
// Взяты из его же исходников (Interface/FrameXML/TalentFrameBase.lua):
// сетка TALENT_BRANCH_ARRAY создаётся на MAX_NUM_TALENT_TIERS × NUM_TALENT_COLUMNS,
// а TalentFrame_DrawLines отказывается рисовать связь, если между талантом и его
// предшественником стоит другой талант. Причём отказывается шумно: в двух ветках
// он зовёт message() со строкой, которую сам же собирает из nil — и вместо
// аккуратной надписи игрок получает поток lua-ошибок при каждом открытии вкладки.
//
// Поэтому студия проверяет дерево заранее: редактор не даёт выбрать связь,
// которую клиент не нарисует, а генератор пишет предупреждение.

/** NUM_TALENT_COLUMNS клиента. */
export const TALENT_COLUMNS = 4;
/** MAX_NUM_TALENT_TIERS клиента: рядов в сетке (наши ряды считаются с нуля). */
export const TALENT_MAX_ROWS = 15;
/** Сколько рядов показывает редактор: столько же, сколько у штатных веток игры. */
export const TALENT_EDITOR_ROWS = 11;
/** MAX_NUM_TALENTS: больше — и клиент ругается «Too many talents in talent frame!». */
export const TALENT_MAX_PER_TAB = 40;
/** PLAYER_TALENTS_PER_TIER: очков в дереве на открытие следующего ряда. */
export const TALENT_POINTS_PER_ROW = 5;

const num = (value, fallback = 0) => (Number.isFinite(Number(value)) ? Number(value) : fallback);

/** Талант в этой клетке (или undefined). */
export function talentAt(talents, row, column) {
    return talents.find((talent) => num(talent.row) === row && num(talent.column) === column);
}

/**
 * Сможет ли клиент нарисовать связь «предшественник → талант».
 * @returns {string} пустая строка, если всё в порядке, иначе причина отказа
 */
export function linkProblem(talents, talent, prereq) {
    if (!prereq) return "предшественника нет в дереве";
    const row = num(talent.row);
    const column = num(talent.column);
    const fromRow = num(prereq.row);
    const fromColumn = num(prereq.column);
    if (row === fromRow && column === fromColumn) return "талант не может требовать сам себя";
    if (fromRow > row) return "предшественник должен стоять выше по дереву";

    // Одна колонка: между ними не должно быть других талантов (иначе «blocked vertically»).
    if (column === fromColumn) {
        for (let between = fromRow + 1; between < row; between++) {
            if (talentAt(talents, between, column)) return `между ними в колонке стоит талант (ряд ${between})`;
        }
        return "";
    }

    // Один ряд: между колонками тоже должно быть пусто.
    if (row === fromRow) {
        const left = Math.min(column, fromColumn);
        const right = Math.max(column, fromColumn);
        for (let between = left + 1; between < right; between++) {
            if (talentAt(talents, row, between)) return `между ними в ряду стоит талант (колонка ${between})`;
        }
        return "";
    }

    // По диагонали клиент пробует два пути: сначала вверх по своей колонке,
    // потом вбок — и наоборот. Хватает одного свободного.
    const verticalFree = (() => {
        const left = Math.min(column, fromColumn);
        const right = Math.max(column, fromColumn);
        for (let between = left === fromColumn ? left + 1 : left; between <= (left === fromColumn ? right : right - 1); between++) {
            if (talentAt(talents, fromRow, between)) return false;
        }
        return true;
    })();
    if (verticalFree) return "";

    const horizontalFree = (() => {
        const left = Math.min(column, fromColumn);
        const right = Math.max(column, fromColumn);
        for (let between = left === column ? left + 1 : left; between <= (left === column ? right : right - 1); between++) {
            if (talentAt(talents, row, between)) return false;
        }
        return true;
    })();
    return horizontalFree ? "" : "оба пути к предшественнику перекрыты другими талантами";
}

/**
 * Проверка всего дерева по правилам клиента.
 * @param {Array} talents свои таланты (row, column, requiresRow, requiresColumn)
 * @param {Array} [stock]  штатные таланты этой же ветки: клиент считает занятой
 *                         любую клетку ветки, а не только нашу
 * @returns {string[]} человеческие описания проблем
 */
export function talentProblems(talents, stock = []) {
    const list = Array.isArray(talents) ? talents : [];
    const stockList = Array.isArray(stock) ? stock : [];
    // Перекрытия и связи считаем по всей ветке: штатные таланты — такие же «блокеры».
    const occupied = [...list, ...stockList];
    const problems = [];
    const where = (talent) => `ряд ${num(talent.row)}, колонка ${num(talent.column)}`;

    if (occupied.length > TALENT_MAX_PER_TAB) {
        problems.push(`талантов в ветке ${occupied.length} (своих ${list.length}), а клиент показывает не больше ${TALENT_MAX_PER_TAB} — лишние он встретит сообщением об ошибке.`);
    }

    for (const talent of list) {
        const busy = stockList.find((other) => num(other.row) === num(talent.row) && num(other.column) === num(talent.column));
        if (busy) problems.push(`${where(talent)}: клетка занята штатным талантом${busy.name ? ` «${busy.name}»` : ""} — поставьте свой в свободную.`);
    }

    const seen = new Map();
    for (const talent of list) {
        const row = num(talent.row);
        const column = num(talent.column);
        if (row < 0 || row >= TALENT_MAX_ROWS) {
            problems.push(`${where(talent)}: ряд вне сетки клиента (0…${TALENT_MAX_ROWS - 1}) — вкладка талантов посыплется lua-ошибками.`);
        }
        if (column < 0 || column >= TALENT_COLUMNS) {
            problems.push(`${where(talent)}: колонка вне сетки клиента (0…${TALENT_COLUMNS - 1}) — вкладка талантов посыплется lua-ошибками.`);
        }
        const key = `${row}:${column}`;
        if (seen.has(key)) problems.push(`${where(talent)}: в этой клетке уже стоит другой талант.`);
        else seen.set(key, talent);
    }

    for (const talent of list) {
        const fromRow = num(talent.requiresRow, -1);
        const fromColumn = num(talent.requiresColumn, -1);
        if (fromRow < 0 || fromColumn < 0) continue;
        const prereq = talentAt(occupied, fromRow, fromColumn);
        if (!prereq) {
            problems.push(`${where(talent)}: требует талант из клетки ${fromRow}:${fromColumn}, а там пусто — клиент не найдёт предшественника.`);
            continue;
        }
        const reason = linkProblem(occupied, talent, prereq);
        if (reason) problems.push(`${where(talent)}: связь с предшественником клиент нарисовать не сможет — ${reason}.`);
    }

    return problems;
}
