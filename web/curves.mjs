// Сверка с игрой: сколько «нормально» для этого уровня.
//
// «Сколько силы положить на кольцо 60 уровня» — вопрос без ответа, если рядом
// нет эталона. Отсюда самодельные сервера с мечом на 5000 урона: не от злого
// умысла, а от отсутствия чувства меры, которого неоткуда взять.
//
// Эталон берётся из самой игры (server/curves.mjs) и показывается рядом с полем,
// а не в отдельном окне: смысл в том, чтобы он попался на глаза во время правки.
//
// Оба блока живут по одному правилу: числа в форме правятся без её перерисовки
// (onChange там «тихий»), поэтому мы ловим события всплытием и пересчитываем сами.

import { api } from "./api.mjs";
import { h, mount, plain } from "./ui.mjs";
import { t } from "/shared/i18n.mjs";

/** Не дёргаем сервер на каждый символ. */
function debounce(callback, delay = 400) {
    let timer;
    return () => {
        clearTimeout(timer);
        timer = setTimeout(callback, delay);
    };
}

/** Доля в процентах с одним знаком — без «96.99999999999999». */
function percent(part, whole) {
    if (!whole) return 0;
    return Math.round((part / whole) * 1000) / 10;
}

/**
 * Полоса «бюджет характеристик». Ширина заливки — доля от эталона, цвет
 * меняется на предупреждающий, когда предмет заметно выше игрового.
 */
function budgetBar(sum, budget) {
    const share = percent(sum, budget);
    const over = share > 130;
    const width = Math.min(share, 160) / 1.6; // 160% упирается в правый край
    return h(
        "div",
        {},
        h(
            "div",
            { style: { height: "8px", borderRadius: "4px", background: "rgba(255,255,255,.08)", overflow: "hidden", margin: "4px 0 5px" } },
            h("div", {
                style: {
                    height: "100%",
                    width: `${width}%`,
                    background: over ? "var(--bad, #d9534f)" : "var(--good, #6aa84f)",
                    transition: "width .2s",
                },
            }),
        ),
        h(
            "div",
            { class: "small muted" },
            t("Сумма характеристик {1} при игровом эталоне {2} — это {3}%", { 1: sum, 2: budget, 3: share }),
        ),
        over
            ? h("div", { class: "banner warn small", style: { marginTop: "6px" } }, "Заметно выше игрового эталона для этого уровня и качества. Так тоже можно, но игроки почувствуют разницу с обычными вещами.")
            : null,
    );
}

/**
 * Блок сверки предмета. Читает уровень, качество и характеристики из значений
 * формы, поэтому его достаточно вставить рядом со списком характеристик.
 */
export function itemBudgetBlock(values) {
    const host = h("div", { style: { marginTop: "8px" } });

    const refresh = async () => {
        const level = Number(values.itemLevel) || 0;
        const quality = values.quality ?? "";
        const stats = Array.isArray(values.stats) ? values.stats : [];
        const sum = stats.reduce((total, entry) => total + (Number(entry?.value) || 0), 0);
        if (!level || !quality || sum <= 0) {
            // Пока сравнивать нечего — молчим, а не показываем нули.
            mount(host);
            return;
        }
        try {
            const result = await api.curveItem(level, quality);
            if (!result?.available) {
                mount(host);
                return;
            }
            mount(host, budgetBar(sum, result.budget));
        } catch {
            // Эталон недоступен — это не повод мешать работе с формой.
            mount(host);
        }
    };

    const later = debounce(refresh);
    // Слушаем на себе: события всплывают от полей соседей вверх по форме.
    setTimeout(() => {
        const form = host.closest(".fields-grid, .editor-pane") ?? host.parentElement;
        form?.addEventListener("input", later);
        form?.addEventListener("change", later);
    }, 0);
    refresh();
    return host;
}

/**
 * Блок сверки существа: сколько здоровья и урона у игровых существ этого уровня.
 *
 * Показываем именно диапазон по игре, а не «правильное» значение: у рецепта
 * множители, а не абсолютные числа, и делать вид, что мы посчитали итог, было бы
 * обманом. Задача скромнее и честнее — дать глазу опору.
 */
export function creatureNormBlock(values) {
    const host = h("div", {});
    let lastLevel = -1;

    const refresh = async () => {
        const level = Number(values.levelMax) || Number(values.levelMin) || 0;
        if (!level || level === lastLevel) return;
        lastLevel = level;
        try {
            const result = await api.curveCreature(level);
            if (!result?.available) {
                mount(host, h("div", { class: "small muted" }, plain("span", {}, result?.reason ?? "")));
                return;
            }
            mount(
                host,
                h(
                    "div",
                    { class: "banner small", style: { marginTop: "4px" } },
                    t("У игровых существ {1} уровня обычно {2}–{3} здоровья (в середине {4}) и {5}–{6} урона. Выборка: {7}.", {
                        1: level,
                        2: result.health.min,
                        3: result.health.max,
                        4: result.health.median,
                        5: result.damage.min,
                        6: result.damage.max,
                        7: result.sample,
                    }),
                ),
            );
        } catch {
            mount(host);
        }
    };

    const later = debounce(refresh);
    setTimeout(() => {
        const form = host.closest(".fields-grid, .editor-pane") ?? host.parentElement;
        form?.addEventListener("input", later);
        form?.addEventListener("change", later);
    }, 0);
    refresh();
    return host;
}
