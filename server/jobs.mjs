// Очередь долгих задач: распаковка карт зон, разбор моделей, сборка индекса TDB.
//
// Три беды, которые она закрывает.
//
// Первая — повторный запуск. Пока склеивается карта Элвиннского леса, браузер
// успевает попросить её ещё дважды (перерисовка, второй экран, нетерпеливый
// пользователь). Раньше каждая просьба заново распаковывала полсотни плиток в
// ту же временную папку. Теперь работа заводится по ключу: второй вызов не
// запускает ничего, он присоединяется к первому и ждёт тот же ответ.
//
// Вторая — молчание. Секунды идут, а интерфейсу сказать нечего. Работник
// получает функцию отчёта и рассказывает, что делает; список задач видно
// снаружи через jobs().
//
// Третья — необорванность. Задачу можно отменить: работник узнаёт об этом по
// report.cancelled, а запущенные им программы убивает report.signal.
//
// Ошибку внутри работника очередь ловит всегда и кладёт в поле error — сервер
// с непойманного отказа обещания падал бы целиком.

/** Сколько держим в списке уже упавшую задачу: интерфейс опрашивает раз в секунду. */
const KEEP_FAILED_MS = 60000;

/** Текст отмены. Отдельная пометка cancelled на объекте ошибки — для вызывающих. */
const CANCELLED = "Задача отменена.";

const running = new Map(); // key → job
const failed = new Map(); // key → job, ненадолго: чтобы ошибку успели показать

function cancelError() {
    const error = new Error(CANCELLED);
    error.cancelled = true;
    return error;
}

/**
 * Завести работу или присоединиться к уже идущей с тем же ключом.
 *
 * @param {string} key что делаем — «worldmap:elwynn», «model:creature\wolf\wolf.m2», «tdb»
 * @param {string} title человеческое название для полосы состояния
 * @param {(report: JobReport) => Promise<any>} worker
 * @returns {Promise<any>} то, что вернул работник; отклоняется, если он бросил
 *
 * @typedef {object} JobReport
 * @property {boolean} cancelled задачу попросили остановиться
 * @property {AbortSignal} signal передаётся в runProcess, чтобы убить программу
 * @property {() => void} check бросает ошибку отмены — удобно в теле цикла
 */
export function run(key, title, worker) {
    const id = String(key);
    const already = running.get(id);
    if (already) return already.promise;
    failed.delete(id);

    const controller = new AbortController();
    const job = {
        key: id,
        title: String(title ?? id),
        step: "",
        done: 0,
        total: 0,
        error: "",
        cancelled: false,
        startedAt: Date.now(),
        finishedAt: 0,
        controller,
    };

    /** @type {JobReport} */
    const report = (step, done, total) => {
        if (step !== undefined && step !== null) job.step = String(step);
        if (Number.isFinite(done)) job.done = Number(done);
        if (Number.isFinite(total)) job.total = Number(total);
    };
    Object.defineProperty(report, "cancelled", { get: () => job.cancelled });
    report.signal = controller.signal;
    report.check = () => {
        if (job.cancelled) throw cancelError();
    };

    // Работник может бросить и синхронно — оборачиваем в асинхронную функцию,
    // чтобы такая ошибка тоже стала отказом обещания, а не исключением в run().
    //
    // Отмену подтверждаем сами, чем бы работник ни закончил: не всякий умеет
    // прерваться на полуслове. Убитая сигналом программа отвечает обычным
    // пустым ответом, и работник принял бы это за успех, которого не было;
    // а тот, кто после отмены упал, упал именно из-за неё.
    job.promise = (async () => worker(report))().then(
        (value) => {
            if (job.cancelled) throw finished(job, cancelError());
            settle(job, "");
            return value;
        },
        (error) => {
            throw finished(job, job.cancelled ? cancelError() : error);
        },
    );
    // Обещание отдаётся наружу, но обработчик отказа вешаем и здесь: «запустил и
    // забыл» без него роняет весь процесс на unhandledRejection.
    job.promise.catch(() => {});

    running.set(id, job);
    return job.promise;
}

/**
 * Запустить и не ждать: ошибка уже учтена в jobs(), возвращать её некому.
 * Для прогрева на старте студии.
 */
export function start(key, title, worker) {
    run(key, title, worker).catch(() => {});
}

/** Закрывает работу с ошибкой и отдаёт эту же ошибку, чтобы её бросили дальше. */
function finished(job, error) {
    settle(job, error?.message || String(error));
    return error;
}

function settle(job, error) {
    running.delete(job.key);
    job.error = error;
    job.finishedAt = Date.now();
    // Успешная задача из списка уходит сразу: полоса состояния должна гаснуть.
    // Отменённая — тоже: об отмене человек и так знает, он её и попросил.
    if (error && !job.cancelled) failed.set(job.key, job);
}

function view(job) {
    return {
        key: job.key,
        title: job.title,
        step: job.step,
        done: job.done,
        total: job.total,
        error: job.error,
        running: job.finishedAt === 0,
        cancelled: job.cancelled,
        startedAt: job.startedAt,
        elapsed: (job.finishedAt || Date.now()) - job.startedAt,
    };
}

/**
 * Что делается прямо сейчас плюс задачи, упавшие за последнюю минуту.
 * @returns {Array<{key: string, title: string, step: string, done: number, total: number,
 *                  error: string, running: boolean, cancelled: boolean, startedAt: number, elapsed: number}>}
 */
export function jobs() {
    const now = Date.now();
    for (const [key, job] of failed) if (now - job.finishedAt > KEEP_FAILED_MS) failed.delete(key);
    return [...running.values(), ...failed.values()].map(view);
}

/** Идёт ли работа с таким ключом (без разбора всего списка). */
export function isRunning(key) {
    return running.has(String(key));
}

/**
 * Попросить задачу остановиться: работник увидит report.cancelled, а запущенные
 * им программы получат сигнал и умрут. Обещание задачи отклонится.
 * @returns {boolean} была ли такая задача
 */
export function cancel(key) {
    const job = running.get(String(key));
    if (!job) return false;
    job.cancelled = true;
    job.controller.abort(cancelError());
    return true;
}

/** Сброс списка (тесты и смена инсталяции). Идущие задачи при этом отменяются. */
export function resetJobs() {
    for (const key of [...running.keys()]) cancel(key);
    running.clear();
    failed.clear();
}
