// Проверки студии: node --test tests/ (или npm test).
//
// Тесты намеренно опираются на настоящую установку tswow и клиент из
// studio.config.json — студия без них всё равно не работает, а подделка данных
// проверяла бы подделку. Если установка не настроена, тесты, которым она нужна,
// пропускаются, а не падают.

import { strict as assert } from "node:assert";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { STUDIO_ROOT, currentDataset, installPaths } from "../server/config.mjs";
import { emitEntity } from "../server/codegen/index.mjs";
import { KIND_RECIPES, recipeDefaults } from "../shared/recipes/index.mjs";

const installed = existsSync(join(installPaths().root ?? "", "modules"));
const catalog = installed ? (await import("../server/catalog/index.mjs")).buildCatalog() : null;

/** Черновик существа с рецептом «враждебное существо». */
function creature(extra = {}) {
    const recipe = KIND_RECIPES.creature.recipes.find((item) => item.id === "enemy");
    return {
        kind: "creature",
        recipe: "enemy",
        id: "test-mob",
        name: { ru: "Подопытный", en: "Test mob" },
        ...extra,
        params: { ...recipeDefaults(recipe), ...(extra.params ?? {}) },
    };
}

describe("перевод интерфейса", () => {
    it("английский словарь покрывает все строки", async () => {
        // Строки собираются из исходников на лету: keys.json — производный файл,
        // в репозитории его нет.
        const { collect } = await import("../tools/i18n-extract.mjs");
        const dictionary = JSON.parse(readFileSync(join(STUDIO_ROOT, "shared", "i18n", "en.json"), "utf8"));
        const missing = collect().map((entry) => entry.key).filter((key) => !(key in dictionary));
        assert.deepEqual(missing, [], `без перевода осталось ${missing.length}: ${missing.slice(0, 3).join(" | ")}`);
    });

    it("в переводах не осталось кириллицы", () => {
        const dictionary = JSON.parse(readFileSync(join(STUDIO_ROOT, "shared", "i18n", "en.json"), "utf8"));
        const cyrillic = Object.entries(dictionary).filter(([, value]) => /[А-Яа-яЁё]/.test(value));
        assert.equal(cyrillic.length, 0, `перевод по-русски у ${cyrillic.length} ключей`);
    });

    it("подстановки {1}, {2} совпадают с оригиналом", () => {
        const dictionary = JSON.parse(readFileSync(join(STUDIO_ROOT, "shared", "i18n", "en.json"), "utf8"));
        const holes = (text) => [...String(text).matchAll(/\{(\d+)\}/g)].map((match) => match[1]).sort().join(",");
        const broken = Object.entries(dictionary).filter(([key, value]) => holes(key) !== holes(value));
        assert.deepEqual(broken.map(([key]) => key), [], `подстановки разошлись у ${broken.length} ключей`);
    });
});

describe("кодогенератор", { skip: installed ? false : "нет установки tswow" }, () => {
    it("обычная запись создаётся через create", () => {
        const { code } = emitEntity(creature(), catalog, "test");
        assert.match(code, /std\.CreatureTemplates\.create\(MODULE, "test-mob"\)/);
        assert.match(code, /\.Level\.set\(/, "поля рецепта должны печататься");
    });

    it("явная модель заменяет модели существа-основы", () => {
        const { code } = emitEntity(creature({ parent: 1234, model: 9876 }), catalog, "test");
        assert.match(code, /std\.CreatureTemplates\.create\(MODULE, "test-mob", 1234\)/);
        const clear = code.indexOf(".Models.clearAll();");
        const add = code.indexOf(".Models.addIds(9876);");
        assert.ok(clear >= 0, `при явной модели нужно очистить скопированные модели основы:\n${code}`);
        assert.ok(add > clear, `явную модель нужно добавить после очистки моделей основы:\n${code}`);
    });

    it("без явной модели сохраняется наследование модели основы", () => {
        const { code, warnings } = emitEntity(creature({ parent: 1234, model: 0 }), catalog, "test");
        assert.match(code, /std\.CreatureTemplates\.create\(MODULE, "test-mob", 1234\)/);
        assert.doesNotMatch(code, /\.Models\.(?:clearAll|addIds)\(/);
        assert.doesNotMatch(warnings.join(" | "), /не выбран внешний вид/);
    });

    it("правка игровой записи грузится через load", () => {
        const { code } = emitEntity(creature({ mode: "modify", target: 448 }), catalog, "test");
        assert.match(code, /std\.CreatureTemplates\.load\(448\)/);
        assert.doesNotMatch(code, /create\(MODULE/);
    });

    it("правка печатает только тронутые поля", () => {
        const untouched = emitEntity(creature({ mode: "modify", target: 448 }), catalog, "test").code;
        const setters = untouched.split("\n").filter((line) => line.includes(".set("));
        assert.deepEqual(setters, [], `лишние строки: ${setters.join(" | ")}`);

        const changed = emitEntity(creature({ mode: "modify", target: 448, params: { levelMin: 60, levelMax: 60 } }), catalog, "test").code;
        const changedSetters = changed.split("\n").filter((line) => line.includes(".set("));
        assert.equal(changedSetters.length, 1, `ожидалась одна правка, получено: ${changedSetters.join(" | ")}`);
        assert.match(changedSetters[0], /Level\.set\(60, 60\)/);
    });

    it("название в игре меняется только по галочке", () => {
        const quiet = emitEntity(creature({ mode: "modify", target: 448 }), catalog, "test").code;
        assert.doesNotMatch(quiet, /Name\.ruRU\.set/);
        const renamed = emitEntity(creature({ mode: "modify", target: 448, renameInGame: true }), catalog, "test").code;
        assert.match(renamed, /Name\.ruRU\.set\("Подопытный"\)/);
    });

    it("правка не ломает ни один рецепт любого раздела", () => {
        // Признак правки нельзя класть в ir.mode: у разделов «Мир», «Профессии» и
        // «Классы» там лежит вариант рецепта, и подмена роняла генератор.
        const broken = [];
        for (const [kind, group] of Object.entries(KIND_RECIPES)) {
            for (const recipe of group.recipes) {
                const entity = {
                    kind,
                    recipe: recipe.id,
                    id: `probe-${kind}-${recipe.id}`,
                    name: { ru: "Проверка", en: "Probe" },
                    mode: "modify",
                    target: 100,
                    params: recipeDefaults(recipe),
                };
                let result;
                try {
                    result = emitEntity(entity, catalog, "test");
                } catch (error) {
                    broken.push(`${kind}/${recipe.id}: падение — ${error.message}`);
                    continue;
                }
                // Либо запись правится через load(100), либо рецепт честно предупреждает.
                const edits = result.code.includes(".load(100)");
                const warned = result.warnings.some((text) => text.includes("не через load"));
                if (!edits && !warned) broken.push(`${kind}/${recipe.id}: ни правки, ни предупреждения`);
            }
        }
        assert.deepEqual(broken, [], broken.join("\n"));
    });

    it("все рецепты всех разделов собираются без ошибок", () => {
        const failed = [];
        for (const [kind, group] of Object.entries(KIND_RECIPES)) {
            for (const recipe of group.recipes) {
                const entity = { kind, recipe: recipe.id, id: `probe-${kind}-${recipe.id}`, name: { ru: "Проверка", en: "Probe" }, params: recipeDefaults(recipe) };
                try {
                    emitEntity(entity, catalog, "test");
                } catch (error) {
                    failed.push(`${kind}/${recipe.id}: ${error.message}`);
                }
            }
        }
        assert.deepEqual(failed, [], failed.join("\n"));
    });
});

describe("исходники интерфейса", { skip: installed ? false : "нет установки tswow" }, () => {
    it("берутся из датасета, когда tswow их уже распаковал", async () => {
        const { frameXmlRoot, frameXmlStatus } = await import("../server/framexml.mjs");
        const dataset = currentDataset();
        const fromTswow = dataset && existsSync(join(dataset.path, "luaxml_source", "Interface"));
        if (!fromTswow) {
            assert.equal(frameXmlStatus().fromDataset, false, "без luaxml_source остаётся свой кэш");
            return;
        }
        assert.equal(frameXmlRoot(), join(dataset.path, "luaxml_source"));
        assert.equal(frameXmlStatus().fromDataset, true);
    });

    it("каталог помнит, из какой папки собран", async () => {
        const { frameXmlRoot } = await import("../server/framexml.mjs");
        const file = join(STUDIO_ROOT, "cache", "framexml", "catalog.json");
        if (!existsSync(file)) return;
        const catalog = JSON.parse(readFileSync(file, "utf8"));
        assert.equal(catalog.source, frameXmlRoot(), "иначе после смены датасета остался бы чужой каталог");
    });
});

describe("окна клиента в редакторе штатного интерфейса", () => {
    // Зашитый список покрывает три десятка привычных окон, остальные две с половиной
    // сотни человек добавляет сам, и его выбор хранится в самом черновике.
    const draft = (frames) => ({ mode: "blizzard", frames, tweaks: [] });

    it("добавленное окно встаёт рядом с зашитыми", async () => {
        const { BLIZZARD_FRAMES, blizzardFramesOf } = await import("../shared/ui-model.mjs");
        const frames = blizzardFramesOf(draft([{ name: "MerchantFrame", label: "Торговец", size: [384, 512] }]));
        assert.equal(frames.length, BLIZZARD_FRAMES.length + 1);
        const added = frames.find((frame) => frame.name === "MerchantFrame");
        assert.equal(added.label, "Торговец");
        assert.equal(added.custom, true, "добавленное окно должно отличаться от зашитого");
        assert.ok(added.raw, "форма правит исходную запись, а не её копию");
    });

    it("экран и мир добавить нельзя, дубли отбрасываются", async () => {
        const { BLIZZARD_FRAMES, blizzardFramesOf } = await import("../shared/ui-model.mjs");
        const frames = blizzardFramesOf(draft([{ name: "UIParent" }, { name: "WorldFrame" }, { name: "PlayerFrame" }]));
        assert.equal(frames.length, BLIZZARD_FRAMES.length, "ни одно из трёх окон добавляться не должно");
    });

    it("правки окна из подгружаемого аддона ждут его загрузки", async () => {
        const { previewAddon } = await import("../server/addon.mjs");
        const entity = {
            kind: "addon",
            id: "ui-tweaks",
            name: { ru: "Правки" },
            params: {
                mode: "blizzard",
                frames: [{ name: "AchievementFrame", label: "Достижения", size: [768, 500], addon: "Blizzard_AchievementUI" }],
                tweaks: [{ name: "AchievementFrame", move: true, point: "CENTER", x: 0, y: 0, scale: 1, alpha: 1, elements: {} }],
            },
        };
        const { code } = previewAddon(entity, "test-module");
        assert.match(code, /RegisterEvent\("ADDON_LOADED"\)/, "без этого правка молча не применится");
        assert.match(code, /_G\["AchievementFrame"\]/);
    });

    it("окну из FrameXML лишнее событие не нужно", async () => {
        const { previewAddon } = await import("../server/addon.mjs");
        const entity = {
            kind: "addon",
            id: "ui-tweaks",
            name: { ru: "Правки" },
            params: {
                mode: "blizzard",
                frames: [{ name: "MerchantFrame", label: "Торговец", size: [384, 512], addon: "" }],
                tweaks: [{ name: "MerchantFrame", move: true, point: "TOPLEFT", x: 10, y: -10, scale: 1, alpha: 1, elements: {} }],
            },
        };
        const { code } = previewAddon(entity, "test-module");
        assert.doesNotMatch(code, /ADDON_LOADED/);
    });
});

describe("копирование виджетов в дизайнере", () => {
    const row = () => ({
        id: "list-row-1",
        type: "Frame",
        anchor: { point: "TOPLEFT", relativeTo: "parent" },
        children: [
            { id: "icon-1", type: "Texture", anchor: { relativeTo: "list-row-1" }, children: [] },
            { id: "label-1", type: "Text", anchor: { relativeTo: "icon-1" }, children: [] },
        ],
    });

    it("копия цепляется за свои части, а не за оригинал", async () => {
        const { renameBranchIds } = await import("../shared/ui-model.mjs");
        const copy = row();
        renameBranchIds(copy, new Set(["list-row-1", "icon-1", "label-1"]));
        assert.notEqual(copy.id, "list-row-1", "у копии должен быть свой id");
        assert.equal(copy.children[0].anchor.relativeTo, copy.id, "иконка держится за копию строки");
        assert.equal(copy.children[1].anchor.relativeTo, copy.children[0].id, "подпись — за копию иконки");
        assert.equal(copy.anchor.relativeTo, "parent", "опора за пределами ветки остаётся как была");
    });

    it("узлам с одинаковой основой достаются разные id", async () => {
        const { renameBranchIds } = await import("../shared/ui-model.mjs");
        const branch = {
            id: "row",
            type: "Frame",
            anchor: { relativeTo: "parent" },
            children: [
                { id: "text", type: "Text", anchor: { relativeTo: "row" }, children: [] },
                { id: "text-2", type: "Text", anchor: { relativeTo: "row" }, children: [] },
            ],
        };
        renameBranchIds(branch, new Set(["row", "text", "text-2"]));
        const ids = [branch.id, ...branch.children.map((child) => child.id)];
        assert.equal(new Set(ids).size, ids.length, `id должны быть разными: ${ids.join(", ")}`);
    });
});

describe("переименование экрана интерфейса", () => {
    // Имя окна и идентификатор записи — разные вещи: первое даёт имя файлу
    // generated/ui/<Имя>.ts и функции create<Имя>, второе — файлу логики <id>.logic.ts.
    // Пока их путали, любое переименование оставляло файл логики со ссылкой на
    // несуществующий модуль, и аддон переставал собираться целиком.
    const draft = (id, previousId, name) => ({
        kind: "addon",
        id,
        previousId,
        params: { screen: { id: "root", type: "Frame", ...(name ? { name } : {}) } },
    });
    const onDisk = (name) => ({ kind: "addon", params: { screen: { id: "root", type: "Frame", name } } });

    it("заводское имя окна едет за идентификатором", async () => {
        const { prepareAddonRename } = await import("../server/addon.mjs");
        const result = prepareAddonRename(draft("trader-panel", "my-window"), onDisk("MyWindow"));
        assert.equal(result.oldName, "MyWindow");
        assert.equal(result.newName, "TraderPanel");
        assert.equal(result.entity.params.screen.name, "TraderPanel", "имя должно попасть в сохраняемую запись");
    });

    it("своё имя окна переименование записи не трогает", async () => {
        const { prepareAddonRename } = await import("../server/addon.mjs");
        const result = prepareAddonRename(draft("trader-panel", "my-window", "ShopWindow"), onDisk("ShopWindow"));
        assert.equal(result.newName, "", "менять нечего — имя окна осталось прежним");
        assert.equal(result.entity.params.screen.name, "ShopWindow");
    });

    it("смена одного имени окна тоже требует правки логики", async () => {
        const { prepareAddonRename } = await import("../server/addon.mjs");
        const result = prepareAddonRename(draft("my-window", "my-window", "ShopWindow"), onDisk("MyWindow"));
        assert.equal(result.oldName, "MyWindow");
        assert.equal(result.newName, "ShopWindow");
    });

    it("правки штатных окон это не касается", async () => {
        const { prepareAddonRename } = await import("../server/addon.mjs");
        const tweak = { kind: "addon", id: "new-id", previousId: "old-id", params: { mode: "blizzard", tweaks: [] } };
        assert.equal(prepareAddonRename(tweak, null).newName, "", "у правок штатного интерфейса файла логики нет");
    });

    it("файл логики перенацеливается на новое имя экрана", async () => {
        const { retargetLogicSource } = await import("../server/addon.mjs");
        const text = 'import { createMyWindow } from "./generated/ui/MyWindow";\nexport const myWindow = createMyWindow({});';
        const moved = retargetLogicSource(text, "MyWindow", "TraderPanel");
        assert.match(moved, /generated\/ui\/TraderPanel"/, "импорт должен указывать на новый файл");
        assert.match(moved, /createTraderPanel\(/, "вызов create тоже переезжает");
        assert.equal(retargetLogicSource(text, "MyWindow", "MyWindow"), text, "равные имена — файл не трогаем вовсе");
    });
});

describe("направление взгляда на карте", () => {
    // Границы Элвиннского леса из WorldMapArea: у зон они убывают (LocLeft больше
    // LocRight, LocTop больше LocBottom) — на этом и держится разворот осей.
    const ELWYNN = { left: 1535.4166, right: -1935.4166, top: -7939.583, bottom: -10254.166 };
    const degrees = (radians) => Math.round((radians * 180) / Math.PI);

    it("стороны света совпадают с картой", async () => {
        const { orientationFromFractions } = await import("../shared/worldmap-math.mjs");
        assert.equal(degrees(orientationFromFractions(ELWYNN, 0, -0.1)), 0, "вверх по карте — север");
        assert.equal(degrees(orientationFromFractions(ELWYNN, -0.1, 0)), 90, "влево — запад");
        assert.equal(degrees(orientationFromFractions(ELWYNN, 0, 0.1)), 180, "вниз — юг");
        assert.equal(degrees(orientationFromFractions(ELWYNN, 0.1, 0)), 270, "вправо — восток");
    });

    it("стрелка показывает тот угол, из которого её посчитали", async () => {
        const { fractionsFromOrientation, orientationFromFractions } = await import("../shared/worldmap-math.mjs");
        for (const orientation of [0, 0.5, 1.5708, 3, 4.712, 6]) {
            const { fdx, fdy } = fractionsFromOrientation(ELWYNN, orientation);
            const back = orientationFromFractions(ELWYNN, fdx, fdy);
            assert.ok(Math.abs(back - orientation) < 1e-6, `${orientation} → ${back}`);
        }
    });
});

/** Карты высот собираются отдельной командой tswow, и в свежей установке их может не быть. */
const maps = installed ? currentDataset()?.path : null;
const hasMaps = Boolean(maps && existsSync(join(maps, "maps")));

describe("высота точки на карте", { skip: hasMaps ? false : "в датасете нет карт высот" }, () => {
    // Эталон — стартовые точки рас из ядра: их высоту сервер берёт из тех же
    // файлов, так что расхождение означает ошибку разбора, а не другую версию
    // клиента. Взяты только точки под открытым небом: у нежити и рыцаря смерти
    // стартовое место лежит внутри построек, а построек рельеф не знает.
    const POINTS = [
        ["Штормград", 0, -8949.95, -132.493, 83.5312],
        ["Ледяные Пики", 0, -6240.32, 331.033, 382.758],
        ["Дуротар", 1, -618.518, -4251.67, 38.718],
        ["Мулгор", 1, -2917.58, -257.98, 52.9968],
        ["Тельдрассил", 1, 10311.3, 832.463, 1326.41],
        ["Луносвет", 530, 10349.6, -6357.29, 33.4026],
    ];

    it("совпадает со стартовыми точками рас", async () => {
        const { groundAt } = await import("../server/terrain.mjs");
        for (const [name, map, x, y, expected] of POINTS) {
            const { z } = groundAt(map, x, y);
            assert.ok(z !== null, `${name}: высота не прочиталась`);
            assert.ok(Math.abs(z - expected) < 0.1, `${name}: получено ${z} вместо ${expected}`);
        }
    });

    it("за краем мира высоты нет", async () => {
        const { groundAt } = await import("../server/terrain.mjs");
        const point = groundAt(0, 1e6, 1e6);
        assert.equal(point.z, null);
        assert.equal(point.reason, "no-tile");
    });

    it("под водой видно её поверхность", async () => {
        // Море у берегов Дуротара: дно на два десятка ярдов ниже поверхности.
        const { groundAt } = await import("../server/terrain.mjs");
        const point = groundAt(1, -1400, -4950);
        assert.ok(point.liquid, "жидкость в озере должна найтись");
        assert.ok(point.liquid.level > point.z, `поверхность ${point.liquid.level} должна быть выше дна ${point.z}`);
    });
});

describe("модели клиента", { skip: installed ? false : "нет установки tswow" }, () => {
    it("модель существа читается и кэшируется", async () => {
        const { modelMesh } = await import("../server/m2.mjs");
        const { meshCacheInfo } = await import("../server/meshcache.mjs");
        const mesh = await modelMesh("Creature/DRUIDCAT/DruidCat.mdx");
        if (!mesh) {
            assert.ok(true, "клиент недоступен — пропускаем");
            return;
        }
        assert.ok(mesh.positions.length > 0, "вершины должны быть");
        assert.equal(mesh.positions.length % 3, 0);
        const vertices = mesh.positions.length / 3;
        assert.ok(mesh.indices.every((index) => index < vertices), "индексы не должны выходить за вершины");
        assert.ok(mesh.parts.every((part) => part.start + part.count <= mesh.indices.length), "подсетки не должны выходить за индексы");
        assert.ok(meshCacheInfo().models > 0, "разобранное должно попасть в кэш");
    });

    it("у существа на модели расы есть текстура тела", async () => {
        const { modelMeshInfo } = await import("../server/models.mjs");
        // 24365 — npc на модели эльфа крови: тело у таких склеено клиентом заранее.
        const info = await modelMeshInfo("creature", 24365);
        if (!info.mesh) {
            assert.ok(true, "клиент недоступен — пропускаем");
            return;
        }
        const body = info.mesh.textures[(info.mesh.textureTypes ?? []).indexOf(1)];
        assert.ok(body, "слот тела должен получить текстуру");
        assert.match(body, /BakedNpcTextures/i, `тело должно браться из готовой склейки, получено: ${body}`);
    });

    it("шкуры существа раздаются по типу слота, а не по порядку", async () => {
        const { modelMeshInfo } = await import("../server/models.mjs");
        // У лютоволка (73) слоты идут 12 и 11 — «по порядку» шкуры менялись местами.
        const info = await modelMeshInfo("creature", 73);
        if (!info.mesh) {
            assert.ok(true, "клиент недоступен — пропускаем");
            return;
        }
        const types = info.mesh.textureTypes ?? [];
        const first = info.mesh.textures[types.indexOf(11)] ?? "";
        const second = info.mesh.textures[types.indexOf(12)] ?? "";
        assert.match(first, /DireWolfSkinDarkBlack\.blp$/i, `слот 11 = первая шкура, получено: ${first}`);
        assert.match(second, /Alpha\.blp$/i, `слот 12 = вторая шкура, получено: ${second}`);
    });

    it("постройка .wmo читается", async () => {
        const { wmoMesh } = await import("../server/wmo.mjs");
        const mesh = wmoMesh("world/wmo/northrend/buildings/human/gate/nd_human_gate_closedd.wmo");
        if (!mesh) {
            assert.ok(true, "клиент недоступен — пропускаем");
            return;
        }
        const vertices = mesh.positions.length / 3;
        assert.ok(vertices > 100, `слишком мало вершин: ${vertices}`);
        assert.ok(mesh.indices.every((index) => index < vertices), "индексы не должны выходить за вершины");
        assert.ok(mesh.textures.some(Boolean), "у постройки должны найтись текстуры");
    });
});
