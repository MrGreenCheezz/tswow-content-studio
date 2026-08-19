// Предпросмотр модели клиента: трёхмерный вид, а если модель не читается —
// её текстуры плитками и имя файла.
//
// Живёт отдельным модулем, потому что нужен в двух местах: в поле «Внешний вид»
// формы и в списке выбора, где модель видно ещё до того, как её выбрали.

import { api } from "./api.mjs";
import { h, mount, plain } from "./ui.mjs";
import { t } from "/shared/i18n.mjs";

/** Ярд игры в метрах: мир WoW меряется ярдами, а человеку понятнее метры. */
const YARD = 0.9144;

/** Габарит модели с учётом её масштаба — ширина, высота, глубина в метрах. */
function sizeInMeters(info) {
    const min = info.mesh?.bounds?.min ?? [0, 0, 0];
    const max = info.mesh?.bounds?.max ?? [0, 0, 0];
    const scale = Number(info.scale) > 0 ? Number(info.scale) : 1;
    const side = (index) => ((max[index] - min[index]) * scale * YARD).toFixed(1);
    return { 1: side(0), 2: side(1), 3: side(2) };
}

/** Ссылка на распакованную текстуру клиента. */
export function textureUrl(path) {
    return `/model-texture/${path.replace(/\\/g, "/").replace(/\.blp$/i, ".png").split("/").map(encodeURIComponent).join("/")}`;
}

/**
 * Показ модели по номеру внешнего вида.
 * @param {"creature"|"item"|"gameobject"} kind
 * @param {number} displayId номер внешнего вида
 * @param {{entry?: number, host?: HTMLElement}} options entry — номер записи мира:
 *        модель возьмётся от неё (так объект показывает модель своей основы)
 * @returns {HTMLElement} узел, который сам наполнится, когда придёт ответ
 */
export function modelPreview(kind, displayId, { entry = 0, host = h("div", { class: "model-preview" }) } = {}) {
    const id = Number(displayId) || 0;
    // Номер записи-основы: сервер сам достанет её внешний вид (?from=entry).
    const fromEntry = !id && Number(entry) > 0;
    mount(host);
    if (!id && !fromEntry) return host;

    /** Запасной вид: имя файла и текстуры плитками — если модель не читается. */
    const flat = (info, textures) =>
        h(
            "div",
            { class: "model-preview-body" },
            ...textures.slice(0, 3).map((path) => h("div", { class: "model-texture", title: path, style: { backgroundImage: `url("${textureUrl(path)}")` } })),
            h(
                "div",
                { class: "grow small muted" },
                plain("div", {}, info.model),
                textures.length === 0 ? h("div", { class: "hint" }, t("Текстуры модели распаковать не удалось — показано только имя файла.")) : null,
            ),
        );

    api.modelMesh(kind, id || entry, { fromEntry })
        .then(async (info) => {
            if (!info.model) {
                mount(host, h("div", { class: "hint" }, info.note ? t(info.note) : t("Модель для этого внешнего вида не нашлась.")));
                return;
            }
            const textures = (info.mesh?.textures ?? info.textures ?? []).filter(Boolean);
            // Модель от основы: честно говорим, откуда она взялась.
            const source = info.inherited
                ? h("div", { class: "hint" }, t("Модель от основы (внешний вид №{1}) — свой не выбран.", { 1: info.display }))
                : null;
            if (!info.mesh) {
                mount(host, flat(info, textures), source);
                return;
            }
            // Саму модель рисуем на WebGL; не выйдет — остаётся показ текстурами.
            const canvas = h("canvas", { class: "model-canvas", title: t("Тяните мышью, чтобы повернуть; колесо — приблизить") });
            mount(
                host,
                h(
                    "div",
                    { class: "model-preview-body" },
                    canvas,
                    h(
                        "div",
                        { class: "grow small muted" },
                        plain("div", {}, info.model),
                        h("div", { class: "hint" }, t("{1} вершин, {2} частей — поза привязки, без анимации.", { 1: info.mesh.positions.length / 3, 2: info.mesh.parts.length })),
                        // Размер в игре: габарит модели, умноженный на её масштаб.
                        // Мир WoW меряется ярдами — переводим в метры, так понятнее.
                        h("div", { class: "hint" }, t("Размер в игре: {1} × {2} × {3} м", sizeInMeters(info))),
                        // Большие постройки показываем не целиком: комнат бывают сотни.
                        info.mesh.groupCount > info.mesh.groups
                            ? h("div", { class: "hint" }, t("Постройка из {1} частей — показаны первые {2}.", { 1: info.mesh.groupCount, 2: info.mesh.groups }))
                            : null,
                        info.note ? h("div", { class: "hint" }, t(info.note)) : null,
                        source,
                    ),
                ),
            );
            try {
                const { renderModel } = await import("./model3d.mjs");
                renderModel(canvas, info.mesh, textureUrl);
            } catch (error) {
                mount(host, flat(info, textures), h("div", { class: "hint" }, `${t("Показать модель не удалось")}: ${error.message}`));
            }
        })
        .catch((error) => mount(host, h("div", { class: "hint" }, error.message)));

    return host;
}
