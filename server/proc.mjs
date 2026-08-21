// Запуск внешних программ: mpqextractor, blpconverter, mysql.exe, tsc.
//
// Пять модулей студии держали каждый свою копию одной и той же обёртки над
// spawn, а ещё четыре звали spawnSync и execFileSync — и на секунду-другую
// останавливали весь сервер: пока распаковывалась карта зоны, студия не
// отвечала даже на «покажи список записей». Здесь одна общая реализация, и она
// всегда возвращает обещание.
//
// Форма ответа объединяет обе прежние: {code, stdout, stderr} ждали validate.mjs
// и addon.mjs, {code, out} — icons.mjs, textures.mjs и assets.mjs; отдаём и то,
// и другое. Поле out — вывод в том порядке, в каком он пришёл: у распаковщика
// ошибка обычно поясняет строку, напечатанную прямо перед ней.
//
// Исключений не бросаем никогда: «программы нет» и «программа ругнулась» — это
// тоже ответ, и разбирается с ним вызывающий, а не try вокруг каждого вызова.

import { spawn } from "node:child_process";

/**
 * Сколько вывода готовы держать в памяти. Прежний execFileSync обрывался на
 * 16 МБ с невнятным ENOBUFS; здесь лишнее просто не копится, а ответ помечается.
 */
const MAX_OUTPUT = 32 * 1024 * 1024;

/**
 * @typedef {object} ProcessResult
 * @property {number} code код возврата; -1 — программа не запустилась или была убита
 * @property {string} stdout
 * @property {string} stderr
 * @property {string} out stdout и stderr вперемешку, в порядке появления
 * @property {boolean} timedOut программу убили по таймауту
 * @property {boolean} aborted работу отменили через signal
 * @property {boolean} truncated вывод оказался длиннее MAX_OUTPUT и обрезан
 */

/**
 * Запустить программу и дождаться её завершения.
 * @param {string} command путь к программе
 * @param {string[]} [args]
 * @param {object} [options] всё, что понимает spawn, плюс timeout (мс, 0 — без ограничения),
 *                           signal (AbortSignal) и maxOutput (байт)
 * @returns {Promise<ProcessResult>} обещание, которое не отклоняется никогда
 */
export function runProcess(command, args = [], options = {}) {
    const { timeout = 0, maxOutput = MAX_OUTPUT, ...spawnOptions } = options;
    return new Promise((resolve) => {
        let stdout = "";
        let stderr = "";
        let out = "";
        let truncated = false;
        let timedOut = false;
        let settled = false;
        let timer = null;

        const finish = (code, extra = "") => {
            if (settled) return;
            settled = true;
            if (timer) clearTimeout(timer);
            resolve({
                code,
                stdout,
                stderr: `${stderr}${extra}`,
                out: `${out}${extra}`,
                timedOut,
                aborted: Boolean(spawnOptions.signal?.aborted),
                truncated,
            });
        };

        let child;
        try {
            child = spawn(command, args, { ...spawnOptions, windowsHide: true });
        } catch (error) {
            // spawn бросает синхронно только на негодных аргументах — это наша ошибка,
            // но ронять из-за неё сервер незачем.
            finish(-1, String(error?.message ?? error));
            return;
        }

        const collect = (chunk, isError) => {
            if (out.length >= maxOutput) {
                truncated = true;
                return;
            }
            const text = chunk.toString();
            out += text;
            if (isError) stderr += text;
            else stdout += text;
        };
        child.stdout?.on("data", (chunk) => collect(chunk, false));
        child.stderr?.on("data", (chunk) => collect(chunk, true));

        if (timeout > 0) {
            timer = setTimeout(() => {
                timedOut = true;
                child.kill();
            }, timeout);
            // Таймер не должен держать процесс студии живым сам по себе.
            timer.unref?.();
        }

        child.on("error", (error) => finish(-1, String(error?.message ?? error)));
        child.on("close", (code) => finish(code ?? -1));
    });
}

/** Прежнее имя обёртки в icons/textures/assets: там ответ читали как {code, out}. */
export { runProcess as run };
