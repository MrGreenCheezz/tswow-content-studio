// Общие помощники модели контента. Файл используется и сервером, и браузером.

/** Латинский slug для строкового id в модуле: «Огненная стрела» → fire-arrow. */
const TRANSLIT = {
    а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i", й: "y",
    к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f",
    х: "h", ц: "ts", ч: "ch", ш: "sh", щ: "sch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
    // Украинские и белорусские буквы: без них «Їжак» превращался в «-жак».
    і: "i", ї: "yi", є: "ye", ґ: "g", ў: "u",
    // Латиница, которая не раскладывается нормализацией NFD.
    ß: "ss", æ: "ae", œ: "oe", ø: "o", đ: "d", ð: "d", þ: "th", ł: "l",
};

/** Диакритические знаки, которые остаются после разложения NFD (U+0300…U+036F). */
const COMBINING_MARKS = new RegExp("[\\u0300-\\u036f]", "g");

/** Разделители строк JavaScript, которые нельзя оставлять в литерале как есть. */
const LINE_SEPARATORS = new RegExp("[\\u2028\\u2029]", "g");
/** Управляющие символы C0 и DEL: в коде им место только в виде \uXXXX. */
const CONTROL_CHARS = new RegExp("[\\u0000-\\u001f\\u007f]", "g");

/** Максимальная длина id: он же имя файла записи. */
const SLUG_LIMIT = 60;
/** Длина хвоста-хэша вместе с дефисом. */
const HASH_TAIL = 8;

/**
 * Короткий устойчивый хэш (FNV-1a, 32 бита, base36). Нужен там, где slug теряет
 * различия: одинаковый на сервере и в браузере, всегда 7 символов [0-9a-z],
 * поэтому сам по себе остаётся корректным slug-ом.
 */
function shortHash(text) {
    let hash = 0x811c9dc5;
    for (let index = 0; index < text.length; index++) {
        hash ^= text.charCodeAt(index);
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash.toString(36).padStart(7, "0");
}

/**
 * Латинский id записи. Он же имя файла в папке content, поэтому два разных
 * названия не должны давать один id: иначе вторая запись молча затирает первую.
 *
 * Что делается против совпадений: кириллица и её соседи (украинские, белорусские
 * буквы) транслитерируются, у латиницы снимается диакритика («Café» → cafe),
 * буквы и цифры любых других письменностей заменяются на номер символа
 * («火» → u706b), а если slug пришлось обрезать по длине или от строки вообще
 * ничего не осталось (одни эмодзи или знаки) — в хвост уходит хэш исходной строки.
 *
 * Функция идемпотентна: slugify(slugify(x)) === slugify(x). Это важно, потому что
 * сервер прогоняет через неё уже готовый id при каждом сохранении.
 *
 * ВАЖНО: совпадения становятся маловероятными, но не невозможными — проверка
 * уникальности при сохранении записи всё равно нужна (server/project.mjs).
 */
export function slugify(text) {
    const source = (text ?? "").toString().trim();
    const lowered = source.toLowerCase();
    let result = "";
    for (const char of lowered) {
        if (TRANSLIT[char] !== undefined) {
            result += TRANSLIT[char];
            continue;
        }
        if (/[a-z0-9]/.test(char)) {
            result += char;
            continue;
        }
        // «é» → «e», «ü» → «u»: снимаем диакритику разложением по NFD.
        const folded = char.normalize("NFD").replace(COMBINING_MARKS, "");
        if (folded !== char && /^[a-z0-9]+$/.test(folded)) {
            result += folded;
            continue;
        }
        // Буква или цифра чужой письменности: раньше все они превращались в «-»
        // и любое такое название давало один и тот же id.
        if (/[\p{L}\p{N}]/u.test(char)) {
            result += `-u${char.codePointAt(0).toString(16)}-`;
            continue;
        }
        result += "-";
    }
    const clean = result.replace(/-+/g, "-").replace(/^-|-$/g, "");
    if (!clean) return source ? `id-${shortHash(source)}` : "content";
    if (clean.length <= SLUG_LIMIT) return clean;
    // Обрезка по длине сама по себе склеивает разные названия — добавляем хэш.
    return `${clean.slice(0, SLUG_LIMIT - HASH_TAIL).replace(/-+$/, "")}-${shortHash(source)}`;
}

/** Имя константы в сгенерированном коде: fire-arrow → SPELL_FIRE_ARROW. */
export function constantName(prefix, id) {
    const body = slugify(id).replace(/-/g, "_").toUpperCase();
    return `${prefix}_${body}`.replace(/_+/g, "_");
}

/**
 * Экранирование строки для TypeScript-литерала в двойных кавычках.
 *
 * Кроме обратной косой, кавычки и переводов строки экранируются одиночный возврат
 * каретки и разделители строк U+2028/U+2029: для JavaScript это тоже концы строки,
 * и один такой символ в описании, пришедшем из чужого текста, ломал весь файл.
 * Остальные управляющие символы уходят в \uXXXX — читаемости они не добавляют,
 * а редакторы и компилятор на них ругаются.
 */
export function quote(text) {
    const value = (text ?? "").toString();
    const escaped = value
        .replace(/\\/g, "\\\\")
        .replace(/"/g, '\\"')
        .replace(/\r\n?|\n/g, "\\n")
        .replace(/\t/g, "\\t")
        .replace(LINE_SEPARATORS, (char) => `\\u${char.charCodeAt(0).toString(16)}`)
        .replace(CONTROL_CHARS, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);
    return `"${escaped}"`;
}

/** Локализованный текст: {ru, en}. Пустые значения не пишутся в код. */
export function localized(value) {
    if (!value) return { ru: "", en: "" };
    if (typeof value === "string") return { ru: value, en: "" };
    return { ru: value.ru ?? "", en: value.en ?? "" };
}

/** Ограничение по длине (у части полей SQL стоит varchar(255)). */
export function clip(text, limit = 250) {
    const value = (text ?? "").toString();
    return value.length > limit ? `${value.slice(0, limit - 1)}…` : value;
}

/**
 * Ссылка на запись ЭТОГО ЖЕ модуля: номер появится только при сборке в tswow,
 * поэтому в коде она печатается как `NPC_WOLF.ID`, а не числом.
 * Форма значения: { local: "creature", id: "wolf" }.
 */
export function isLocalRef(value) {
    return Boolean(value && typeof value === "object" && value.local && value.id);
}

export function localRef(kind, id) {
    return { local: kind, id };
}

/** Имя константы для записи модуля (совпадает с тем, что печатает генератор). */
export function localConstant(kind, id) {
    const meta = KINDS[kind];
    if (!meta) return "";
    if (kind === "generic") return constantName("ENTRY", id);
    return constantName(meta.prefix, id);
}

export const KINDS = {
    spell: { label: "Заклинания", one: "заклинание", newLabel: "Новое заклинание", file: "spells", prefix: "SPELL", icon: "✨" },
    item: { label: "Предметы", one: "предмет", newLabel: "Новый предмет", file: "items", prefix: "ITEM", icon: "🎒" },
    creature: { label: "Существа", one: "существо", newLabel: "Новое существо", file: "creatures", prefix: "NPC", icon: "🐺" },
    gameobject: { label: "Объекты", one: "объект", newLabel: "Новый объект", file: "gameobjects", prefix: "GO", icon: "🗿" },
    quest: { label: "Задания", one: "задание", newLabel: "Новое задание", file: "quests", prefix: "QUEST", icon: "📜" },
    profession: { label: "Ремесло", one: "рецепт", newLabel: "Новый рецепт", file: "professions", prefix: "RECIPE", icon: "⚒️" },
    achievement: { label: "Достижения", one: "достижение", newLabel: "Новое достижение", file: "achievements", prefix: "ACHIEVEMENT", icon: "🏆" },
    classkit: { label: "Классы и снаряжение", one: "запись", newLabel: "Новая запись", file: "classes", prefix: "CLASSKIT", icon: "🧰" },
    world: { label: "Мир и события", one: "запись", newLabel: "Новая запись", file: "world", prefix: "WORLD", icon: "🌍" },
    addon: { label: "Интерфейс (аддон)", one: "экран", newLabel: "Новый экран", file: "addon", prefix: "UI", icon: "🖼️" },
    generic: { label: "Всё остальное", one: "запись", newLabel: "Новая запись", file: "registries", prefix: "ENTRY", icon: "🗂️" },
};
