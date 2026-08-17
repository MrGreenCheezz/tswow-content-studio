// Распаковка иконок клиента в PNG одной кнопкой.
//
// Нужны два инструмента: mpqextractor (лежит в tools/ студии) и blpconverter
// из комплекта tswow. Иконки берутся из SpellIcon.dbc датасета, PNG кладутся
// в studio/icons/<id>.png — оттуда их и показывает интерфейс.

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { installPaths, loadConfig, saveConfig, STUDIO_ROOT } from "./config.mjs";
import { spellIconIndex } from "./dbc.mjs";

const state = { running: false, log: [], done: 0, total: 0, finished: false, error: "" };

function log(line) {
    state.log.push(line);
    if (state.log.length > 200) state.log.shift();
}

function run(command, args, options = {}) {
    return new Promise((resolve) => {
        const child = spawn(command, args, { windowsHide: true, ...options });
        let out = "";
        child.stdout?.on("data", (chunk) => (out += chunk.toString()));
        child.stderr?.on("data", (chunk) => (out += chunk.toString()));
        child.on("error", (error) => resolve({ code: -1, out: `${out}${error.message}` }));
        child.on("close", (code) => resolve({ code: code ?? -1, out }));
    });
}

/** Папка клиента: из node.conf (Default.Client) — там же, где её ищет tswow. */
export function detectClientPath() {
    const config = loadConfig();
    if (config.clientPath && existsSync(join(config.clientPath, "Data"))) return config.clientPath;
    try {
        const text = readFileSync(join(installPaths().root, "node.conf"), "utf8");
        const match = text.match(/^Default\.Client\s*=\s*"([^"]+)"/m);
        if (match) {
            const path = match[1].replace(/\\\\/g, "\\");
            if (existsSync(join(path, "Data"))) return path;
        }
    } catch {
        /* node.conf может отсутствовать */
    }
    return "";
}

export function iconsStatus() {
    return { ...state, tools: toolsAvailable(), client: detectClientPath(), target: join(STUDIO_ROOT, "icons") };
}

function toolsAvailable() {
    return {
        extractor: existsSync(join(STUDIO_ROOT, "tools", "mpqextractor.exe")),
        converter: existsSync(join(installPaths().root, "bin", "BLPConverter", "blpconverter.exe")),
    };
}

/** Запуск распаковки в фоне; прогресс — через iconsStatus(). */
export async function extractIcons(clientPath) {
    if (state.running) throw new Error("Распаковка уже идёт.");
    const tools = toolsAvailable();
    if (!tools.extractor) throw new Error("Не найден tools/mpqextractor.exe рядом со студией.");
    if (!tools.converter) throw new Error("В инсталяции tswow нет bin/BLPConverter/blpconverter.exe.");
    const client = clientPath || detectClientPath();
    if (!client || !existsSync(join(client, "Data"))) throw new Error("Укажите папку клиента игры (в ней должна быть папка Data).");

    state.running = true;
    state.finished = false;
    state.error = "";
    state.log = [];
    state.done = 0;

    const target = join(STUDIO_ROOT, "icons");
    const temporary = join(STUDIO_ROOT, "icons.tmp");
    mkdirSync(target, { recursive: true });
    rmSync(temporary, { recursive: true, force: true });
    mkdirSync(temporary, { recursive: true });

    (async () => {
        try {
            const icons = [...spellIconIndex()].filter(([id]) => !existsSync(join(target, `${id}.png`)));
            state.total = icons.length;
            log(`Иконок к распаковке: ${icons.length} (уже есть: ${spellIconIndex().size - icons.length}).`);
            if (icons.length === 0) {
                state.finished = true;
                return;
            }
            const list = join(temporary, "list.txt");
            writeFileSync(list, icons.map(([id, path]) => `${id}.blp\t${path.replace(/\.blp$/i, "")}.blp`).join("\n"), "utf8");
            log("Читаем архивы клиента…");
            const extracted = await run(join(STUDIO_ROOT, "tools", "mpqextractor.exe"), [client, temporary, list]);
            log(extracted.out.trim() || `mpqextractor завершился с кодом ${extracted.code}`);
            if (extracted.code !== 0) throw new Error("Не удалось прочитать архивы клиента.");

            const blps = readdirSync(temporary).filter((name) => /\.blp$/i.test(name));
            log(`Конвертируем ${blps.length} файлов в PNG…`);
            const converter = join(installPaths().root, "bin", "BLPConverter", "blpconverter.exe");
            for (let offset = 0; offset < blps.length; offset += 100) {
                const batch = blps.slice(offset, offset + 100).map((name) => join(temporary, name));
                await run(converter, batch);
                state.done = Math.min(blps.length, offset + 100);
            }
            let moved = 0;
            for (const name of readdirSync(temporary)) {
                if (!/\.png$/i.test(name)) continue;
                renameSync(join(temporary, name), join(target, name));
                moved++;
            }
            log(`Готово: ${moved} PNG сохранено в ${target}.`);
            saveConfig({ iconsPath: target, clientPath: client });
            state.finished = true;
        } catch (error) {
            state.error = error.message;
            log(`Ошибка: ${error.message}`);
        } finally {
            rmSync(temporary, { recursive: true, force: true });
            state.running = false;
        }
    })();

    return iconsStatus();
}
