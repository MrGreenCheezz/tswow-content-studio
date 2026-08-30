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

/** Новый async-store считает реальный размер записи, а не UTF-16 code units. */
const LOCAL_BYTE_LIMIT = 1024 * 1024;
const IDB_NAME = "tswow-content-studio-autosave";
const IDB_STORE = "drafts";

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

function defaultIdb() {
    let factory;
    try {
        factory = globalThis.indexedDB ?? null;
    } catch {
        return null;
    }
    if (!factory) return null;

    let databasePromise = null;
    const database = () => {
        if (databasePromise) return databasePromise;
        databasePromise = new Promise((resolve, reject) => {
            let request;
            try {
                request = factory.open(IDB_NAME, 1);
            } catch (error) {
                reject(error);
                return;
            }
            request.onupgradeneeded = () => {
                if (!request.result.objectStoreNames.contains(IDB_STORE)) request.result.createObjectStore(IDB_STORE);
            };
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error ?? new Error("IndexedDB open failed"));
            request.onblocked = () => reject(new Error("IndexedDB open blocked"));
        });
        databasePromise.catch(() => { databasePromise = null; });
        return databasePromise;
    };

    const write = async (operation, key, value) => {
        const db = await database();
        return new Promise((resolve, reject) => {
            let transaction;
            try {
                transaction = db.transaction(IDB_STORE, "readwrite");
                const store = transaction.objectStore(IDB_STORE);
                if (operation === "set") store.put(value, key);
                else store.delete(key);
            } catch (error) {
                reject(error);
                return;
            }
            transaction.oncomplete = () => resolve();
            transaction.onerror = () => reject(transaction.error ?? new Error("IndexedDB write failed"));
            transaction.onabort = () => reject(transaction.error ?? new Error("IndexedDB write aborted"));
        });
    };

    return {
        async get(key) {
            const db = await database();
            return new Promise((resolve, reject) => {
                let transaction;
                let request;
                let value = null;
                try {
                    transaction = db.transaction(IDB_STORE, "readonly");
                    request = transaction.objectStore(IDB_STORE).get(key);
                } catch (error) {
                    reject(error);
                    return;
                }
                request.onsuccess = () => { value = request.result ?? null; };
                request.onerror = () => reject(request.error ?? new Error("IndexedDB read failed"));
                transaction.oncomplete = () => resolve(value);
                transaction.onerror = () => reject(transaction.error ?? new Error("IndexedDB read failed"));
                transaction.onabort = () => reject(transaction.error ?? new Error("IndexedDB read aborted"));
            });
        },
        set: (key, value) => write("set", key, value),
        delete: (key) => write("delete", key),
    };
}

function issue(storage, operation, error) {
    return {
        storage,
        operation,
        message: String(error?.message ?? error ?? `${storage} unavailable`),
    };
}

function canonicalEnvelope(value, module, now) {
    if (!value || typeof value !== "object" || !value.draft || typeof value.draft !== "object") return null;

    // Legacy localStorage не знал savedId/revision. Не угадываем savedId из draft.id:
    // неизвестная исходная запись безопаснее ложного rename.
    if (!("module" in value) && "savedAt" in value) {
        const time = Number(value.savedAt) || 0;
        if (!time || now - time > MAX_AGE_MS) return null;
        return { module, savedId: "", draft: value.draft, revision: 0, time };
    }

    if (value.module !== module || typeof value.savedId !== "string") return null;
    if (!Number.isSafeInteger(value.revision) || value.revision < 0) return null;
    const time = Number(value.time) || 0;
    if (!time || now - time > MAX_AGE_MS) return null;
    return {
        module,
        savedId: value.savedId,
        draft: value.draft,
        revision: value.revision,
        time,
    };
}

function parseEnvelope(raw, module, now) {
    if (typeof raw !== "string" || !raw) return null;
    try {
        return canonicalEnvelope(JSON.parse(raw), module, now);
    } catch {
        return null;
    }
}

function compareEnvelope(left, right) {
    return left.revision - right.revision || left.time - right.time;
}

function byteLength(value) {
    return new TextEncoder().encode(value).byteLength;
}

function resultFor(status, storage, envelope, exportText, extra = {}) {
    return {
        status,
        protected: status === "saved" || status === "stale",
        storage,
        envelope,
        recoverable: typeof exportText === "string",
        exportText: exportText ?? null,
        ...extra,
    };
}

/**
 * Асинхронное двухуровневое хранилище.
 *
 * idb — маленький adapter `{get(key), set(key, string), delete(key)}`. Если он
 * не передан, используется browser IndexedDB. Все операции одного модуля идут
 * через одну очередь; разные модули друг друга не блокируют.
 */
export function createAutosaveStore({
    storage = defaultStorage(),
    idb = defaultIdb(),
    now = () => Date.now(),
} = {}) {
    const queues = new Map();
    const clock = typeof now === "function" ? now : () => Number(now);

    const enqueue = (module, operation) => {
        const previous = queues.get(module) ?? Promise.resolve();
        const current = previous.catch(() => undefined).then(operation);
        queues.set(module, current);
        current.finally(() => {
            if (queues.get(module) === current) queues.delete(module);
        }).catch(() => {});
        return current;
    };

    const removeLocal = (module) => {
        if (!storage) return null;
        try {
            storage.removeItem(keyOf(module));
            return null;
        } catch (error) {
            return issue("local", "delete", error);
        }
    };

    const removeIdb = async (module) => {
        if (!idb?.delete) return null;
        try {
            await idb.delete(module);
            return null;
        } catch (error) {
            return issue("idb", "delete", error);
        }
    };

    const readCandidates = async (module) => {
        const currentTime = Number(clock());
        const candidates = [];
        const errors = [];

        let localRaw = null;
        if (storage) {
            try {
                localRaw = storage.getItem(keyOf(module));
            } catch (error) {
                errors.push(issue("local", "read", error));
            }
        }
        if (localRaw) {
            const envelope = parseEnvelope(localRaw, module, currentTime);
            if (envelope) candidates.push({ storage: "local", envelope, raw: JSON.stringify(envelope) });
            else {
                const error = removeLocal(module);
                if (error) errors.push(error);
            }
        }

        let idbRaw = null;
        if (idb?.get) {
            try {
                idbRaw = await idb.get(module);
            } catch (error) {
                errors.push(issue("idb", "read", error));
            }
        }
        if (idbRaw) {
            const envelope = parseEnvelope(idbRaw, module, currentTime);
            if (envelope) candidates.push({ storage: "idb", envelope, raw: JSON.stringify(envelope) });
            else {
                const error = await removeIdb(module);
                if (error) errors.push(error);
            }
        }

        candidates.sort((left, right) => compareEnvelope(right.envelope, left.envelope));
        return { candidates, errors };
    };

    const saveNow = async (input) => {
        const module = typeof input?.module === "string" ? input.module : "";
        const revision = input?.revision === undefined ? 0 : input.revision;
        const time = input?.time === undefined ? Number(clock()) : input.time;
        const candidate = {
            module,
            savedId: typeof input?.savedId === "string" ? input.savedId : "",
            draft: input?.draft,
            revision,
            time,
        };

        let raw = null;
        let envelope = null;
        try {
            raw = JSON.stringify(candidate);
            envelope = canonicalEnvelope(JSON.parse(raw), module, Number(clock()));
        } catch {
            // Циклический draft нельзя ни записать, ни предложить как JSON export.
        }
        if (!module || !envelope || !raw) {
            return resultFor("unprotected", null, envelope, raw, {
                errors: [issue("autosave", "serialize", new Error("Invalid autosave envelope"))],
            });
        }

        const current = await readCandidates(module);
        const latest = current.candidates[0];
        if (latest && compareEnvelope(latest.envelope, envelope) > 0) {
            return resultFor("stale", latest.storage, latest.envelope, latest.raw, { errors: current.errors });
        }

        const errors = [...current.errors];
        const warnings = [];
        if (byteLength(raw) <= LOCAL_BYTE_LIMIT) {
            if (storage) {
                try {
                    storage.setItem(keyOf(module), raw);
                    const warning = await removeIdb(module);
                    if (warning) warnings.push(warning);
                    return resultFor("saved", "local", envelope, raw, { errors, warnings });
                } catch (error) {
                    errors.push(issue("local", "write", error));
                }
            } else {
                errors.push(issue("local", "write", new Error("localStorage unavailable")));
            }
        }

        if (idb?.set) {
            try {
                await idb.set(module, raw);
                const warning = removeLocal(module);
                if (warning) warnings.push(warning);
                return resultFor("saved", "idb", envelope, raw, { errors, warnings });
            } catch (error) {
                errors.push(issue("idb", "write", error));
            }
        } else {
            errors.push(issue("idb", "write", new Error("IndexedDB unavailable")));
        }

        return resultFor("unprotected", null, envelope, raw, { errors, warnings });
    };

    return {
        save(input) {
            const module = typeof input?.module === "string" && input.module ? input.module : "__invalid__";
            return enqueue(module, () => saveNow(input));
        },
        load(module) {
            if (typeof module !== "string" || !module) return Promise.resolve(null);
            return enqueue(module, async () => (await readCandidates(module)).candidates[0]?.envelope ?? null);
        },
        clear(module) {
            if (typeof module !== "string" || !module) {
                return Promise.resolve({ status: "cleared", errors: [] });
            }
            return enqueue(module, async () => {
                const errors = [];
                const localError = removeLocal(module);
                if (localError) errors.push(localError);
                const idbError = await removeIdb(module);
                if (idbError) errors.push(idbError);
                return errors.length
                    ? { status: "unprotected", protected: false, storage: null, recoverable: false, exportText: null, errors }
                    : { status: "cleared", errors: [] };
            });
        },
    };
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
