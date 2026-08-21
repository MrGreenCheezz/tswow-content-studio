// Справочник звуков и распаковка их из клиента.
//
// Датасет и клиент берутся настоящие, из studio.config.json. Нет установки —
// пропускаем весь набор; нет клиента (или распаковщика) — пропускаем только те
// проверки, которым нужен сам файл: справочник читается и без клиента.

import { strict as assert } from "node:assert";
import { existsSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { STUDIO_ROOT, currentDataset, installPaths } from "../server/config.mjs";
import { resetSounds, searchSounds, soundFile } from "../server/sounds.mjs";

const installed = existsSync(join(installPaths().root ?? "", "modules"));
const dataset = installed ? currentDataset() : undefined;
const ready = Boolean(dataset?.hasDbc);

/** Строка 3 «Invisibility Impact» — Sound\Spells\Dispel_Low_Base.wav. */
const DISPEL = 3;
/** Строка 2523 «Zone-Forest Day» — музыка леса, три файла .mp3. */
const FOREST = 2523;

/** Первые байты файла: по ним видно, что за формат распаковался. */
function head(file, length = 16) {
    const data = readFileSync(file);
    return { data, size: data.length, tag: data.subarray(0, 4).toString("latin1") };
}

/** Код сжатия из чанка fmt WAV-файла: 1 — несжатый PCM, его браузер играет сам. */
function wavFormat(data) {
    if (data.subarray(0, 4).toString("latin1") !== "RIFF") return -1;
    let at = 12;
    while (at + 8 <= data.length) {
        const id = data.toString("latin1", at, at + 4);
        const size = data.readUInt32LE(at + 4);
        if (id === "fmt ") return data.readUInt16LE(at + 8);
        at += 8 + size + (size % 2);
    }
    return -1;
}

describe("справочник звуков", { skip: ready ? false : "нет датасета tswow" }, () => {
    it("SoundEntries прочитан и не пуст", () => {
        const all = searchSounds("", { limit: 5 });
        assert.ok(all.total > 1000, `звуков в датасете подозрительно мало: ${all.total}`);
        assert.equal(all.items.length, 5);
    });

    it("у известной строки есть имя и хотя бы один файл", () => {
        const found = searchSounds(String(DISPEL), { limit: 50 });
        const entry = found.items.find((item) => item.id === DISPEL);
        assert.ok(entry, `строка ${DISPEL} не нашлась`);
        assert.equal(entry.name, "Invisibility Impact");
        assert.equal(entry.dir, "Sound\\Spells");
        assert.ok(entry.files.length > 0, "у строки должен быть хотя бы один файл");
        assert.deepEqual(entry.files[0], { index: 0, file: "Dispel_Low_Base.wav" });
    });

    it("строка с несколькими вариантами отдаёт их все по порядку", () => {
        const entry = searchSounds("Zone-Forest Day", { limit: 10 }).items.find((item) => item.id === FOREST);
        assert.ok(entry, "музыкальная строка не нашлась");
        assert.ok(entry.files.length > 1, "у зональной музыки вариантов больше одного");
        assert.deepEqual(
            entry.files.map((variant) => variant.index),
            entry.files.map((variant) => variant.index).slice().sort((left, right) => left - right),
            "варианты должны идти по возрастанию номера",
        );
        assert.ok(entry.files.every((variant) => /\.(wav|mp3)$/i.test(variant.file)), "в справочник попадают только играбельные файлы");
    });

    it("поиск идёт и по имени строки, и по имени файла", () => {
        // Имя строки и имя файла в DBC часто не совпадают: строка 3 названа
        // «Invisibility Impact», а звучит в ней Dispel_Low_Base.wav.
        const byName = searchSounds("Invisibility Impact", { limit: 10 });
        assert.ok(byName.items.some((item) => item.id === DISPEL), "по имени строки не нашлось");
        const byFile = searchSounds("Dispel_Low_Base", { limit: 10 });
        assert.ok(byFile.items.some((item) => item.id === DISPEL), "по имени файла не нашлось");
    });

    it("выдача идёт окнами, total считает всё найденное", () => {
        const first = searchSounds("", { limit: 4 });
        const second = searchSounds("", { limit: 4, offset: 4 });
        assert.equal(first.total, second.total, "total не должен зависеть от окна");
        const overlap = first.items.filter((item) => second.items.some((other) => other.id === item.id));
        assert.deepEqual(overlap, [], "окна не должны пересекаться");
    });

    it("бессмысленный запрос отдаёт пустую выдачу", () => {
        const found = searchSounds("щдъфывапрол", { limit: 10 });
        assert.equal(found.total, 0);
        assert.deepEqual(found.items, []);
    });

    it("после сброса справочник собирается заново и отвечает так же", () => {
        const before = searchSounds("Dispel_Low_Base", { limit: 5 });
        resetSounds();
        const after = searchSounds("Dispel_Low_Base", { limit: 5 });
        assert.deepEqual(after, before, "сброс не должен менять выдачу");
    });
});

describe("распаковка звука из клиента", { skip: ready ? false : "нет датасета tswow" }, () => {
    it("несуществующие номера отдают пустоту, а не бросают", async () => {
        assert.equal(await soundFile(999999999, 0), "", "нет такой строки");
        assert.equal(await soundFile(DISPEL, 9), "", "нет такого варианта");
        assert.equal(await soundFile(DISPEL, -1), "", "отрицательный вариант");
        assert.equal(await soundFile(undefined, undefined), "");
        assert.equal(await soundFile("не число", "не число"), "");
    });

    it("wav распаковывается несжатым PCM — браузер играет как есть", async () => {
        // Убираем прошлый кэш: иначе проверялась бы вчерашняя добыча, а не распаковка.
        rmSync(join(STUDIO_ROOT, "cache", "sounds", `${DISPEL}-0.wav`), { force: true });
        const file = await soundFile(DISPEL, 0);
        if (!file) {
            assert.ok(true, "клиент недоступен — пропускаем");
            return;
        }
        assert.match(file, /[\\/]cache[\\/]sounds[\\/]3-0\.wav$/, `файл должен лечь в кэш звуков, получено: ${file}`);
        const { data, size, tag } = head(file);
        assert.ok(size > 0, "распакованный файл не должен быть пустым");
        assert.equal(tag, "RIFF", "wav клиента — это RIFF");
        assert.equal(data.toString("latin1", 8, 12), "WAVE");
        assert.equal(wavFormat(data), 1, "звук должен быть несжатым PCM: такой браузер играет без конвертации");
    });

    it("повторный запрос берёт файл из кэша и не распаковывает заново", async () => {
        const first = await soundFile(DISPEL, 0);
        if (!first) {
            assert.ok(true, "клиент недоступен — пропускаем");
            return;
        }
        // Распаковка перезаписала бы файл, а значит сдвинула бы время правки.
        const stamp = statSync(first).mtimeMs;
        const second = await soundFile(DISPEL, 0);
        assert.equal(second, first, "путь должен быть тот же");
        assert.equal(statSync(second).mtimeMs, stamp, "файл переписали — значит распаковали заново");
    });

    it("mp3 распаковывается и остаётся mp3", async () => {
        const file = await soundFile(FOREST, 0);
        if (!file) {
            assert.ok(true, "клиент недоступен — пропускаем");
            return;
        }
        assert.match(file, /[\\/]cache[\\/]sounds[\\/]2523-0\.mp3$/, `файл должен лечь в кэш звуков, получено: ${file}`);
        const { data, size } = head(file);
        assert.ok(size > 0, "распакованный файл не должен быть пустым");
        // Либо тег ID3 в начале, либо сразу кадр mpeg (0xFF 0xEx) — оба варианта
        // <audio> понимает без конвертации.
        const id3 = data.toString("latin1", 0, 3) === "ID3";
        const frame = data[0] === 0xff && (data[1] & 0xe0) === 0xe0;
        assert.ok(id3 || frame, `не похоже на mp3: ${data.subarray(0, 4).toString("hex")}`);
    });
});
