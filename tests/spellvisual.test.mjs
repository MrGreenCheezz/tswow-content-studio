// Справочник визуалов заклинаний.
//
// Как и остальные проверки студии, опирается на настоящий датасет из
// studio.config.json: подделывать DBC — значит проверять подделку. Нет
// установки или датасета без dbc/ — тесты пропускаются, а не падают.

import { strict as assert } from "node:assert";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { currentDataset, installPaths } from "../server/config.mjs";
import { resetSpellVisuals, searchSpellVisuals, visualOfSpell } from "../server/spellvisual.mjs";

const installed = existsSync(join(installPaths().root ?? "", "modules"));
const dataset = installed ? currentDataset() : undefined;
const ready = Boolean(dataset?.hasDbc);

/** Огненный шар первого ранга — самое узнаваемое заклинание в игре. */
const FIREBALL = 133;

describe("визуал заклинания", { skip: ready ? false : "нет датасета tswow" }, () => {
    it("у Огненного шара номер визуала не нулевой", () => {
        const visual = visualOfSpell(FIREBALL);
        assert.ok(Number.isInteger(visual) && visual > 0, `ожидался номер визуала, получено: ${visual}`);
    });

    it("поиск по русскому названию находит образец", () => {
        const found = searchSpellVisuals("огненный шар", { limit: 10 });
        assert.ok(found.total > 0, "поиск по названию не нашёл ничего");
        const first = found.items[0];
        assert.equal(first.spell, FIREBALL, `первым должен идти сам Огненный шар, получено: ${first.spell} «${first.name}»`);
        assert.equal(first.visual, visualOfSpell(FIREBALL));
        assert.ok(first.icon, "у образца должна быть иконка — по ней его узнают в пикере");
    });

    it("поиск по английскому названию находит ту же внешность", () => {
        // Русский датасет не хранит английских имён (Spell.dbc заполнен только в
        // слоте ruRU), поэтому «fireball» находит не сам Огненный шар, а служебные
        // заклинания Blizzard с английскими именами. Одно из них — Cosmetic -
        // Ashli's Fireball TEST — ссылается ровно на визуал Огненного шара, так
        // что нужная внешность в выдаче всё равно есть.
        const found = searchSpellVisuals("fireball", { limit: 40 });
        assert.ok(found.total > 0, "английский запрос не нашёл ничего");
        const visual = visualOfSpell(FIREBALL);
        assert.ok(
            found.items.some((entry) => entry.visual === visual),
            `среди найденного нет визуала ${visual}: ${found.items.map((entry) => `${entry.spell}/${entry.visual}`).join(" ")}`,
        );
    });

    it("поиск понимает и номер заклинания, и номер визуала", () => {
        const bySpell = searchSpellVisuals(String(FIREBALL), { limit: 20 });
        assert.ok(bySpell.items.some((entry) => entry.spell === FIREBALL), "по номеру заклинания образец не нашёлся");
        const visual = visualOfSpell(FIREBALL);
        const byVisual = searchSpellVisuals(String(visual), { limit: 40 });
        assert.ok(byVisual.items.some((entry) => entry.visual === visual), "по номеру визуала образец не нашёлся");
    });

    it("одна и та же внешность одного заклинания не задваивается", () => {
        // Заклинаний с именем «Огненный шар» в игре полторы сотни: ранги, копии
        // для существ, тестовые. Внешностей среди них считаные единицы, и каждая
        // должна попасть в справочник ровно одной строкой — иначе пикер завален
        // сотней одинаковых на вид пунктов.
        const visual = visualOfSpell(FIREBALL);
        const exact = searchSpellVisuals("огненный шар", { limit: 500 }).items.filter(
            (entry) => entry.name.toLowerCase() === "огненный шар",
        );
        assert.ok(exact.length > 1, "у одноимённых заклинаний внешности всё-таки разные");
        assert.ok(exact.length < 40, `одноимённых строк слишком много (${exact.length}) — свёртка не сработала`);
        const same = exact.filter((entry) => entry.visual === visual);
        assert.equal(same.length, 1, `строк с визуалом ${visual} должно быть одна, получено ${same.length}`);
        assert.equal(same[0].spell, FIREBALL, "образцом должно быть самое младшее заклинание");
    });

    it("выдача идёт окнами, total считает всё найденное", () => {
        const first = searchSpellVisuals("", { limit: 5 });
        const second = searchSpellVisuals("", { limit: 5, offset: 5 });
        assert.equal(first.items.length, 5);
        assert.equal(second.items.length, 5);
        assert.equal(first.total, second.total, "total не должен зависеть от окна");
        assert.ok(first.total > first.items.length, "в датасете визуалов заведомо больше пяти");
        const overlap = first.items.filter((entry) => second.items.some((other) => other.spell === entry.spell));
        assert.deepEqual(overlap, [], "окна не должны пересекаться");
    });

    it("несуществующие номера отдают ноль, а не бросают", () => {
        assert.equal(visualOfSpell(999999999), 0);
        assert.equal(visualOfSpell(0), 0);
        assert.equal(visualOfSpell(-1), 0);
        assert.equal(visualOfSpell(undefined), 0);
        assert.equal(visualOfSpell("не число"), 0);
    });

    it("бессмысленный запрос отдаёт пустую выдачу", () => {
        const found = searchSpellVisuals("щдъфывапрол", { limit: 10 });
        assert.equal(found.total, 0);
        assert.deepEqual(found.items, []);
    });

    it("после сброса справочник собирается заново и отвечает так же", () => {
        const before = searchSpellVisuals("огненный шар", { limit: 3 });
        resetSpellVisuals();
        const after = searchSpellVisuals("огненный шар", { limit: 3 });
        assert.deepEqual(after, before, "сброс не должен менять выдачу");
        assert.equal(visualOfSpell(FIREBALL), before.items[0].visual);
    });
});
