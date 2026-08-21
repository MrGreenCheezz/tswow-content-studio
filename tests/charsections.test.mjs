// Слои внешности персонажа: какой файл на самом деле несёт цвет причёски.
//
// Строка CharSections для слоя волос хранит три файла, и «волосы» — не всегда
// первый из них. У человека первый меняется вместе с цветом, у таурена он один
// и тот же на все цвета, а цвет гривы лежит во втором и третьем. Пока студия
// брала всегда первый, смена цвета гривы у таурена не меняла ничего.

import { strict as assert } from "node:assert";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { installPaths, currentDataset } from "../server/config.mjs";
import { characterTextures } from "../server/charsections.mjs";
import { characterMesh } from "../server/character.mjs";

const dataset = existsSync(join(installPaths().root ?? "", "modules")) ? currentDataset() : undefined;
const reason = dataset?.hasDbc ? false : "нет датасета с DBC";

/** Раса и пол в тех же номерах, что в ChrRaces. */
const HUMAN = { race: 1, sex: 0 };
const TAUREN = { race: 6, sex: 0 };

describe("слои внешности персонажа", { skip: reason }, () => {
    it("у человека цвет причёски меняет первый файл слоя", () => {
        const first = characterTextures({ ...HUMAN, hair: 1, hairColor: 0 });
        const second = characterTextures({ ...HUMAN, hair: 1, hairColor: 1 });
        assert.ok(first.hair, "текстура причёски должна найтись");
        assert.notEqual(first.hair, second.hair, "смена цвета обязана менять файл");
    });

    it("у таурена первый файл слоя от цвета не зависит — цвет во втором", () => {
        const first = characterTextures({ ...TAUREN, hair: 0, hairColor: 0 });
        const second = characterTextures({ ...TAUREN, hair: 0, hairColor: 1 });
        // Ровно та причина, по которой находка и появилась.
        assert.equal(first.hair, second.hair, "первый файл у таурена одинаков для всех цветов");
        assert.ok(first.scalpLower, "второй файл слоя должен отдаваться наружу");
        assert.notEqual(first.scalpLower, second.scalpLower, "цвет гривы лежит именно здесь");
    });

    it("слои отдаются всем расам, а не только таурену", () => {
        const human = characterTextures({ ...HUMAN, hair: 1, hairColor: 0 });
        assert.ok("scalpLower" in human, "поле должно быть у любой расы");
    });

    it("пустая внешность не роняет разбор", () => {
        assert.doesNotThrow(() => characterTextures({}));
        assert.doesNotThrow(() => characterTextures({ race: 999, sex: 5, hair: 99, hairColor: 99 }));
    });
});

describe("цвет гривы доходит до модели таурена", { skip: reason }, () => {
    it("смена цвета меняет набор текстур модели", async () => {
        const first = await characterMesh({ ...TAUREN, hair: 0, hairColor: 0 });
        if (!first.mesh) {
            // Клиента нет — разбирать нечего, но и врать об успехе незачем.
            assert.ok(first.note, "без клиента должно быть объяснение");
            return;
        }
        const second = await characterMesh({ ...TAUREN, hair: 0, hairColor: 1 });
        const before = (first.mesh.textures ?? []).filter(Boolean).join("|");
        const after = (second.mesh.textures ?? []).filter(Boolean).join("|");
        assert.notEqual(before, after, `набор текстур обязан измениться, а он: ${before}`);
    });
});
