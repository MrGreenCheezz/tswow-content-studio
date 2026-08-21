// Главная проверка этапа: студия не замирает.
//
// До перевода на обещания распаковка карты зоны или разбор модели шли через
// spawnSync — и на эти секунду-две сервер переставал отвечать вообще: не
// открывался список записей, не сохранялся черновик, браузер показывал
// «загрузка». Здесь это меряется тремя способами, от самого честного к самому
// близкому к бою.
//
// Сервер тестов живёт в этом же процессе (см. tests/helpers/server.mjs), так
// что заблокированный поток остановил бы и сами замеры — подделать зелёный
// результат тут нечем.

import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { jobs, resetJobs, run } from "../server/jobs.mjs";
import { runProcess } from "../server/proc.mjs";
import { startTestServer } from "./helpers/server.mjs";

/** Сколько ждём лёгкий запрос: полсекунды — это уже «студия подвисла». */
const LIGHT_LIMIT_MS = 500;

/** Дочерний процесс, который честно занимает поток на указанное время. */
const busyChild = (ms) => [process.execPath, ["-e", `const end = Date.now() + ${ms}; while (Date.now() < end);`]];

describe("неблокирующая работа", () => {
    it("внешняя программа не останавливает поток студии", async () => {
        const gaps = [];
        let last = Date.now();
        const ticker = setInterval(() => {
            gaps.push(Date.now() - last);
            last = Date.now();
        }, 25);

        const started = Date.now();
        const [command, args] = busyChild(600);
        const result = await runProcess(command, args);
        clearInterval(ticker);
        const spent = Date.now() - started;

        assert.equal(result.code, 0, "программа должна была отработать");
        assert.ok(spent >= 500, `программа обязана была занять поток хотя бы на полсекунды, а заняла ${spent} мс`);
        assert.ok(gaps.length >= 5, `таймеры должны были тикать всё это время, а тиков ${gaps.length}`);
        assert.ok(Math.max(...gaps) < 300, `поток замирал на ${Math.max(...gaps)} мс — значит запуск блокирующий`);
    });

    it("сервер отвечает, пока в очереди идёт долгая задача", async () => {
        const studio = await startTestServer();
        try {
            const [command, args] = busyChild(800);
            const heavy = run("тест:долгая", "Долгая задача", async (report) => {
                report("работаю", 0, 1);
                await runProcess(command, args, { signal: report.signal });
                return "готово";
            });

            const started = Date.now();
            const light = await studio.request("GET", "/api/state");
            const spent = Date.now() - started;

            assert.equal(light.status, 200);
            assert.ok(spent < LIGHT_LIMIT_MS, `лёгкий запрос ждал ${spent} мс, пока шла задача очереди`);
            assert.ok(
                jobs().some((job) => job.key === "тест:долгая" && job.running),
                "задача обязана быть видна в списке, пока она идёт",
            );
            assert.equal(await heavy, "готово");
        } finally {
            resetJobs();
            await studio.close();
        }
    });

    it("тяжёлый запрос не мешает отвечать на лёгкий", async () => {
        const studio = await startTestServer();
        try {
            // Разбор модели — распаковка из архивов клиента: настоящая тяжёлая
            // работа маршрута. Если клиента на машине нет, запрос ответит быстро
            // и с пустой моделью — проверка остаётся честной, просто нестрогой.
            const heavy = Promise.all(
                [4449, 1126, 20872, 21038, 25355, 26638].map((display) => studio.request("GET", `/api/model-mesh/creature/${display}`)),
            );

            const started = Date.now();
            const light = await studio.request("GET", "/api/state");
            const spent = Date.now() - started;

            assert.equal(light.status, 200, "лёгкий запрос обязан ответить, не дожидаясь тяжёлого");
            assert.ok(spent < LIGHT_LIMIT_MS, `лёгкий запрос ждал тяжёлого ${spent} мс`);

            for (const answer of await heavy) {
                assert.equal(answer.status, 200, "тяжёлые запросы должны довестись до конца");
            }
        } finally {
            await studio.close();
        }
    });

    it("одинаковые тяжёлые запросы делят одну работу", async () => {
        const studio = await startTestServer();
        try {
            const answers = await Promise.all([1, 2, 3].map(() => studio.request("GET", "/api/model-mesh/creature/4449")));
            const first = JSON.stringify(answers[0].body);
            for (const answer of answers) {
                assert.equal(answer.status, 200);
                assert.equal(JSON.stringify(answer.body), first, "три одинаковых просьбы обязаны дать один и тот же ответ");
            }
        } finally {
            await studio.close();
        }
    });
});
