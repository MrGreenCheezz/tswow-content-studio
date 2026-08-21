// Очередь долгих задач: договор server/jobs.mjs.
//
// Проверяется ровно то, ради чего очередь заведена: одна работа на ключ,
// видимый прогресс, отмена и — главное — что упавший работник кладёт ошибку в
// поле error, а не роняет процесс студии непойманным отказом обещания.

import { strict as assert } from "node:assert";
import { afterEach, describe, it } from "node:test";
import { cancel, isRunning, jobs, resetJobs, run, start } from "../server/jobs.mjs";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Ждёт, пока условие станет истинным; иначе роняет тест по таймауту. */
async function waitFor(check, what, limit = 2000) {
    const until = Date.now() + limit;
    while (Date.now() < until) {
        if (check()) return;
        await sleep(10);
    }
    assert.fail(`не дождались: ${what}`);
}

const jobBy = (key) => jobs().find((job) => job.key === key);

describe("очередь задач", () => {
    afterEach(() => {
        resetJobs();
    });

    it("одна и та же задача не запускается дважды", async () => {
        let started = 0;
        const worker = async () => {
            started += 1;
            await sleep(60);
            return started;
        };

        const first = run("одна", "Одна работа", worker);
        const second = run("одна", "Одна работа", worker);
        const third = run("одна", "Одна работа", worker);

        assert.equal(jobs().filter((job) => job.key === "одна").length, 1, "в списке должна быть одна работа");
        const results = await Promise.all([first, second, third]);
        assert.equal(started, 1, "работник должен быть вызван один раз");
        assert.deepEqual(results, [1, 1, 1], "все трое получают один и тот же ответ");
    });

    it("после завершения ключ освобождается", async () => {
        let started = 0;
        const worker = async () => {
            started += 1;
            return started;
        };
        assert.equal(await run("повтор", "Повтор", worker), 1);
        assert.equal(await run("повтор", "Повтор", worker), 2, "новая просьба после завершения — новая работа");
        assert.equal(jobBy("повтор"), undefined, "успешная работа из списка уходит");
    });

    it("разные ключи идут параллельно", async () => {
        const slow = run("медленно", "Медленно", () => sleep(80));
        const fast = run("быстро", "Быстро", async () => "готово");
        assert.equal(await fast, "готово");
        assert.ok(isRunning("медленно"), "медленная работа не должна была подождать быструю");
        await slow;
    });

    it("прогресс виден снаружи", async () => {
        let release;
        const done = new Promise((resolve) => {
            release = resolve;
        });
        const work = run("прогресс", "С прогрессом", async (report) => {
            report("первый шаг", 1, 4);
            await done;
            report("второй шаг", 3, 4);
            return "конец";
        });

        await waitFor(() => jobBy("прогресс")?.done === 1, "первый отчёт о прогрессе");
        const view = jobBy("прогресс");
        assert.equal(view.title, "С прогрессом");
        assert.equal(view.step, "первый шаг");
        assert.equal(view.total, 4);
        assert.equal(view.running, true);
        assert.equal(view.error, "");
        assert.ok(view.elapsed >= 0, "время работы должно считаться");

        release();
        assert.equal(await work, "конец");
    });

    it("cancel() останавливает работника", async () => {
        let rounds = 0;
        const work = run("отмена", "Отменяемая", async (report) => {
            while (!report.cancelled) {
                rounds += 1;
                await sleep(10);
            }
            report.check();
            return "не должно случиться";
        });

        await waitFor(() => rounds > 0, "работник начал работу");
        assert.equal(cancel("отмена"), true);
        await assert.rejects(work, (error) => error.cancelled === true, "обещание задачи должно отклониться отменой");

        const after = rounds;
        await sleep(40);
        assert.equal(rounds, after, "после отмены работник не должен крутиться дальше");
        assert.equal(isRunning("отмена"), false);
        assert.equal(jobBy("отмена"), undefined, "отменённая работа в списке не висит");
    });

    it("отмена доходит и до работника, который её не проверяет", async () => {
        // Так ведут себя запуски внешних программ: убитая программа отвечает
        // обычным (пустым) ответом, и работник принял бы это за успех.
        const work = run("глухая", "Не слушает отмену", async (report) => {
            await new Promise((resolve) => {
                report.signal.addEventListener("abort", () => resolve(), { once: true });
            });
            return "как будто получилось";
        });
        await new Promise((resolve) => setTimeout(resolve, 20));
        cancel("глухая");
        await assert.rejects(work, (error) => error.cancelled === true, "отменённая работа не может закончиться успехом");
    });

    it("отменять нечего — cancel() просто говорит «нет»", () => {
        assert.equal(cancel("такой задачи нет"), false);
    });

    it("ошибка работника попадает в error, а не наружу", async () => {
        const work = run("падение", "Падучая", async () => {
            throw new Error("сломалось на середине");
        });
        await assert.rejects(work, /сломалось на середине/);

        const view = jobBy("падение");
        assert.ok(view, "упавшая работа должна остаться видимой");
        assert.equal(view.error, "сломалось на середине");
        assert.equal(view.running, false);
    });

    it("работник, упавший синхронно, тоже учитывается", async () => {
        const work = run("сразу", "Сразу насмерть", () => {
            throw new Error("не дошло до await");
        });
        await assert.rejects(work, /не дошло до await/);
        assert.equal(jobBy("сразу")?.error, "не дошло до await");
    });

    it("«запустил и забыл» не роняет процесс", async () => {
        // Без внутреннего обработчика отказа этот вызов убил бы весь сервер
        // на unhandledRejection — здесь он обязан просто осесть в списке.
        start("забыто", "Никто не ждёт", async () => {
            throw new Error("некому ловить");
        });
        await waitFor(() => jobBy("забыто")?.error === "некому ловить", "ошибка забытой задачи");
        assert.equal(jobBy("забыто").running, false);
    });
});
