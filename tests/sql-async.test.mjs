// Мировая база на асинхронный лад: query() отдаёт обещание.
//
// Тест написан так, чтобы быть честным и с поднятой консолью tswow, и без неё:
// какой источник ответит — дело машины, а вот договор один в обоих случаях.
// Ошибка «базы нет» обязана прийти отказом обещания с человеческим текстом, а
// не синхронным броском и не пустым Error.

import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { query, resetSql, sqlStatus, worldDatabases } from "../server/sql.mjs";

/** Текст ошибки, который не стыдно показать: не пустой, не «undefined», не объект. */
function readable(error) {
    assert.ok(error instanceof Error, "должна прийти именно ошибка");
    const message = String(error.message);
    assert.ok(message.length > 15, `ошибка должна объяснять причину, а не «${message}»`);
    assert.ok(!/undefined|\[object Object\]/.test(message), `в тексте ошибки мусор: «${message}»`);
    return message;
}

describe("мировая база: асинхронные запросы", () => {
    it("query() возвращает обещание, а не результат", () => {
        const promise = query("SELECT 1");
        assert.ok(promise instanceof Promise, "query() обязана быть асинхронной");
        // Отказ обязательно гасим сами: без базы он иначе улетит в unhandledRejection.
        return promise.then(
            () => {},
            () => {},
        );
    });

    it("недоступная база — понятная ошибка, а не бросок наружу", async () => {
        // Синхронного исключения быть не должно ни при каком состоянии машины:
        // вызов обязан вернуться, а неудача — прийти отказом обещания.
        let promise;
        assert.doesNotThrow(() => {
            promise = query("SELECT COUNT(*) FROM item_template");
        }, "query() не должна бросать синхронно");

        try {
            const rows = await promise;
            assert.ok(Array.isArray(rows), "живая база отвечает таблицей строк");
        } catch (error) {
            readable(error);
        }
    });

    it("sqlStatus() заполнен и не противоречит сам себе", async () => {
        await query("SELECT 1").catch(() => {});
        const status = sqlStatus();
        assert.equal(typeof status.available, "boolean");
        assert.equal(typeof status.reason, "string");
        assert.equal(typeof status.database, "string");
        assert.equal(typeof status.offline, "boolean");
        assert.ok(status.tdb, "состояние офлайн-дампа должно быть частью ответа");
        if (status.available) {
            assert.equal(status.reason, "", "у доступной базы причины недоступности быть не может");
            assert.ok(status.database.includes("@"), "у доступной базы должно быть видно, к какой мы подключены");
        } else {
            assert.ok(status.reason.length > 15, `причина недоступности должна быть человеческой: «${status.reason}»`);
        }
    });

    it("негодный запрос не роняет процесс", async () => {
        await assert.rejects(query("SELECT * FROM такой_таблицы_нет_и_не_будет"), (error) => Boolean(readable(error)));
    });

    it("сброс подключения снимает запомненную причину", async () => {
        await query("SELECT 1").catch(() => {});
        resetSql();
        const status = sqlStatus();
        assert.equal(status.available, true, "после сброса студия обязана попробовать снова");
        assert.equal(status.reason, "");
    });

    it("список баз-кандидатов читается без запуска mysql.exe", () => {
        const candidates = worldDatabases();
        assert.ok(Array.isArray(candidates), "кандидаты — список, даже если он пуст");
        for (const candidate of candidates) {
            assert.ok(candidate.host && candidate.port && candidate.database, "у кандидата должны быть хост, порт и имя базы");
        }
    });
});
