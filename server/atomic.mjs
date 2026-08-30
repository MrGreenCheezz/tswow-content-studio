// Общий примитив атомарной записи одного файла.
//
// Кандидат всегда создаётся рядом с назначением: rename остаётся операцией
// внутри одного каталога/тома. До rename старый файл не затрагивается.

import * as nodeFs from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";

const TEMP_PREFIX = ".studio-atomic-";
const TEMP_PATTERN = /^\.studio-atomic-\d+-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.tmp$/i;
const STALE_TEMP_AGE = 24 * 60 * 60 * 1000;
const LOCK_OWNER_FILE = "owner.json";
const STALE_MALFORMED_LOCK_AGE = 5 * 60 * 1000;

function temporaryPath(target) {
    return join(dirname(target), `${TEMP_PREFIX}${process.pid}-${randomUUID()}.tmp`);
}

function validLockOwner(value) {
    return (
        value?.version === 1 &&
        Number.isSafeInteger(value.pid) &&
        value.pid > 0 &&
        typeof value.token === "string" &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value.token) &&
        Number.isFinite(value.createdAt) &&
        value.createdAt > 0
    );
}

function processIsAlive(pid) {
    try {
        // Сигнал 0 ничего не отправляет, а только проверяет существование PID.
        process.kill(pid, 0);
        return true;
    } catch (error) {
        // EPERM означает, что процесс существует, но проверяющему не хватает прав.
        return error?.code === "EPERM";
    }
}

function readLockState(directory, io) {
    let info;
    try {
        info = io.statSync(directory);
    } catch (error) {
        if (error?.code === "ENOENT") return { exists: false };
        throw error;
    }
    const ownerPath = join(directory, LOCK_OWNER_FILE);
    let raw = "";
    let owner = null;
    try {
        raw = io.readFileSync(ownerPath, "utf8");
        const parsed = JSON.parse(raw);
        if (validLockOwner(parsed)) owner = parsed;
    } catch {
        /* kill между mkdir и owner.json выглядит как свежий malformed lock */
    }
    return { exists: true, info, ownerPath, raw, owner };
}

function sameLockState(left, right) {
    return (
        left.exists &&
        right.exists &&
        left.info.dev === right.info.dev &&
        left.info.ino === right.info.ino &&
        left.info.mtimeMs === right.info.mtimeMs &&
        left.raw === right.raw
    );
}

function lockBusyError(directory, state) {
    const owner = state?.owner ?? null;
    const detail = owner ? `process ${owner.pid}` : "incomplete owner metadata";
    const error = new Error(`Studio lock is busy (${detail}): ${directory}`);
    error.code = "STUDIO_LOCK_BUSY";
    error.status = 409;
    error.lock = directory;
    error.owner = owner;
    return error;
}

/**
 * Захватить межпроцессный lock атомарным созданием каталога.
 *
 * Валидный owner с живым PID никогда не вытесняется. Lock завершившегося
 * процесса можно подобрать сразу, а повреждённый/недописанный owner — только
 * после защитного интервала, чтобы не удалить каталог между mkdir и owner.json.
 */
export function acquireProcessLock(
    directory,
    { staleMalformedMs = STALE_MALFORMED_LOCK_AGE, now = Date.now(), io = nodeFs } = {},
) {
    const token = randomUUID();
    const ownerPath = join(directory, LOCK_OWNER_FILE);
    const owner = { version: 1, pid: process.pid, token, createdAt: now };

    for (let attempt = 0; attempt < 8; attempt += 1) {
        try {
            // mkdir без recursive — атомарный test-and-set на всех поддерживаемых FS.
            io.mkdirSync(directory);
            try {
                writeFileAtomic(ownerPath, `${JSON.stringify(owner, null, 4)}\n`, { encoding: "utf8", io });
            } catch (error) {
                try { io.rmSync(directory, { recursive: true, force: true }); } catch { /* исходная ошибка важнее */ }
                throw error;
            }
            return { directory, ownerPath, token, owner };
        } catch (error) {
            if (error?.code !== "EEXIST") throw error;
        }

        const state = readLockState(directory, io);
        if (!state.exists) continue;
        const malformedStale = !state.owner && now - state.info.mtimeMs >= staleMalformedMs;
        const ownerDead = state.owner && !processIsAlive(state.owner.pid);
        if (!malformedStale && !ownerDead) throw lockBusyError(directory, state);

        // Повторное чтение непосредственно перед cleanup не даёт удалить lock,
        // чей owner успел смениться, пока мы проверяли PID/возраст.
        const current = readLockState(directory, io);
        if (!sameLockState(state, current)) continue;
        try {
            io.rmSync(directory, { recursive: true, force: true });
        } catch (error) {
            if (error?.code === "ENOENT") continue;
            throw lockBusyError(directory, current);
        }
    }
    throw lockBusyError(directory, readLockState(directory, io));
}

/** Удалить lock только если на диске всё ещё записан token этого handle. */
export function releaseProcessLock(lock, { io = nodeFs } = {}) {
    if (!lock?.directory || typeof lock.token !== "string") return false;
    let state;
    try {
        state = readLockState(lock.directory, io);
    } catch {
        return false;
    }
    if (!state.exists || state.owner?.token !== lock.token) return false;
    try {
        io.rmSync(lock.directory, { recursive: true, force: true });
        return true;
    } catch {
        return false;
    }
}

/** Удалить только старые temp-файлы этого writer; свежие кандидаты другого процесса не трогаются. */
export function cleanupAtomicTemps(directory, { maxAgeMs = STALE_TEMP_AGE, now = Date.now(), io = nodeFs } = {}) {
    const removed = [];
    let names;
    try {
        names = io.readdirSync(directory);
    } catch {
        return removed;
    }
    for (const name of names) {
        if (!TEMP_PATTERN.test(name)) continue;
        const path = join(directory, name);
        try {
            const stat = io.statSync(path);
            if (!stat.isFile() || now - stat.mtimeMs < maxAgeMs) continue;
            io.rmSync(path, { force: true });
            removed.push(path);
        } catch {
            /* файл мог исчезнуть или быть занят — следующая запись попробует снова */
        }
    }
    return removed;
}

/**
 * Записать файл через flush/close и atomic rename.
 *
 * `io` совпадает с нужной частью node:fs и предназначен для fault-injection
 * тестов. Каталог назначения должен существовать, как и у writeFileSync.
 */
export function writeFileAtomic(target, data, { encoding = "utf8", mode = 0o666, io = nodeFs } = {}) {
    cleanupAtomicTemps(dirname(target), { io });
    const temporary = temporaryPath(target);
    let descriptor = null;
    let created = false;

    try {
        descriptor = io.openSync(temporary, "wx", mode);
        created = true;
        io.writeFileSync(descriptor, data, { encoding });
        io.fsyncSync(descriptor);

        // Закрываем до rename: это обязательно на Windows и отделяет полностью
        // подготовленный кандидат от шага публикации.
        const opened = descriptor;
        descriptor = null;
        io.closeSync(opened);
        io.renameSync(temporary, target);
    } finally {
        if (descriptor !== null) {
            const opened = descriptor;
            descriptor = null;
            try {
                io.closeSync(opened);
            } catch {
                /* исходная ошибка записи важнее ошибки cleanup */
            }
        }
        if (created) {
            try {
                io.rmSync(temporary, { force: true });
            } catch {
                /* temp останется заметным, но исходная ошибка не потеряется */
            }
        }
    }
}
