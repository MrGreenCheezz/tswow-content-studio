// Проверки симулятора добычи: node --test tests/loot-sim.test.mjs
//
// Здесь ничего не пропускается по «нет установки»: shared/loot-sim.mjs не знает
// ни про tswow, ни про клиент. ГПСЧ детерминированный, поэтому ожидания пишутся
// точными числами, а не «примерно».

import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { checkLoot, lootItemKey, simulateLoot } from "../shared/loot-sim.mjs";

/** Строка добычи с умолчаниями формы (см. case "lootList" в web/forms.mjs). */
function row(extra = {}) {
    return { item: 1, chance: 100, min: 1, max: 1, group: 0, ...extra };
}

const rowOf = (result, item) => result.rows.find((entry) => entry.key === lootItemKey(item));

describe("симулятор добычи — независимые броски", () => {
    it("шанс 100 без группы выпадает каждый раз", () => {
        const result = simulateLoot([row({ item: 11 })], { runs: 1000, seed: 1 });
        assert.equal(result.rows.length, 1);
        assert.equal(result.rows[0].drops, result.runs);
        assert.equal(result.rows[0].rate, 100);
        assert.equal(result.emptyRuns, 0);
    });

    it("шанс 50 на длинном прогоне даёт около половины", () => {
        const result = simulateLoot([row({ item: 11, chance: 50 })], { runs: 10000, seed: 1 });
        assert.ok(result.rows[0].rate >= 48 && result.rows[0].rate <= 52, `доля выпадений ${result.rows[0].rate}% вне 48…52`);
    });

    it("шанс 0 не выпадает никогда, но строка остаётся в таблице", () => {
        const result = simulateLoot([row({ item: 11, chance: 0 })], { runs: 500, seed: 7 });
        assert.equal(result.rows.length, 1, "предмет с нулевым шансом не должен пропадать из отчёта");
        assert.equal(result.rows[0].drops, 0);
        assert.equal(result.rows[0].killsPer, null);
        assert.equal(result.emptyRuns, 500);
    });

    it("независимые строки не мешают друг другу", () => {
        // Две строки по 100% без группы — обе обязаны выпасть в каждом прогоне.
        const result = simulateLoot([row({ item: 11 }), row({ item: 22 })], { runs: 300, seed: 3 });
        assert.equal(rowOf(result, 11).drops, 300);
        assert.equal(rowOf(result, 22).drops, 300);
    });
});

describe("симулятор добычи — группы «выпадет только один»", () => {
    it("две строки по 50% в одной группе делят все прогоны", () => {
        const rows = [row({ item: 11, chance: 50, group: 1 }), row({ item: 22, chance: 50, group: 1 })];
        const result = simulateLoot(rows, { runs: 1000, seed: 1 });
        const first = rowOf(result, 11);
        const second = rowOf(result, 22);
        assert.equal(first.drops + second.drops, result.runs, "сумма выпадений группы должна быть ровно числом прогонов");
        assert.ok(first.drops > 0 && second.drops > 0, `обе строки должны выпадать: ${first.drops} и ${second.drops}`);
        assert.equal(result.emptyRuns, 0);
    });

    it("при сумме меньше 100 из группы иногда не выпадает ничего", () => {
        const rows = [row({ item: 11, chance: 20, group: 1 }), row({ item: 22, chance: 30, group: 1 })];
        const result = simulateLoot(rows, { runs: 2000, seed: 5 });
        const dropped = rowOf(result, 11).drops + rowOf(result, 22).drops;
        assert.ok(dropped < result.runs, "группа на 50% не может срабатывать всегда");
        assert.equal(result.emptyRuns, result.runs - dropped);
        assert.ok(Math.abs(rowOf(result, 11).rate - 20) < 3, `первая строка: ${rowOf(result, 11).rate}%`);
        assert.ok(Math.abs(rowOf(result, 22).rate - 30) < 3, `вторая строка: ${rowOf(result, 22).rate}%`);
    });

    it("хвост группы с перебором шансов недостижим", () => {
        // 60 + 60: вторая строка получает только отрезок 60…100, третьей не остаётся ничего.
        const rows = [row({ item: 11, chance: 60, group: 1 }), row({ item: 22, chance: 60, group: 1 }), row({ item: 33, chance: 60, group: 1 })];
        const result = simulateLoot(rows, { runs: 1000, seed: 2 });
        assert.equal(rowOf(result, 33).drops, 0, "третья строка за отрезком 0…100 выпадать не должна");
        assert.ok(rowOf(result, 11).drops > 0 && rowOf(result, 22).drops > 0);
    });

    it("разные группы бросаются независимо", () => {
        const rows = [row({ item: 11, chance: 100, group: 1 }), row({ item: 22, chance: 100, group: 2 })];
        const result = simulateLoot(rows, { runs: 200, seed: 9 });
        assert.equal(rowOf(result, 11).drops, 200);
        assert.equal(rowOf(result, 22).drops, 200);
    });
});

describe("симулятор добычи — количество", () => {
    it("«от 2 до 4» в среднем даёт три штуки", () => {
        const result = simulateLoot([row({ item: 11, min: 2, max: 4 })], { runs: 10000, seed: 1 });
        const only = result.rows[0];
        assert.ok(only.avgCount >= 2.8 && only.avgCount <= 3.2, `среднее количество ${only.avgCount} вне 2.8…3.2`);
        assert.ok(only.count >= only.drops * 2 && only.count <= only.drops * 4, "каждое выпадение обязано лежать между «от» и «до»");
    });

    it("одинаковые «от» и «до» дают ровно столько же", () => {
        const result = simulateLoot([row({ item: 11, min: 3, max: 3 })], { runs: 100, seed: 4 });
        assert.equal(result.rows[0].avgCount, 3);
        assert.equal(result.rows[0].count, 300);
    });

    it("«от» больше «до» — количество берётся по «от»", () => {
        const result = simulateLoot([row({ item: 11, min: 5, max: 2 })], { runs: 50, seed: 4 });
        assert.equal(result.rows[0].avgCount, 5);
    });
});

describe("симулятор добычи — таблица результата", () => {
    it("строки с одним предметом складываются в одну", () => {
        const rows = [row({ item: 11, chance: 100 }), row({ item: 11, chance: 100, min: 2, max: 2 })];
        const result = simulateLoot(rows, { runs: 100, seed: 1 });
        assert.equal(result.rows.length, 1, "один предмет — одна строка отчёта");
        assert.equal(result.rows[0].drops, 100, "выпадение считается по прогонам, а не по строкам таблицы");
        assert.equal(result.rows[0].avgCount, 3, "количества из обеих строк складываются");
    });

    it("самым редким считается тот, кто выпадает реже прочих", () => {
        const rows = [row({ item: 11, chance: 90 }), row({ item: 22, chance: 10 })];
        const result = simulateLoot(rows, { runs: 2000, seed: 1 });
        assert.equal(result.rarest.key, lootItemKey(22));
        assert.ok(result.rarest.killsPer > 5 && result.rarest.killsPer < 20, `убийств на предмет: ${result.rarest.killsPer}`);
    });

    it("ссылка на запись модуля живёт в таблице наравне с номером", () => {
        const local = { local: "item", id: "wolf-fang" };
        const result = simulateLoot([row({ item: local }), row({ item: 11 })], { runs: 100, seed: 1 });
        assert.equal(result.rows.length, 2);
        assert.deepEqual(rowOf(result, local).item, local, "предмет должен возвращаться как есть — по нему рисуется бейдж");
        assert.equal(rowOf(result, local).drops, 100);
    });

    it("пустая таблица не ломает прогон", () => {
        const result = simulateLoot([], { runs: 100, seed: 1 });
        assert.deepEqual(result.rows, []);
        assert.equal(result.rarest, null);
        assert.equal(result.emptyRuns, 100);
        assert.deepEqual(simulateLoot(undefined).rows, []);
    });
});

describe("симулятор добычи — повторяемость", () => {
    it("один и тот же seed даёт тот же прогон", () => {
        const rows = [
            row({ item: 11, chance: 35, min: 1, max: 3 }),
            row({ item: 22, chance: 40, group: 1 }),
            row({ item: 33, chance: 40, group: 1 }),
            row({ item: { local: "item", id: "trophy" }, chance: 5 }),
        ];
        const first = simulateLoot(rows, { runs: 1000, seed: 42 });
        const second = simulateLoot(rows, { runs: 1000, seed: 42 });
        assert.equal(JSON.stringify(first), JSON.stringify(second));
    });

    it("разные seed дают разные числа", () => {
        const rows = [row({ item: 11, chance: 50 })];
        const first = simulateLoot(rows, { runs: 1000, seed: 1 });
        const second = simulateLoot(rows, { runs: 1000, seed: 2 });
        assert.notEqual(first.rows[0].drops, second.rows[0].drops, "иначе seed ни на что не влияет");
    });

    it("прогон не портит переданные строки", () => {
        const rows = [row({ item: 11, chance: 50, min: 1, max: 4 })];
        const copy = JSON.stringify(rows);
        simulateLoot(rows, { runs: 100, seed: 1 });
        assert.equal(JSON.stringify(rows), copy);
    });
});

describe("проверки таблицы добычи без прогона", () => {
    it("сумма шансов в группе больше 100", () => {
        const rows = [row({ item: 11, chance: 50, group: 1 }), row({ item: 22, chance: 50, group: 1 }), row({ item: 33, chance: 50, group: 1 })];
        const found = checkLoot(rows);
        const over = found.find((warning) => warning.kind === "groupOver");
        assert.ok(over, `ожидалось предупреждение о сумме, получено: ${JSON.stringify(found)}`);
        assert.equal(over.group, 1);
        assert.equal(over.sum, 150);
        assert.match(over.text, /150/);
    });

    it("ровно 100 в группе — не повод ругаться", () => {
        const rows = [row({ item: 11, chance: 50, group: 1 }), row({ item: 22, chance: 50, group: 1 })];
        assert.deepEqual(checkLoot(rows), []);
    });

    it("группа 0 не складывается: это независимые броски", () => {
        const rows = [row({ item: 11, chance: 100 }), row({ item: 22, chance: 100 })];
        assert.deepEqual(checkLoot(rows), []);
    });

    it("пустая строка", () => {
        const found = checkLoot([row({ item: 0 }), row({ item: 11 })]);
        assert.equal(found.length, 1);
        assert.equal(found[0].kind, "empty");
        assert.equal(found[0].index, 0);
    });

    it("«от» больше «до»", () => {
        const found = checkLoot([row({ item: 11, min: 5, max: 2 })]);
        assert.equal(found.length, 1);
        assert.equal(found[0].kind, "range");
    });

    it("шанс вне 0…100", () => {
        const kinds = checkLoot([row({ item: 11, chance: 140 }), row({ item: 22, chance: -5 })]).map((warning) => warning.kind);
        assert.deepEqual(kinds, ["chance", "chance"]);
    });

    it("пустая строка не тянет группу за собой", () => {
        // Строка без предмета в игру не попадёт, значит и в сумму группы её класть нельзя.
        const rows = [row({ item: 0, chance: 60, group: 1 }), row({ item: 22, chance: 60, group: 1 })];
        const kinds = checkLoot(rows).map((warning) => warning.kind);
        assert.deepEqual(kinds, ["empty"]);
    });

    it("прогон отдаёт те же предупреждения, что и проверка", () => {
        const rows = [row({ item: 11, chance: 90, group: 1 }), row({ item: 22, chance: 90, group: 1 })];
        assert.deepEqual(simulateLoot(rows, { runs: 10 }).warnings, checkLoot(rows));
    });
});
