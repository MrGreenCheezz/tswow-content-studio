// Кривые баланса: с чем игра сравнивает предмет и существо такого уровня.
//
// Тест работает на настоящей установке из studio.config.json — эталон, собранный
// из подделанных данных, проверял бы подделку. Нет установки — проверки, которым
// она нужна, пропускаются, а не падают.
//
// Настройки при этом читаются не напрямую, а через СВОЙ временный файл: в конце
// в него записывается пустая инсталяция, и те же самые функции проверяются на
// честную деградацию. Путь к файлу настроек config.mjs вычисляет один раз при
// загрузке, поэтому STUDIO_CONFIG выставляется до первого импорта, а импорты
// здесь динамические (как в tests/refs.test.mjs).

import { strict as assert } from "node:assert";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const root = mkdtempSync(join(tmpdir(), "studio-curves-"));
const configPath = join(root, "studio.json");

/** Настоящие настройки студии — копией, чтобы правки теста не задели рабочий файл. */
function realConfig() {
    const file = join(REPO, "studio.config.json");
    try {
        return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
    } catch {
        return {};
    }
}

writeFileSync(configPath, JSON.stringify({ ...realConfig(), openBrowser: false }), "utf8");
process.env.STUDIO_CONFIG = configPath;

const { currentDataset, installPaths, loadConfig } = await import("../server/config.mjs");
const { resetDbc } = await import("../server/dbc.mjs");
const { resetSql } = await import("../server/sql.mjs");
const { resetTdb } = await import("../server/tdb.mjs");
const { creatureNorm, curvesStats, itemBudget, resetCurves } = await import("../server/curves.mjs");

const installed = existsSync(join(installPaths().root ?? "", "modules"));
const dataset = installed ? currentDataset() : undefined;
const hasRandProp = Boolean(dataset && existsSync(join(dataset.dbc, "RandPropPoints.dbc")));

// Норма существ считается один раз на весь файл: она же проверяется на повторном
// вызове, а лишний тяжёлый запрос к базе тестам ни к чему.
const norm = installed ? await creatureNorm(40) : { available: false, reason: "нет установки" };

after(() => rmSync(root, { recursive: true, force: true }));

describe("бюджет характеристик предмета", { skip: hasRandProp ? false : "нет RandPropPoints.dbc в датасете" }, () => {
    it("у эпика 80 уровня бюджет — известное число", async () => {
        const budget = await itemBudget(80, "EPIC");
        assert.equal(budget.available, true, budget.reason);
        // Эталон из RandPropPoints.dbc игры 3.3.5a: строка 80, колонка Epic, слот
        // «шлем/грудь/поножи/двуручное». Разошлось — либо датасет правит DBC, либо
        // разъехалась разметка колонок.
        assert.equal(budget.budget, 57);
        assert.equal(budget.source, "RandPropPoints.dbc");
        assert.equal(budget.slotNote, "ARMOR_MAIN");
        assert.equal(budget.qualityColumn, "Epic");
    });

    it("эпик 80 уровня заметно богаче зелёного 20", async () => {
        const epic = await itemBudget(80, "EPIC");
        const green = await itemBudget(20, "GREEN");
        assert.equal(green.available, true, green.reason);
        assert.ok(epic.budget > green.budget * 5, `эпик 80 (${epic.budget}) должен быть много больше зелёного 20 (${green.budget})`);
    });

    it("бюджет растёт с уровнем предмета", async () => {
        const levels = [20, 40, 60, 80, 100, 150, 200];
        const values = [];
        for (const level of levels) {
            const budget = await itemBudget(level, "PURPLE");
            assert.equal(budget.available, true, budget.reason);
            values.push(budget.budget);
        }
        for (let index = 1; index < values.length; index++) {
            assert.ok(values[index] > values[index - 1], `уровень ${levels[index]} (${values[index]}) должен быть дороже ${levels[index - 1]} (${values[index - 1]})`);
        }
    });

    it("бюджет растёт с качеством", async () => {
        for (const level of [20, 40, 80, 200]) {
            const [green, blue, purple] = await Promise.all([itemBudget(level, "GREEN"), itemBudget(level, "BLUE"), itemBudget(level, "PURPLE")]);
            assert.ok(green.budget < blue.budget, `на уровне ${level} зелёное (${green.budget}) должно быть беднее синего (${blue.budget})`);
            assert.ok(blue.budget < purple.budget, `на уровне ${level} синее (${blue.budget}) должно быть беднее эпического (${purple.budget})`);
        }
    });

    it("слоты идут по убыванию: доспех, украшение, оружие, дальнобойное", async () => {
        const budget = await itemBudget(80, "EPIC");
        const order = ["ARMOR_MAIN", "ARMOR_MINOR", "JEWELRY", "WEAPON_1H", "RANGED"];
        const values = order.map((key) => budget.bySlot[key]);
        for (let index = 1; index < values.length; index++) {
            assert.ok(values[index] < values[index - 1], `${order[index]} (${values[index]}) должен быть скромнее ${order[index - 1]} (${values[index - 1]})`);
        }
    });

    it("слот можно назвать именем, номером или группой", async () => {
        const byName = await itemBudget(80, "EPIC", "FINGER");
        const byNumber = await itemBudget(80, "EPIC", 11); // ItemInventoryType.FINGER
        const byGroup = await itemBudget(80, "EPIC", "JEWELRY");
        assert.equal(byName.budget, 32);
        assert.equal(byNumber.budget, byName.budget);
        assert.equal(byGroup.budget, byName.budget);
        assert.equal(byName.slotNote, "JEWELRY");
    });

    it("качество принимается и своим именем, и номером из item_template", async () => {
        const purple = await itemBudget(80, "PURPLE");
        assert.equal((await itemBudget(80, 4)).budget, purple.budget);
        assert.equal((await itemBudget(80, "epic")).budget, purple.budget);
        // У легендарного своей строки в файле нет — берётся эпическая, и это помечено.
        const orange = await itemBudget(80, "ORANGE");
        assert.equal(orange.budget, purple.budget);
        assert.equal(orange.approximate, true);
        assert.equal(purple.approximate, false);
    });

    it("несуществующий уровень предмета не роняет, а объясняет", async () => {
        for (const level of [0, -5, 9999]) {
            const budget = await itemBudget(level, "EPIC");
            assert.equal(budget.available, false, `уровень ${level} не должен иметь эталона`);
            assert.ok(budget.reason.length > 0, `для уровня ${level} нужна причина`);
        }
    });

    it("неизвестное качество даёт причину, а не мусор", async () => {
        for (const quality of ["SPARKLY", "", null, undefined, 42, {}]) {
            const budget = await itemBudget(80, quality);
            assert.equal(budget.available, false, `качество ${String(quality)} не должно давать бюджет`);
            assert.ok(budget.reason.length > 0);
            assert.equal(budget.budget, undefined, "числа при недоступности быть не должно");
        }
    });

    it("у серого и белого эталона нет вовсе", async () => {
        for (const quality of ["GRAY", "WHITE"]) {
            const budget = await itemBudget(80, quality);
            assert.equal(budget.available, false);
            assert.ok(budget.reason.length > 0);
        }
    });

    it("на первых уровнях предметов игра очков не отводит — и это не ноль в ответе", async () => {
        const budget = await itemBudget(3, "GREEN");
        assert.equal(budget.available, false, "нулевой бюджет — это отсутствие эталона, а не эталон в ноль");
        assert.ok(budget.reason.length > 0);
    });
});

describe("норма существа по уровню", { skip: norm.available ? false : `эталон существ недоступен: ${norm.reason ?? ""}` }, () => {
    it("здоровье и урон 40 уровня разложены по краям и медиане", () => {
        assert.ok(norm.sample > 0, "выборка не может быть пустой");
        for (const field of ["health", "damage"]) {
            const values = norm[field];
            assert.ok(values.min > 0, `${field}: край выборки должен быть больше нуля`);
            assert.ok(values.min < values.median, `${field}: медиана (${values.median}) должна быть выше нижнего края (${values.min})`);
            assert.ok(values.median < values.max, `${field}: медиана (${values.median}) должна быть ниже верхнего края (${values.max})`);
        }
    });

    it("«обычный» коридор лежит внутри краёв выборки", () => {
        for (const field of ["health", "damage"]) {
            const usual = norm.usual[field];
            assert.ok(usual.low >= norm[field].min && usual.high <= norm[field].max, `${field}: коридор ${usual.low}–${usual.high} должен лежать внутри ${norm[field].min}–${norm[field].max}`);
            assert.ok(usual.low <= usual.high);
        }
    });

    it("сказано, откуда взяты числа", () => {
        assert.match(norm.source, /creature_template/);
        assert.ok(["sql", "tdb"].includes(norm.origin), `непонятный источник: ${norm.origin}`);
        // База уровня нужна интерфейсу, чтобы перевести множитель формы в живые хиты.
        assert.ok(norm.base.health > 0 && norm.base.damage > 0);
    });

    it("элита сильнее обычного существа того же уровня", () => {
        const normal = norm.byRank.NORMAL;
        const elite = norm.byRank.ELITE;
        assert.ok(normal.sample > 0, "обычных существ 40 уровня в игре точно много");
        if (!elite) return; // на редких уровнях элиты может не быть — это не поломка
        assert.ok(elite.health.median > normal.health.median, `элита (${elite.health.median}) должна быть крепче обычного (${normal.health.median})`);
    });

    it("повторный вызов берёт готовое, а не считает заново", async () => {
        const before = curvesStats().computed;
        const again = await creatureNorm(40);
        assert.equal(again, norm, "должен вернуться тот же самый ответ, а не пересчитанный");
        assert.equal(curvesStats().computed, before, "тяжёлая работа не должна повторяться");
    });

    it("два одновременных запроса одного уровня считают один раз", async () => {
        const before = curvesStats().computed;
        const [left, right] = await Promise.all([creatureNorm(45), creatureNorm(45)]);
        assert.equal(left, right, "оба запроса должны получить один и тот же ответ");
        assert.ok(curvesStats().computed - before <= 1, "два запроса не должны считаться дважды");
    });

    it("бессмысленный уровень не роняет, а объясняет", async () => {
        for (const level of [0, -3, 1000, "сорок"]) {
            const answer = await creatureNorm(level);
            assert.equal(answer.available, false, `уровень ${level} не должен давать эталона`);
            assert.ok(answer.reason.length > 0);
        }
    });
});

describe("пустая инсталяция", () => {
    // Идёт последним: подменяет содержимое файла настроек на пустую инсталяцию —
    // ни DBC, ни базы, ни дампа — и проверяет, что обе кривые молчат честно.
    before(() => {
        const empty = join(root, "install");
        mkdirSync(join(empty, "modules"), { recursive: true });
        mkdirSync(join(empty, "bin", "scripts", "wow", "wotlk", "std"), { recursive: true });
        writeFileSync(configPath, JSON.stringify({ installPath: empty, dataset: "", openBrowser: false }), "utf8");
        loadConfig({ reload: true });
        resetCurves();
        resetDbc();
        resetSql();
        resetTdb();
    });

    it("бюджет предмета честно недоступен", async () => {
        const budget = await itemBudget(80, "EPIC");
        assert.equal(budget.available, false);
        assert.ok(budget.reason.length > 0, "причина должна быть заполнена");
    });

    it("норма существа честно недоступна", async () => {
        const answer = await creatureNorm(40);
        assert.equal(answer.available, false);
        assert.ok(answer.reason.length > 0, "причина должна быть заполнена");
        assert.equal(answer.health, undefined, "нулей вместо чисел быть не должно");
    });
});
