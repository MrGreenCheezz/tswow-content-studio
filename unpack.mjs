// Распаковка ассетов клиента отдельным процессом — без запуска студии.
//
//   unpack.bat            — иконки (Interface\Icons, все ~6300 штук)
//   unpack.bat ui         — текстуры интерфейса и шрифты (для дизайнера аддонов)
//   unpack.bat framexml   — исходники FrameXML (шаблоны, события, фреймы)
//   unpack.bat all        — всё подряд
//   unpack.bat icons --client="F:\WoW"   — взять другой клиент, а не из node.conf
//
// Распаковка идёт «докачкой»: уже готовые файлы пропускаются, так что прерванный
// запуск можно повторить. Студию при этом останавливать не нужно — она подхватит
// новые файлы сама (каталог иконок пересобирается по числу файлов на диске).

import { loadConfig, looksLikeInstall } from "./server/config.mjs";
import { detectClientPath, iconCatalog, iconsStatus, resetIcons, unpackIcons } from "./server/icons.mjs";
import { extractUiTextures, uiTexturesStatus } from "./server/textures.mjs";
import { extractFrameXml, frameXmlStatus } from "./server/framexml.mjs";

const MODES = ["icons", "ui", "framexml", "all"];

function parseArguments(argv) {
    const modes = [];
    let client = "";
    for (const argument of argv) {
        const match = /^--client=(.*)$/.exec(argument);
        if (match) {
            client = match[1].replace(/^"|"$/g, "");
            continue;
        }
        if (argument.startsWith("--")) continue;
        const mode = argument.toLowerCase();
        if (!MODES.includes(mode)) throw new Error(`Не знаю режим «${argument}». Доступны: ${MODES.join(", ")}.`);
        modes.push(mode);
    }
    if (modes.length === 0) modes.push("icons");
    return { modes: modes.includes("all") ? ["icons", "ui", "framexml"] : [...new Set(modes)], client };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Ждём фоновую распаковку (текстуры и FrameXML работают через опрос состояния)
 * и печатаем её сообщения по мере появления.
 */
async function follow(statusOf) {
    let printed = 0;
    let lastDone = -1;
    for (;;) {
        const status = statusOf();
        for (const line of status.log.slice(printed)) console.log(`  ${line}`);
        printed = status.log.length;
        if (status.total > 0 && status.done !== lastDone && status.done % 1000 === 0) {
            lastDone = status.done;
            console.log(`  …${status.done} из ${status.total}`);
        }
        if (!status.running) {
            if (status.error) throw new Error(status.error);
            return status;
        }
        await sleep(400);
    }
}

async function main() {
    const { modes, client: requested } = parseArguments(process.argv.slice(2));
    const config = loadConfig();
    if (!looksLikeInstall(config.installPath)) {
        throw new Error("Не найдена инсталяция tswow — укажите installPath в studio.config.json или в настройках студии.");
    }
    const client = requested || detectClientPath();
    if (!client) throw new Error("Не найден клиент игры: пропишите clientPath в studio.config.json или Default.Client в node.conf инсталяции.");

    console.log("");
    console.log("  Распаковка ассетов клиента");
    console.log(`  Инсталяция: ${config.installPath}`);
    console.log(`  Клиент:     ${client}`);
    console.log(`  Режимы:     ${modes.join(", ")}`);
    console.log("");

    for (const mode of modes) {
        if (mode === "icons") {
            console.log("· Иконки");
            await unpackIcons(client, (line) => console.log(`  ${line}`));
        } else if (mode === "ui") {
            console.log("· Текстуры интерфейса и шрифты");
            extractUiTextures(client);
            await follow(uiTexturesStatus);
        } else if (mode === "framexml") {
            console.log("· Исходники FrameXML");
            extractFrameXml(client);
            await follow(frameXmlStatus);
        }
        console.log("");
    }

    resetIcons();
    const catalog = iconCatalog();
    const withPng = catalog.filter((icon) => icon.png).length;
    const status = iconsStatus();
    console.log("  Итог:");
    console.log(`    иконок в каталоге: ${catalog.length} (с картинкой: ${withPng}, без: ${catalog.length - withPng})`);
    console.log(`    папка с PNG:       ${status.target}`);
    console.log("");
}

main().catch((error) => {
    console.error("");
    console.error(`  Ошибка: ${error.message}`);
    console.error("");
    process.exitCode = 1;
});
