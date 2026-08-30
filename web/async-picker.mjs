// Защита асинхронных пикеров от ответов устаревшего поиска.
//
// Один guard живёт столько же, сколько один modal. Каждый новый поиск или
// запрос следующей страницы становится единственным допустимым владельцем
// состояния. Promise нельзя отменить во всех источниках, поэтому результат
// проверяется перед любым изменением DOM/счётчиков.

/**
 * Создать guard для одного асинхронного picker.
 *
 * Контекст намеренно остаётся у request: пикер может хранить там query,
 * offset/limit и тип операции, а тесты и вызывающий код получают возможность
 * проверять не только номер запроса, но и его снимок.
 */
export function createAsyncPickerGuard() {
    let sequence = 0;
    let active = null;

    return {
        /** @param {unknown} context @returns {{token: number, context: unknown, isCurrent: () => boolean}} */
        begin(context) {
            const request = {
                token: ++sequence,
                context,
                isCurrent: () => active === request,
            };
            active = request;
            return request;
        },
        /** Инвалидировать незавершённый запрос, например сразу после смены строки поиска. */
        invalidate() {
            active = null;
            sequence += 1;
        },
    };
}
