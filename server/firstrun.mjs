// Первый запуск: студия сама доводит себя до рабочего состояния.
//
// В репозитории лежит только код. Всё, что берётся из клиента, — иконки,
// текстуры интерфейса, исходники FrameXML, разобранные модели и карты —
// распаковывается на месте: ассеты Blizzard распространять нельзя, да и весят
// они десятки мегабайт. Поэтому после свежего клона студия при первом запуске
// достаёт нужное сама, а не встречает пользователя пустыми списками.
//
// Распаковка идёт по очереди и «докачкой»: уже готовые файлы пропускаются, так
// что прерванный запуск можно просто повторить. Работает она в фоне — интерфейс
// открывается сразу и показывает, что происходит.

import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { loadConfig, STUDIO_ROOT } from "./config.mjs";
import { detectClientPath, iconsStatus, unpackIcons } from "./icons.mjs";
import { extractFrameXml, frameXmlStatus } from "./framexml.mjs";
import { extractUiTextures, uiTexturesStatus } from "./textures.mjs";

/** Сколько иконок считаем признаком «уже распаковано» (полный набор ~6300). */
const ENOUGH_ICONS = 500;

const state = {
    running: false,
    finished: false,
    step: "",
    log: [],
    error: "",
};

function say(message) {
    state.log.push(message);
    if (state.log.length > 200) state.log.shift();
    console.log(`[студия] ${message}`);
}

/** Сколько файлов в папке (0, если её нет) — чтобы не гадать по флагам. */
function countFiles(path) {
    try {
        return readdirSync(path).length;
    } catch {
        return 0;
    }
}

/**
 * Что ещё не распаковано.
 * @returns {{icons: boolean, ui: boolean, framexml: boolean, client: string}}
 */
export function firstRunPlan() {
    const client = detectClientPath();
    const icons = countFiles(join(STUDIO_ROOT, "icons"));
    const ui = existsSync(join(STUDIO_ROOT, "cache", "ui"));
    // Исходники интерфейса тянуть из архивов нужно только тогда, когда их негде взять
    // готовыми: у собранного датасета tswow они уже распакованы (и полнее нашего кэша).
    const framexml = frameXmlStatus().fromDataset || existsSync(join(STUDIO_ROOT, "cache", "framexml"));
    return {
        client,
        icons: icons < ENOUGH_ICONS,
        ui: !ui,
        framexml: !framexml,
        iconCount: icons,
    };
}

/**
 * Достать из клиента всё, чего не хватает. Возвращает сразу — работа идёт в фоне,
 * следить за ней можно через firstRunStatus().
 * @param {{force?: boolean}} options force — распаковать даже то, что уже есть
 */
export function startFirstRun({ force = false } = {}) {
    if (state.running) return firstRunStatus();
    const plan = firstRunPlan();
    if (!plan.client) {
        state.error = "Не найден путь к клиенту игры — укажите его в настройках студии.";
        return firstRunStatus();
    }
    const steps = [];
    if (force || plan.icons) steps.push("icons");
    if (force || plan.ui) steps.push("ui");
    if (force || plan.framexml) steps.push("framexml");
    if (steps.length === 0) {
        state.finished = true;
        return firstRunStatus();
    }

    state.running = true;
    state.finished = false;
    state.error = "";
    state.log = [];

    (async () => {
        try {
            if (steps.includes("icons")) {
                state.step = "icons";
                say("Первый запуск: достаю иконки из архивов клиента. Это пара минут и только один раз.");
                await unpackIcons(plan.client, (message) => say(message));
                say(`Иконки готовы: ${iconsStatus().counts?.png ?? 0} картинок.`);
            }
            if (steps.includes("ui")) {
                state.step = "ui";
                say("Достаю текстуры интерфейса — они нужны дизайнеру аддонов.");
                await extractUiTextures(plan.client);
                const ui = uiTexturesStatus();
                say(`Текстуры интерфейса готовы: ${ui.extracted ?? 0} картинок и ${ui.fonts ?? 0} шрифтов.`);
            }
            if (steps.includes("framexml")) {
                state.step = "framexml";
                say("Достаю исходники FrameXML — по ним студия показывает штатные окна игры.");
                await extractFrameXml(plan.client);
                const frames = frameXmlStatus().counts ?? {};
                say(`Исходники FrameXML готовы: ${frames.files ?? 0} файлов, окон ${frames.frames ?? 0}.`);
            }
            state.finished = true;
            say("Первый запуск завершён: студия готова к работе.");
        } catch (error) {
            state.error = error.message;
            say(`Распаковка прервалась: ${error.message}. Можно повторить её в настройках или командой unpack.bat all.`);
        } finally {
            state.running = false;
            state.step = "";
        }
    })();

    return firstRunStatus();
}

/** Что сейчас происходит с распаковкой. */
export function firstRunStatus() {
    return { ...state, log: [...state.log], plan: firstRunPlan() };
}

/**
 * Вызывается при старте сервера. Молча ничего не делает, если распаковывать
 * нечего, клиент не настроен или пользователь отключил автозапуск в настройках.
 */
export function firstRunOnStart() {
    const config = loadConfig();
    if (config.unpackOnStart === false) return;
    const plan = firstRunPlan();
    if (!plan.client) return;
    if (!plan.icons && !plan.ui && !plan.framexml) return;
    startFirstRun();
}
