// Примерочная: модель персонажа выбранной расы и пола и куски текстуры брони.
//
// Тест опирается на настоящую установку tswow и клиент из studio.config.json —
// подделывать DBC и архивы клиента значило бы проверять подделку. Нет установки
// или нет клиента — соответствующие проверки пропускаются, а не падают.
//
// Отдельная проверка «пустой инсталяции» запускается дочерним процессом: путь к
// файлу настроек config.mjs вычисляет один раз при загрузке, и подменить его
// внутри уже запущенного теста нельзя.

import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, describe, it } from "node:test";
import { STUDIO_ROOT, installPaths } from "../server/config.mjs";
import { openDbc } from "../server/dbc.mjs";
import { meshToolsReady } from "../server/m2.mjs";
import { armorComponents, characterMesh, characterRaces } from "../server/character.mjs";

const installed = existsSync(join(installPaths().root ?? "", "modules"));
const hasClient = installed && meshToolsReady();
const noInstall = installed ? false : "нет установки tswow";
const noClient = hasClient ? false : "нет клиента игры или распаковщика";

/** Десять играбельных рас WotLK — то, что обязано найтись в любом датасете 3.3.5a. */
const PLAYABLE = [1, 2, 3, 4, 5, 6, 7, 8, 10, 11];

const races = installed ? characterRaces().races : [];
/** Все двадцать сочетаний «раса × пол» — главный предмет проверки этапа. */
const looks = races.flatMap((race) => [0, 1].map((sex) => ({ race, sex })));
const sexName = (sex) => (sex === 1 ? "женщина" : "мужчина");

/**
 * Внешние виды вещей для проверки брони ищутся в самом датасете, а не задаются
 * номерами: номера у разных сборок разъезжаются, а «вещь с четырьмя кусками
 * текстуры» есть везде.
 *
 * Кандидатов берём полдюжины вразброс по всему файлу: у части записей куски
 * прописаны, а файлов под них в архивах 3.3.5a уже нет (мёртвые записи от
 * старых ассетов идут подряд в начале), и подряд идущие номера так же подряд бы
 * и не нашлись. Больше брать незачем: каждый кандидат — это запуск
 * распаковщика, а он не бесплатный.
 */
function armorSamples() {
    if (!installed) return { armors: [], weapon: 0 };
    const armors = [];
    let weapon = 0;
    try {
        const dbc = openDbc("ItemDisplayInfo");
        for (let row = 0; row < dbc.rowCount; row++) {
            let pieces = 0;
            for (let index = 0; index < 8; index++) if (dbc.string(row, "Texture", index)) pieces++;
            if (pieces >= 4) armors.push(dbc.number(row, "ID"));
            if (!weapon && pieces === 0 && dbc.string(row, "ModelName", 0)) weapon = dbc.number(row, "ID");
        }
    } catch {
        // Датасета без DBC хватит на пропуск проверок, а не на падение.
    }
    const spread = [];
    for (let step = 0; step < 6 && armors.length > 0; step++) {
        spread.push(armors[Math.floor((armors.length - 1) * (step / 5))]);
    }
    return { armors: [...new Set(spread)], weapon };
}

const samples = armorSamples();

describe("расы для примерочной", { skip: noInstall }, () => {
    it("отдаёт десять играбельных рас", () => {
        assert.deepEqual(races.map((race) => race.id), PLAYABLE, `получено: ${races.map((race) => race.id).join(", ")}`);
    });

    it("у каждой расы есть имя, папка модели и оба пола", () => {
        for (const race of races) {
            assert.ok(race.name, `у расы ${race.id} пустое имя`);
            assert.ok(race.filestring, `у расы ${race.id} пустой ClientFilestring`);
            assert.deepEqual(race.sexes, [0, 1], `у расы ${race.id} не два пола`);
        }
    });

    it("зверинец в список не попадает", () => {
        // Гоблин, врайкул и лесной тролль лежат в ChrRaces рядом с играбельными,
        // но модели рас для них клиент не собирает.
        for (const id of [9, 13, 16, 18]) {
            assert.ok(!races.some((race) => race.id === id), `раса ${id} не для игроков, а в списке есть`);
        }
    });
});

describe("текстуры персонажа", { skip: noInstall }, () => {
    it("у всех двадцати сочетаний есть текстура тела", async () => {
        const bare = [];
        for (const { race, sex } of looks) {
            const info = await characterMesh({ race: race.id, sex });
            if (!info.look?.body) bare.push(`${race.filestring} ${sexName(sex)}`);
        }
        assert.deepEqual(bare, [], `без текстуры тела осталось ${bare.length}: ${bare.join(", ")}`);
    });

    it("смена цвета кожи меняет текстуру тела", async () => {
        const first = await characterMesh({ race: 1, sex: 1, skin: 0 });
        const second = await characterMesh({ race: 1, sex: 1, skin: 3 });
        assert.ok(first.look.body, "у первого варианта должна быть кожа");
        assert.notEqual(second.look.body, first.look.body, `обе кожи вышли одинаковыми: ${first.look.body}`);
    });

    it("смена причёски меняет текстуру волос", async () => {
        const first = await characterMesh({ race: 1, sex: 1, hair: 1 });
        const second = await characterMesh({ race: 1, sex: 1, hair: 2 });
        assert.ok(first.look.hair, "у первой причёски должна быть текстура");
        assert.notEqual(second.look.hair, first.look.hair, `обе причёски вышли одинаковыми: ${first.look.hair}`);
    });

    it("смена цвета волос меняет текстуру волос", async () => {
        const first = await characterMesh({ race: 1, sex: 1, hair: 1, hairColor: 0 });
        const second = await characterMesh({ race: 1, sex: 1, hair: 1, hairColor: 4 });
        assert.ok(first.look.hair, "у первого цвета должна быть текстура");
        assert.notEqual(second.look.hair, first.look.hair, `оба цвета вышли одинаковыми: ${first.look.hair}`);
    });

    it("границы переключателей внешности не нулевые", async () => {
        const info = await characterMesh({ race: 1, sex: 1 });
        assert.ok(info.look.skins > 1, `цветов кожи у человека должно быть больше одного, получено ${info.look.skins}`);
        assert.ok(info.look.hairs > 1, `причёсок должно быть больше одной, получено ${info.look.hairs}`);
        assert.ok(info.look.hairColors > 1, `цветов волос должно быть больше одного, получено ${info.look.hairColors}`);
    });
});

describe("модель персонажа", { skip: noClient }, () => {
    for (const { race, sex } of looks) {
        it(`${race.filestring}, ${sexName(sex)}: модель разбирается`, async () => {
            const info = await characterMesh({ race: race.id, sex });
            assert.ok(info.model, `пустой путь модели, объяснение: ${info.note}`);
            assert.ok(info.mesh, `модель не разобралась, объяснение: ${info.note}`);
            const vertices = info.mesh.positions.length / 3;
            assert.ok(vertices > 500, `слишком мало вершин: ${vertices}`);
            assert.equal(info.mesh.positions.length % 3, 0);
            assert.ok(info.mesh.parts.length > 0, "подсетки должны быть");
            assert.ok(
                info.mesh.parts.every((part) => part.start + part.count <= info.mesh.indices.length),
                "подсетки не должны выходить за индексы",
            );
            // Слот тела в модели персонажа есть всегда — иначе показывать нечего.
            const body = info.mesh.textures[(info.mesh.textureTypes ?? []).indexOf(1)];
            assert.ok(body, `слот тела остался без текстуры: ${info.mesh.textures.join(", ")}`);
            assert.ok(info.scale > 0, `множитель размера должен быть положительным, получено ${info.scale}`);
        });
    }

    it("показана одна причёска, а не все сразу", async () => {
        // Модель расы несёт в себе все причёски и всю геометрию под броню; клиент
        // выбирает по одной из каждой группы, и примерочная обязана делать так же.
        const info = await characterMesh({ race: 1, sex: 1, hair: 1 });
        const groups = new Set((info.mesh.geosets ?? []).filter((id) => id > 0 && id < 100));
        assert.ok(groups.size <= 1, `причёсок показано ${groups.size}: ${[...groups].join(", ")}`);
        assert.ok(info.mesh.parts.length < 20, `частей осталось ${info.mesh.parts.length} — броня не отфильтрована`);
    });

    it("смена причёски меняет показанную геометрию", async () => {
        const first = await characterMesh({ race: 1, sex: 1, hair: 1 });
        const second = await characterMesh({ race: 1, sex: 1, hair: 2 });
        assert.notDeepEqual(second.mesh.geosets, first.mesh.geosets, "геосеты причёсок обязаны различаться");
    });
});

describe("примерочная без данных", { skip: noInstall }, () => {
    it("несуществующая раса не роняет, а объясняет", async () => {
        const info = await characterMesh({ race: 9999, sex: 0 });
        assert.equal(info.mesh, null);
        assert.ok(info.note, "должно быть объяснение человеку");
    });

    it("несуществующий пол не роняет, а объясняет", async () => {
        const info = await characterMesh({ race: 1, sex: 7 });
        assert.equal(info.mesh, null);
        assert.ok(info.note, "должно быть объяснение человеку");
    });

    it("раса не для игроков не показывается", async () => {
        const info = await characterMesh({ race: 9, sex: 0 });
        assert.equal(info.mesh, null);
        assert.ok(info.note, "должно быть объяснение человеку");
    });

    it("вызов без параметров не роняет", async () => {
        const info = await characterMesh();
        assert.equal(info.mesh, null);
        assert.ok(info.note, "должно быть объяснение человеку");
    });
});

/** Разбор кандидата запускает распаковщик — второй раз о том же не спрашиваем. */
const armorCache = new Map();
function armorOnce(id) {
    if (!armorCache.has(id)) armorCache.set(id, armorComponents(id));
    return armorCache.get(id);
}

describe("куски текстуры брони", { skip: noInstall }, () => {
    it("у настоящей брони компоненты находятся", async () => {
        assert.ok(samples.armors.length > 0, "в датасете не нашлось вещи с кусками текстуры брони");
        // Хотя бы у одной из горстки куски обязаны найтись в архивах — иначе
        // сломан либо путь, либо хвост имени файла, и вся 8Б бессмысленна.
        let found = null;
        for (const id of samples.armors) {
            const info = await armorOnce(id);
            assert.ok(info.components.length >= 4, `компонентов у #${id}: ${info.components.length}`);
            for (const component of info.components) {
                assert.ok(component.slot, "у куска должен быть слот");
                assert.ok(component.name, "у куска должно быть имя файла из DBC");
            }
            if (!found && info.available) found = { id, info };
        }
        if (!hasClient) return;
        assert.ok(found, `ни у одной из ${samples.armors.length} вещей куски не распаковались: ${samples.armors.join(", ")}`);
        const files = found.info.components.filter((component) => component.file);
        assert.ok(files.length >= 4, `у #${found.id} файлов нашлось ${files.length} из ${found.info.components.length}`);
        for (const component of files) {
            assert.match(component.file, /^Item\\TextureComponents\\/, `неожиданный путь: ${component.file}`);
            assert.match(component.file, /\.blp$/i, `неожиданный файл: ${component.file}`);
        }
    });

    it("у вещи со своей моделью кусков брони нет", async () => {
        assert.ok(samples.weapon, "в датасете не нашлось вещи со своей моделью");
        const info = await armorOnce(samples.weapon);
        assert.equal(info.available, false);
        assert.deepEqual(info.components, [], `у #${samples.weapon} не должно быть кусков брони`);
        assert.ok(info.note, "должно быть объяснение человеку");
    });

    it("несуществующий внешний вид объясняется, а не роняет", async () => {
        for (const id of [0, -1, 99999999]) {
            const info = await armorOnce(id);
            assert.equal(info.available, false);
            assert.deepEqual(info.components, []);
            assert.ok(info.note, `для номера ${id} должно быть объяснение`);
        }
    });

    it("пол влияет на выбор файла, но не на список кусков", async () => {
        // Мужской вариант уже посчитан выше — берём его из общего кэша, чтобы не
        // гонять распаковщик лишний раз.
        const male = await armorOnce(samples.armors[0]);
        const female = await armorComponents(samples.armors[0], { sex: 1 });
        assert.deepEqual(
            female.components.map((component) => component.slot),
            male.components.map((component) => component.slot),
            "набор слотов от пола зависеть не должен",
        );
    });
});

// ── Пустая инсталяция ───────────────────────────────────────────────────────

const root = mkdtempSync(join(tmpdir(), "studio-character-"));
after(() => rmSync(root, { recursive: true, force: true }));

describe("примерочная на пустой инсталяции", () => {
    it("ничего не бросает и всё объясняет", () => {
        const install = join(root, "install");
        mkdirSync(join(install, "modules"), { recursive: true });
        mkdirSync(join(install, "bin", "scripts", "wow", "wotlk", "std"), { recursive: true });
        const configPath = join(root, "studio.json");
        writeFileSync(
            configPath,
            JSON.stringify({ installPath: install, dataset: "", clientPath: "", openBrowser: false }),
            "utf8",
        );

        const module = pathToFileURL(join(STUDIO_ROOT, "server", "character.mjs")).href;
        const script = join(root, "empty.mjs");
        writeFileSync(
            script,
            [
                `import { armorComponents, characterMesh, characterRaces, resetCharacter } from ${JSON.stringify(module)};`,
                "const list = characterRaces();",
                'if (list.races.length !== 0) throw new Error("на пустой инсталяции рас быть не может");',
                'if (!list.note) throw new Error("список рас без объяснения");',
                "const mesh = await characterMesh({ race: 1, sex: 0 });",
                'if (mesh.mesh !== null) throw new Error("модели на пустой инсталяции быть не может");',
                'if (!mesh.note) throw new Error("модель без объяснения");',
                "const armor = await armorComponents(1868);",
                'if (armor.available) throw new Error("брони на пустой инсталяции быть не может");',
                'if (!armor.note) throw new Error("броня без объяснения");',
                "resetCharacter();",
                'console.log("ПУСТО");',
            ].join("\n"),
            "utf8",
        );

        const output = execFileSync(process.execPath, [script], {
            encoding: "utf8",
            windowsHide: true,
            timeout: 60000,
            env: { ...process.env, STUDIO_CONFIG: configPath },
        });
        assert.match(output, /ПУСТО/, `дочерний процесс ответил: ${output}`);
    });
});
