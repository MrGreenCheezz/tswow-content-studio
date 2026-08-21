// Проверки HTTP-слоя студии: сервер поднимается, отвечает и не роняется на мусоре.
//
// Эти тесты намеренно не трогают содержимое ответов по существу — за это отвечают
// тесты справочников и кодогенерации. Здесь проверяется сам договор: какой статус
// приходит, приходит ли JSON, и что кривой запрос заканчивается ошибкой, а не
// падением процесса.

import { strict as assert } from "node:assert";
import { after, before, describe, it } from "node:test";
import { startTestServer } from "./helpers/server.mjs";

describe("сервер студии", () => {
    let studio;

    before(async () => {
        studio = await startTestServer();
    });

    after(async () => {
        await studio?.close();
    });

    it("поднимается на свободном порту", () => {
        assert.ok(studio.port > 0, "порт должен быть выдан ядром");
    });

    it("состояние отдаётся и содержит признак установки", async () => {
        const { status, body } = await studio.request("GET", "/api/state");
        assert.equal(status, 200);
        assert.equal(typeof body, "object");
        assert.ok("installed" in body, "в состоянии должен быть флаг installed");
        assert.ok("config" in body, "в состоянии должен быть блок config");
    });

    it("неизвестный маршрут — 404 с объяснением, а не пустота", async () => {
        const { status, body } = await studio.request("GET", "/api/такого-нет");
        assert.equal(status, 404);
        assert.ok(body?.error, "ошибка должна быть текстом для человека");
    });

    it("статика интерфейса отдаётся", async () => {
        const { status, text } = await studio.request("GET", "/index.html");
        assert.equal(status, 200);
        assert.match(text, /<div id="app">|<script/, "должна прийти страница студии");
    });

    it("испорченный JSON в теле — ошибка запроса, а не падение сервера", async () => {
        const response = await fetch(`${studio.base}/api/config`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: "{это не json",
        });
        assert.equal(response.status, 400);
        const body = await response.json();
        assert.ok(body.error, "должно быть объяснение, что с телом не так");

        // Главное здесь: сервер после этого жив.
        const after = await studio.request("GET", "/api/state");
        assert.equal(after.status, 200, "сервер должен пережить кривой запрос");
    });

    it("несуществующий модуль не роняет обработчик", async () => {
        const { status, body } = await studio.request("GET", "/api/modules/нет-такого-модуля/entities");
        assert.ok(status === 400 || status === 404, `ожидался 400 или 404, пришёл ${status}`);
        assert.ok(body?.error, "должно быть объяснение");
    });
});
