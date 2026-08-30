// Локальные ссылки не должны указывать в пустоту, а экспортируемые имена
// обязаны оставаться уникальными даже у виртуальных spell-rank записей.

import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

const { generateModule } = await import("../server/codegen/index.mjs");
const catalog = { auras: [], effects: [] };

const spell = (id, recipe = "damage", params = {}) => ({
    kind: "spell",
    id,
    recipe,
    name: { ru: id, en: id },
    params,
    enabled: true,
});

describe("целостность локальных ссылок", () => {
    it("блокирует ссылку на выключенную запись, но не выключенную запись без ссылок", () => {
        const result = generateModule("probe", {
            spell: [spell("transform", "transform", { creature: { local: "creature", id: "disabled-creature" } })],
            creature: [{ kind: "creature", id: "disabled-creature", name: { ru: "Выключено" }, enabled: false }],
        }, catalog);

        assert.equal(result.errors.filter((error) => error.code === "MISSING_LOCAL_REF").length, 1);
        assert.equal(result.errors[0].localKind, "creature");
        assert.equal(result.errors[0].localId, "disabled-creature");
        assert.deepEqual(result.outputs, []);

        const noRef = generateModule("probe", {
            spell: [spell("ok")],
            creature: [{ kind: "creature", id: "disabled-creature", name: { ru: "Выключено" }, enabled: false }],
        }, catalog);
        assert.deepEqual(noRef.errors, []);
        assert.equal(noRef.excluded.length, 1);
    });

    it("собирает duplicate base id в blocker", () => {
        const result = generateModule("probe", {
            spell: [spell("same"), spell("same")],
        }, catalog);

        assert.equal(result.errors.filter((error) => error.code === "DUPLICATE_ID").length, 1);
        assert.equal(result.errors.find((error) => error.code === "DUPLICATE_ID").id, "same");
        assert.deepEqual(result.outputs, []);
    });

    it("считает virtual spell-rank id существующим и обнаруживает его коллизию", () => {
        const valid = generateModule("probe", {
            // Ссылка стоит раньше владельца в исходном массиве: ordering должен
            // найти владельца по virtual id и поставить его первым.
            spell: [
                spell("learn-rank", "learn", { spell: { local: "spell", id: "base-rank-1" } }),
                { ...spell("base"), ranks: [{ level: 1, scale: 0 }, { level: 1, scale: 100 }] },
            ],
        }, catalog);
        assert.deepEqual(valid.errors, []);
        const spells = valid.outputs.find((output) => output.file === "spells").code;
        assert.ok(spells.indexOf("export const SPELL_BASE_RANK_1") < spells.indexOf("export const SPELL_LEARN_RANK"));

        const collision = generateModule("probe", {
            spell: [
                { ...spell("base"), ranks: [{ level: 1, scale: 100 }] },
                spell("base-rank-1"),
            ],
        }, {});
        assert.equal(collision.errors.filter((error) => error.code === "DUPLICATE_ID").length, 1);
        assert.equal(collision.errors.find((error) => error.code === "DUPLICATE_ID").id, "base-rank-1");
        assert.deepEqual(collision.outputs, []);
    });
});
