// Связи между записями модуля и защищённое удаление.
//
// Тест работает на временной «инсталяции» — пустой папке с modules/ и bin/scripts/…,
// которой хватает, чтобы студия признала её своей. Настоящая установка тут не нужна
// и трогать её нельзя: тест создаёт и удаляет записи.
//
// STUDIO_CONFIG выставляется до первого импорта серверных модулей, поэтому импорты
// здесь динамические: путь к файлу настроек вычисляется один раз при загрузке
// config.mjs, и статический импорт успел бы прочитать настоящий.

import { strict as assert } from "node:assert";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";

const root = mkdtempSync(join(tmpdir(), "studio-refs-"));
const install = join(root, "install");
mkdirSync(join(install, "modules"), { recursive: true });
mkdirSync(join(install, "bin", "scripts", "wow", "wotlk", "std"), { recursive: true });

const configPath = join(root, "studio.json");
writeFileSync(configPath, JSON.stringify({ installPath: install, dataset: "", openBrowser: false }), "utf8");
process.env.STUDIO_CONFIG = configPath;

const { createModule, listEntities, readEntity, saveEntity } = await import("../server/project.mjs");
const { dependentsOf, stripRefs } = await import("../server/refs.mjs");
const { startTestServer } = await import("./helpers/server.mjs");

const MODULE = "testmod";
createModule(MODULE, { description: "модуль для проверки связей" });

const wolf = {
    kind: "creature",
    recipe: "enemy",
    id: "wolf",
    name: { ru: "Лесной волк", en: "Forest wolf" },
    params: { levelMin: 5, levelMax: 6, loot: [] },
    enabled: true,
};

/** Квест, у которого цель — тот самый волк, а награда — предмет этого же модуля. */
const quest = {
    kind: "quest",
    recipe: "kill",
    id: "wolf-pelts",
    name: { ru: "Волчьи шкуры", en: "Wolf pelts" },
    params: {
        targets: [{ creature: { local: "creature", id: "wolf" }, count: 8 }],
        rewardItems: [{ item: { local: "item", id: "pelt" }, count: 1 }],
    },
    enabled: true,
};

/** Торговец, который продаёт шкуру — вторая ссылка, но уже на предмет. */
const vendor = {
    kind: "creature",
    recipe: "vendor",
    id: "trader",
    name: { ru: "Скупщик", en: "Trader" },
    params: { goods: [{ item: { local: "item", id: "pelt" }, maxCount: 0 }] },
    enabled: true,
};

// Первое сохранение возвращает запись уже с полем updated. Второе обязано идти
// именно от неё: без updated студия считает запись новой и заводит «wolf-2»
// вместо перезаписи — так она защищает чужие файлы от совпавших идентификаторов.
const savedWolf = saveEntity(MODULE, wolf);
// Перезапись заводит версию в истории — её удаление вместе с записью тоже проверяем.
saveEntity(MODULE, { ...savedWolf, params: { ...savedWolf.params, levelMax: 7 } });
saveEntity(MODULE, quest);
saveEntity(MODULE, vendor);

after(() => rmSync(root, { recursive: true, force: true }));

describe("связи записей модуля", () => {
    it("находит того, кто ссылается на запись", () => {
        const found = dependentsOf(MODULE, "creature", "wolf");
        assert.equal(found.length, 1, "на волка ссылается только квест");
        assert.equal(found[0].kind, "quest");
        assert.equal(found[0].id, "wolf-pelts");
        assert.equal(found[0].label, "Волчьи шкуры");
        assert.match(found[0].path, /^params\.targets\[0\]\.creature$/, `путь до поля: ${found[0].path}`);
    });

    it("находит все ссылки на одну запись из разных мест", () => {
        const found = dependentsOf(MODULE, "item", "pelt");
        assert.equal(found.length, 2, "шкуру просят и квест, и торговец");
        assert.deepEqual(found.map((item) => item.kind).sort(), ["creature", "quest"]);
    });

    it("запись без зависимых даёт пустой список", () => {
        assert.deepEqual(dependentsOf(MODULE, "creature", "trader"), []);
    });

    it("ссылка записи на саму себя зависимостью не считается", () => {
        saveEntity(MODULE, {
            kind: "creature",
            recipe: "enemy",
            id: "selfish",
            name: { ru: "Сам на себя", en: "" },
            params: { parent: { local: "creature", id: "selfish" } },
            enabled: true,
        });
        assert.deepEqual(dependentsOf(MODULE, "creature", "selfish"), []);
    });

    it("неизвестный вид записи не роняет поиск", () => {
        assert.deepEqual(dependentsOf(MODULE, "такого-вида-нет", "wolf"), []);
    });

    it("stripRefs обнуляет только нужные ссылки", () => {
        const { entity, replaced } = stripRefs(quest, "creature", "wolf");
        assert.equal(replaced, 1);
        assert.equal(entity.params.targets[0].creature, 0, "ссылка на волка обнулена");
        assert.equal(entity.params.targets[0].count, 8, "остальные настройки строки целы");
        assert.deepEqual(entity.params.rewardItems[0].item, { local: "item", id: "pelt" }, "чужая ссылка не тронута");
        // Исходник не должен пострадать: функция обязана возвращать копию.
        assert.deepEqual(quest.params.targets[0].creature, { local: "creature", id: "wolf" });
    });
});

describe("удаление записи со ссылками", () => {
    it("без согласия не удаляет и объясняет, кто мешает", async () => {
        const studio = await startTestServer();
        try {
            const { status, body } = await studio.request("DELETE", `/api/modules/${MODULE}/entities/creature/wolf`);
            assert.equal(status, 409, "должно быть отказано");
            assert.equal(body.dependents.length, 1);
            assert.equal(body.dependents[0].id, "wolf-pelts");
            assert.ok(body.error, "должно быть объяснение человеку");
            assert.ok(readEntity(MODULE, "creature", "wolf"), "запись на месте");
        } finally {
            await studio.close();
        }
    });

    it("запись без зависимых удаляется сразу", async () => {
        const studio = await startTestServer();
        try {
            const { status } = await studio.request("DELETE", `/api/modules/${MODULE}/entities/creature/trader`);
            assert.equal(status, 200);
            assert.equal(readEntity(MODULE, "creature", "trader"), undefined);
        } finally {
            await studio.close();
        }
    });

    it("с согласия удаляет, обнуляет ссылки и убирает историю", async () => {
        const historyDir = join(install, "modules", MODULE, "content", ".history", "creature", "wolf");
        assert.ok(existsSync(historyDir), "история волка должна существовать до удаления");

        const studio = await startTestServer();
        try {
            const { status, body } = await studio.request("DELETE", `/api/modules/${MODULE}/entities/creature/wolf?force=1`);
            assert.equal(status, 200);
            assert.equal(body.deleted, true);
            assert.equal(body.cleaned.length, 1, "правку получил один зависимый");
        } finally {
            await studio.close();
        }

        assert.equal(readEntity(MODULE, "creature", "wolf"), undefined, "запись удалена");
        assert.equal(existsSync(historyDir), false, "история удалённой записи не должна оставаться сиротой");

        const saved = readEntity(MODULE, "quest", "wolf-pelts");
        assert.equal(saved.params.targets[0].creature, 0, "ссылка обнулена");
        assert.equal(saved.params.targets[0].count, 8, "остальное в строке цело");
        assert.deepEqual(saved.params.rewardItems[0].item, { local: "item", id: "pelt" }, "чужая ссылка не тронута");

        // У зависимой записи должна остаться версия «как было» — это и есть путь назад.
        const questHistory = join(install, "modules", MODULE, "content", ".history", "quest", "wolf-pelts");
        assert.ok(existsSync(questHistory), "правка зависимой записи обязана попасть в историю");
    });

    it("после удаления запись исчезает из списка модуля", () => {
        const creatures = listEntities(MODULE, "creature").map((entity) => entity.id);
        assert.ok(!creatures.includes("wolf"), `в списке остались: ${creatures.join(", ")}`);
    });
});
