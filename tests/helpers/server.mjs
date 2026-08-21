// Поднять сервер студии для теста и постучаться в него по-настоящему.
//
// Маршрутов у студии больше шестидесяти, и проверять их подделкой request/response
// значило бы проверять подделку. Здесь поднимается настоящий сервер — тот же
// createStudioServer(), что и в бою, — но на порту 0: ядро выдаёт свободный, так что
// тесты не дерутся с уже запущенной студией и друг с другом.

import { once } from "node:events";
import { createStudioServer } from "../../server/main.mjs";

/**
 * @returns {Promise<{base: string, port: number, request: Function, close: Function}>}
 */
export async function startTestServer() {
    const server = createStudioServer();
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;

    /**
     * Запрос к студии. Возвращает и статус, и тело: половина проверок именно про
     * статус (404 на неизвестный маршрут, 409 на удаление с зависимыми), а fetch
     * бросать на них не станет.
     * @returns {Promise<{status: number, body: any, text: string}>}
     */
    async function request(method, path, body) {
        const response = await fetch(`${base}${path}`, {
            method,
            headers: body === undefined ? undefined : { "content-type": "application/json" },
            body: body === undefined ? undefined : JSON.stringify(body),
        });
        const text = await response.text();
        let parsed = null;
        try {
            parsed = text ? JSON.parse(text) : null;
        } catch {
            // Статика отдаётся не в JSON — тело останется только строкой.
        }
        return { status: response.status, body: parsed, text };
    }

    async function close() {
        server.close();
        await once(server, "close");
    }

    return { base, port, request, close };
}
