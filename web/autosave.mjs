// Черновик, переживающий закрытие вкладки.
//
// Запись становится файлом на диске только после «Сохранить». Всё, что человек
// успел набрать до этого, жило исключительно в памяти страницы: перезагрузка,
// случайный Ctrl+W или упавший браузер — и часа работы нет. Поэтому черновик
// параллельно кладётся в localStorage и предлагается к восстановлению.
//
// Предлагается, а не подставляется молча: подсунуть вчерашнее состояние вместо
// того, что человек ожидал увидеть, — способ потерять доверие быстрее, чем
// потерять сами данные.
//
// Файл намеренно не знает ни про DOM, ни про состояние приложения: хранилище
// передаётся параметром, поэтому логику можно проверить обычным тестом в Node.

const PREFIX = "studio.draft.";

/** Старше недели — это уже не «я на минуту отвлёкся», а чужая жизнь. Не предлагаем. */
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Больше мегабайта в localStorage класть нельзя: у экранов дизайнера фон лежит
 * строкой data:, и такой черновик выбьет квоту вместе со всем остальным.
 */
const MAX_BYTES = 1_000_000;

/** Хранилище браузера или пустышка — в Node localStorage нет, а падать незачем. */
function defaultStorage() {
    try {
        return globalThis.localStorage ?? null;
    } catch {
        // Доступ к localStorage бросает, если хранилище запрещено настройками.
        return null;
    }
}

function keyOf(module) {
    return `${PREFIX}${module}`;
}

/**
 * Запомнить черновик модуля. Возвращает false, если сохранить не вышло —
 * вызывающему это знать полезно, но реагировать не обязательно.
 * @param {string} module имя модуля
 * @param {object} draft черновик записи
 */
export function saveLocal(module, draft, { storage = defaultStorage(), now = Date.now() } = {}) {
    if (!storage || !module || !draft) return false;
    let payload;
    try {
        payload = JSON.stringify({ savedAt: now, draft });
    } catch {
        // Циклическая ссылка в черновике — редкость, но падать из-за неё нельзя.
        return false;
    }
    if (payload.length > MAX_BYTES) return false;
    try {
        storage.setItem(keyOf(module), payload);
        return true;
    } catch {
        // Квота кончилась или режим приватного просмотра: черновик остаётся в памяти.
        return false;
    }
}

/**
 * Достать отложенный черновик модуля.
 * @returns {{savedAt: number, draft: object}|null} null, если ничего нет, запись
 *   испорчена или ей больше недели
 */
export function loadLocal(module, { storage = defaultStorage(), now = Date.now() } = {}) {
    if (!storage || !module) return null;
    let raw;
    try {
        raw = storage.getItem(keyOf(module));
    } catch {
        return null;
    }
    if (!raw) return null;
    let parsed;
    try {
        parsed = JSON.parse(raw);
    } catch {
        // Мусор в хранилище чиним молча: показывать это человеку нечего.
        clearLocal(module, { storage });
        return null;
    }
    if (!parsed || typeof parsed !== "object" || !parsed.draft) {
        clearLocal(module, { storage });
        return null;
    }
    const savedAt = Number(parsed.savedAt) || 0;
    if (!savedAt || now - savedAt > MAX_AGE_MS) {
        clearLocal(module, { storage });
        return null;
    }
    return { savedAt, draft: parsed.draft };
}

/** Забыть черновик модуля — после сохранения на диск или явного «Отбросить». */
export function clearLocal(module, { storage = defaultStorage() } = {}) {
    if (!storage || !module) return;
    try {
        storage.removeItem(keyOf(module));
    } catch {
        /* нечего чистить — и ладно */
    }
}

/**
 * Короткая подпись «когда это было»: в баннере восстановления время важнее даты.
 * @param {number} savedAt метка времени
 */
export function savedAtLabel(savedAt, { now = Date.now() } = {}) {
    const date = new Date(savedAt);
    const sameDay = new Date(now).toDateString() === date.toDateString();
    const time = `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
    if (sameDay) return time;
    return `${String(date.getDate()).padStart(2, "0")}.${String(date.getMonth() + 1).padStart(2, "0")}, ${time}`;
}
