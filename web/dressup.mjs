// Примерочная: как вещь выглядит на персонаже.
//
// Внешний вид вещи задаётся номером отображения, а номеров этих тысячи. Как это
// сидит на дворфе-женщине, до сих пор можно было узнать только в игре — то есть
// после сборки данных и перезапуска клиента. Здесь модель персонажа выбранной
// расы и пола показывается прямо в форме.
//
// Геометрию отдаёт server/character.mjs в том же виде, что и остальные модели,
// поэтому рисует её тот же WebGL-просмотрщик (web/model3d.mjs) без правок.

import { api } from "./api.mjs";
import { h, mount, plain } from "./ui.mjs";
import { textureUrl } from "./modelview.mjs";
import { t } from "/shared/i18n.mjs";

/** Пол в клиенте — два значения, и это не настройка, а раскладка файлов модели. */
const SEXES = [
    { value: 0, label: "Мужчина" },
    { value: 1, label: "Женщина" },
];

let racesCache = null;

async function loadRaces() {
    if (racesCache) return racesCache;
    const answer = await api.characterRaces();
    racesCache = answer?.races ?? [];
    return racesCache;
}

/**
 * Блок примерочной.
 *
 * Показывается свёрнутым: разбор модели персонажа стоит распаковки из клиента,
 * и делать её каждому, кто просто открыл предмет, незачем.
 */
export function dressUpBlock() {
    const host = h("div", { class: "field" });
    const body = h("div", {});
    const look = { race: 1, sex: 0, skin: 0, hair: 0, hairColor: 0 };
    let opened = false;

    const draw = async () => {
        mount(body, h("div", { class: "muted small" }, "Загрузка…"));
        let races = [];
        try {
            races = await loadRaces();
        } catch (error) {
            mount(body, h("div", { class: "hint" }, error.message));
            return;
        }
        if (races.length === 0) {
            mount(body, h("div", { class: "hint" }, "Список рас недоступен — проверьте, что выбран датасет с DBC."));
            return;
        }
        if (!races.some((race) => race.id === look.race)) look.race = races[0].id;

        const raceSelect = h(
            "select",
            {},
            // Названия рас приходят из игры — переводить их нельзя.
            ...races.map((race) => plain("option", { value: String(race.id), selected: race.id === look.race }, race.name)),
        );
        raceSelect.addEventListener("change", () => {
            look.race = Number(raceSelect.value) || 0;
            draw();
        });

        const sexSelect = h(
            "select",
            {},
            ...SEXES.map((sex) => h("option", { value: String(sex.value), selected: sex.value === look.sex }, sex.label)),
        );
        sexSelect.addEventListener("change", () => {
            look.sex = Number(sexSelect.value) || 0;
            draw();
        });

        const canvasHost = h("div", { class: "model-preview" }, h("div", { class: "muted small" }, "Загрузка…"));
        mount(
            body,
            h(
                "div",
                { style: { display: "flex", gap: "8px", marginBottom: "6px" } },
                h("div", { style: { flex: "2" } }, raceSelect),
                h("div", { style: { flex: "1" } }, sexSelect),
            ),
            canvasHost,
        );

        let info;
        try {
            info = await api.characterMesh(look);
        } catch (error) {
            mount(canvasHost, h("div", { class: "hint" }, error.message));
            return;
        }
        if (!info?.mesh) {
            mount(canvasHost, h("div", { class: "hint" }, info?.note ? t(info.note) : t("Модель персонажа не разобралась.")));
            return;
        }
        const canvas = h("canvas", { class: "model-canvas", title: t("Тяните мышью, чтобы повернуть; колесо — приблизить") });
        mount(canvasHost, canvas);
        try {
            const { renderModel } = await import("./model3d.mjs");
            renderModel(canvas, info.mesh, textureUrl);
        } catch (error) {
            mount(canvasHost, h("div", { class: "hint" }, `${t("Показать модель не удалось")}: ${error.message}`));
        }
    };

    const toggle = h(
        "button",
        {
            class: "btn small",
            onClick: () => {
                opened = !opened;
                body.style.display = opened ? "block" : "none";
                if (opened) draw();
            },
        },
        "👤 Примерить на персонаже",
    );
    body.style.display = "none";

    mount(
        host,
        h("label", { class: "title" }, "Примерочная"),
        toggle,
        body,
        h("div", { class: "hint" }, "Модель персонажа выбранной расы и пола. Броня в игре рисуется кусками текстуры прямо на теле, поэтому отдельной модели у неё нет."),
    );
    return host;
}
