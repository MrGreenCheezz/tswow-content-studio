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
import { WEAPON_TYPES } from "/shared/recipes/item.mjs";
import { t } from "/shared/i18n.mjs";

/**
 * Слот вещи для эталона. Игра отводит очки характеристик по слотам, и разброс
 * велик: у эпика 80 уровня нагруднику положено 57, а кольцу — 32. Сравнивать
 * кольцо с нагрудником значило бы обвинять его в слабости незаслуженно.
 */
function slotOf(values) {
    if (values.armorSlot) return values.armorSlot;
    if (values.accessorySlot) return values.accessorySlot;
    if (values.weaponType) {
        // У оружия слот игры записан в самом справочнике видов оружия.
        return WEAPON_TYPES.find((type) => type.value === values.weaponType)?.inventory ?? "WEAPON";
    }
    return "";
}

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
    // Порог намеренно высокий. Очки RandPropPoints — не сумма характеристик: у
    // настоящих вещей игры отношение одного к другому гуляет примерно от 0.6 до
    // 1.75 (замерено по item_template). Ругаться на 130% значило бы ругаться на
    // половину вещей самой игры, а такое предупреждение перестают читать.
    const over = share > 200;
    const width = Math.min(share, 200) / 2; // 200% упирается в правый край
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
            t("Сумма характеристик {1}, игровой ориентир для этого уровня и слота — около {2}", { 1: sum, 2: budget }),
        ),
        over
            ? h("div", { class: "banner warn small", style: { marginTop: "6px" } }, "Заметно щедрее игровых вещей того же уровня. Так тоже можно, но игроки почувствуют разницу.")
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
            const result = await api.curveItem(level, quality, slotOf(values));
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
    // Запрос повторяем, только если изменилось то, от чего зависит ответ: уровень
    // и ранг. Иначе каждый набранный символ в соседнем поле дёргал бы сервер.
    let lastKey = "";

    const refresh = async () => {
        const level = Number(values.levelMax) || Number(values.levelMin) || 0;
        const key = `${level}/${values.rank ?? ""}`;
        if (!level || key === lastKey) return;
        lastKey = key;
        try {
            const result = await api.curveCreature(level);
            if (!result?.available) {
                mount(host, h("div", { class: "small muted" }, plain("span", {}, result?.reason ?? "")));
                return;
            }
            // Полный размах по уровню бесполезен: на сороковом он идёт от 184 до
            // 152400 (там и белки, и рейдовый босс). Показываем «обычный» коридор,
            // который сервер считает по середине выборки, а размах не показываем вовсе.
            const band = result.usual ?? { health: result.health, damage: result.damage };
            const rank = result.byRank?.[values.rank];
            const ranked = rank?.usual ?? rank;
            mount(
                host,
                h(
                    "div",
                    { class: "banner small", style: { marginTop: "4px" } },
                    t("У игровых существ {1} уровня обычно {2}–{3} здоровья и {4}–{5} урона. Выборка: {6}.", {
                        1: level,
                        2: band.health.low ?? band.health.min,
                        3: band.health.high ?? band.health.max,
                        4: band.damage.low ?? band.damage.min,
                        5: band.damage.high ?? band.damage.max,
                        6: result.sample,
                    }),
                    // Ранг меняет норму в разы: у элитного сорокового здоровья втрое
                    // больше, чем у обычного. Показываем строку под выбранный ранг.
                    ranked
                        ? h(
                              "div",
                              { style: { marginTop: "4px" } },
                              t("Для выбранного ранга: {1}–{2} здоровья, {3}–{4} урона.", {
                                  1: ranked.health.low ?? ranked.health.min,
                                  2: ranked.health.high ?? ranked.health.max,
                                  3: ranked.damage.low ?? ranked.damage.min,
                                  4: ranked.damage.high ?? ranked.damage.max,
                              }),
                          )
                        : null,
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
