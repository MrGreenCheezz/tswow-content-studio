// Настройки студии: подменяемый файл конфигурации.
//
// Проверка идёт в отдельном процессе намеренно. Путь к файлу настроек вычисляется
// один раз при импорте модуля, а сам конфиг кэшируется — подменить переменную
// окружения внутри уже запущенного теста было бы проверкой кэша, а не поведения.

import { strict as assert } from "node:assert";
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { after, describe, it } from "node:test";
import { STUDIO_ROOT } from "../server/config.mjs";

const run = promisify(execFile);
const temporary = mkdtempSync(join(tmpdir(), "studio-config-"));

after(() => rmSync(temporary, { recursive: true, force: true }));

/** Прочитать поле конфига в отдельном процессе с заданным STUDIO_CONFIG. */
async function readField(configPath, field) {
    const script = `import("./server/config.mjs").then((m) => console.log(String(m.loadConfig().${field})));`;
    const { stdout } = await run(process.execPath, ["--input-type=module", "-e", script], {
        cwd: STUDIO_ROOT,
        env: { ...process.env, STUDIO_CONFIG: configPath },
    });
    return stdout.trim();
}

describe("настройки студии", () => {
    it("STUDIO_CONFIG подменяет файл настроек", async () => {
        const file = join(temporary, "custom.json");
        writeFileSync(file, JSON.stringify({ port: 34567, lang: "en" }), "utf8");
        assert.equal(await readField(file, "port"), "34567");
        assert.equal(await readField(file, "lang"), "en");
    });

    it("несуществующий файл настроек не роняет студию", async () => {
        const missing = join(temporary, "нет-такого.json");
        // Порт должен стать значением по умолчанию, а не сломаться.
        assert.equal(await readField(missing, "port"), "8787");
    });

    it("испорченный файл настроек не роняет студию", async () => {
        const broken = join(temporary, "broken.json");
        writeFileSync(broken, "{ это не json", "utf8");
        assert.equal(await readField(broken, "port"), "8787");
    });
});
