// Выбор точки появления щелчком по карте зоны.
//
// Три числа координат «на глаз» не проверишь: ошибка в сотню единиц по X — это
// существо посреди озера или внутри скалы. Здесь точку ставят мышью: слева список
// зон, справа карта зоны из клиента, метка на карте и есть будущее место появления.
//
// Пересчёт доли картинки в мировые координаты остаётся на сервере
// (server/worldmap.mjs): формула завязана на границы зоны из WorldMapArea.dbc, и
// вторая её копия в браузере рано или поздно разошлась бы с первой. Щелчок при
// этом не ждёт ответа — метка встаёт сразу, а числа дописываются, когда придут.
//
// Карта живая: колесо приближает (точка под курсором остаётся на месте),
// перетаскивание двигает, а если потянуть от самой метки — задаётся поворот.
// Иначе никак: зона показана картинкой 1002×668, это около пяти ярдов на пиксель,
// и без приближения точнее просто не ткнуть, а поворот пришлось бы вводить
// радианами вслепую.
//
// Высота приходит оттуда же: сервер читает карты высот датасета (terrain.mjs) и
// возвращает Z вместе с X и Y. Это высота земли — под постройкой она покажет
// землю под ней, а не пол здания, поэтому особые случаи (вода под ногами, дырка
// в рельефе, несобранный кусок мира) подписываются прямо под координатами:
// молчаливое «Z = 0» отправило бы существо под карту.

import { t } from "/shared/i18n.mjs";
import { fractionsFromOrientation, orientationDegrees, orientationFromFractions } from "/shared/worldmap-math.mjs";
import { debounce, h, modal, mount, plain, toast } from "./ui.mjs";

/**
 * Маршруты карты мира. Держим их здесь, а не в api.mjs, пока сервер их не отдаёт:
 * когда маршруты появятся, вызовы переедут в api.mjs без правки разметки.
 */
const ROUTES = {
    zones: "/api/worldmap/zones",
    zone: (id) => `/api/worldmap/zone/${Number(id) || 0}`,
    point: (id, fx, fy) => `/api/worldmap/point?zone=${Number(id) || 0}&fx=${fx}&fy=${fy}`,
    fraction: (id, x, y) => `/api/worldmap/fraction?zone=${Number(id) || 0}&x=${x}&y=${y}`,
    locate: (map, x, y) => `/api/worldmap/locate?map=${Number(map) || 0}&x=${x}&y=${y}`,
};

async function request(path) {
    const response = await fetch(path);
    const text = await response.text();
    let payload;
    try {
        payload = text ? JSON.parse(text) : {};
    } catch {
        throw new Error(t("Сервер вернул неожиданный ответ: {1}", { 1: text.slice(0, 200) }));
    }
    if (!response.ok) throw new Error(payload.error ?? t("Ошибка запроса ({1})", { 1: response.status }));
    return payload;
}

/** Почему высоты нет — по коду reason из terrain.mjs. */
const NO_HEIGHT = {
    "no-maps": "Датасет не выбран, поэтому высоту брать неоткуда — заполните Z вручную.",
    "no-tile": "Этот кусок мира в картах высот датасета не собран — заполните Z вручную.",
    hole: "В рельефе здесь дырка — вход в подземелье. Высоту такой точки знает только игра.",
};

/** Список зон меняется только со сменой датасета — за сессию хватит одного запроса. */
let zonesCache = null;

async function loadZones() {
    if (!zonesCache) zonesCache = (await request(ROUTES.zones)).zones ?? [];
    return zonesCache;
}

/** С какой зоны открыть карту: с той, где стоит нынешняя точка, иначе с первой на той же карте. */
async function startingZone(current, zones) {
    const x = Number(current?.x);
    const y = Number(current?.y);
    const map = Number(current?.map);
    if (Number.isFinite(x) && Number.isFinite(y) && (x !== 0 || y !== 0)) {
        try {
            const found = await request(ROUTES.locate(map, x, y));
            if (found?.zone) return zones.find((zone) => zone.id === found.zone.id) ?? found.zone;
        } catch {
            // Не нашлась — не беда: покажем первую зону этой карты, а точку человек поставит сам.
        }
    }
    return zones.find((zone) => zone.map === map) ?? null;
}

/**
 * Окно выбора точки появления.
 * @param {{map?: number, x?: number, y?: number}} [current] нынешняя точка — карта откроется на ней
 * @returns {Promise<{map: number, x: number, y: number}|null>} выбранная точка или null, если отменили
 */
export async function pickWorldPoint(current = {}) {
    let zones;
    try {
        zones = await loadZones();
    } catch (error) {
        toast(error.message, "bad");
        return null;
    }
    if (zones.length === 0) {
        toast("Ни одной зоны с картой мира в датасете не нашлось.", "bad");
        return null;
    }

    const start = await startingZone(current, zones);

    // Что вернём наружу. Если пришли с готовыми координатами — они и остаются
    // ответом, пока человек не щёлкнет по карте: открыть окно и закрыть его
    // кнопкой не должно менять точку.
    let chosen =
        Number.isFinite(Number(current?.x)) && Number.isFinite(Number(current?.y))
            ? { map: Number(current.map) || 0, x: Number(current.x), y: Number(current.y), z: Number(current.z), o: Number(current.o) }
            : null;
    let activeZone = null;
    let zoneToken = 0;
    let pointToken = 0;

    const accept = h("button", { class: "btn primary", disabled: !chosen }, "Поставить точку");

    const result = await modal({
        title: "Точка появления на карте",
        width: "min(1180px, 96vw)",
        body: (close) => {
            const rows = new Map();
            const list = h("div", { class: "result-list", style: { maxHeight: "56vh", overflowY: "auto", paddingRight: "4px" } });
            const search = h("input", { type: "text", placeholder: "Поиск зоны: лес, Штормград, 30" });

            const status = h("div", { class: "small muted", style: { marginBottom: "6px", minHeight: "18px" } });
            const readout = h("div", { class: "small", style: { marginTop: "8px", minHeight: "18px" } });
            const marker = h("div", {
                style: {
                    position: "absolute",
                    width: "16px",
                    height: "16px",
                    marginLeft: "-8px",
                    marginTop: "-8px",
                    border: "2px solid var(--bad)",
                    borderRadius: "50%",
                    boxShadow: "0 0 0 1px rgba(0, 0, 0, 0.75)",
                    pointerEvents: "none",
                    display: "none",
                },
            });
            // Карта вписывается и по ширине, и по высоте окна, а рамка сжимается по
            // ней: метка стоит в процентах от холста, и лишний воздух внутри сдвинул
            // бы её мимо места.
            const image = h("img", {
                alt: "Карта зоны",
                // Тянуть карту мышью и тянуть саму картинку — разные вещи: браузер по
                // умолчанию начинает своё перетаскивание изображения, и вместо сдвига
                // карты человек таскает её призрачную копию.
                draggable: "false",
                // 82vh — высота окна из style.css, 208px — шапка, подвал, подписи и отступы.
                style: { display: "block", maxWidth: "100%", maxHeight: "min(668px, calc(82vh - 208px))", width: "auto", height: "auto", cursor: "inherit", userSelect: "none" },
            });
            image.addEventListener("dragstart", (event) => event.preventDefault());
            // Приближение и сдвиг меняют только transform холста, поэтому рамка
            // сохраняет свой размер в разметке, а вылезшее прячется под overflow.
            const canvas = h("div", { style: { position: "relative", transformOrigin: "0 0" } }, image, marker);
            // Стрелка поворота живёт в рамке, а не в холсте: в холсте её растянуло
            // бы приближением вместе с картой.
            const arrow = h(
                "div",
                { style: { position: "absolute", width: "0", height: "0", pointerEvents: "none", display: "none" } },
                h("div", { style: { position: "absolute", left: "0", top: "-1.5px", width: "42px", height: "3px", background: "var(--bad)", boxShadow: "0 0 0 1px rgba(0, 0, 0, 0.75)" } }),
                h("div", {
                    style: {
                        position: "absolute",
                        left: "38px",
                        top: "-6px",
                        width: "0",
                        height: "0",
                        borderLeft: "12px solid var(--bad)",
                        borderTop: "6px solid transparent",
                        borderBottom: "6px solid transparent",
                    },
                }),
            );
            const frame = h(
                "div",
                {
                    style: {
                        position: "relative",
                        display: "inline-block",
                        border: "1px solid var(--line-strong)",
                        borderRadius: "var(--radius-sm)",
                        overflow: "hidden",
                        background: "var(--sunken)",
                        minWidth: "240px",
                        minHeight: "120px",
                        cursor: "crosshair",
                        touchAction: "none",
                        userSelect: "none",
                    },
                },
                canvas,
                arrow,
            );

            // Вид карты: во сколько раз приближена и на сколько сдвинута. Метка и
            // стрелка рисуются по этим же числам, поэтому вид держим одним объектом.
            const view = { scale: 1, tx: 0, ty: 0 };
            /** Доли выбранной точки на открытой карте — из них берутся экранные координаты метки. */
            let spot = null;
            /** Границы открытой зоны: без них поворот из экранного вектора не посчитать. */
            let bounds = null;

            // Подпись под координатами: что не так с высотой или что под ней вода.
            const heightNote = () => {
                if (!chosen) return null;
                // plain() показывает текст как есть, поэтому переводим здесь: иначе
                // в английском интерфейсе подпись осталась бы русской.
                if (!Number.isFinite(chosen.z)) return chosen.reason ? t(NO_HEIGHT[chosen.reason]) : null;
                const liquid = chosen.liquid;
                if (!liquid) return null;
                return t("Точка на дне: сверху {1}, её поверхность на {2} (глубина {3}).", {
                    1: t(liquid.type),
                    2: liquid.level.toFixed(2),
                    3: (liquid.level - chosen.z).toFixed(2),
                });
            };

            const showPoint = () => {
                if (!chosen) {
                    mount(readout, "Щёлкните по карте, чтобы поставить точку.");
                    return;
                }
                const note = heightNote();
                mount(
                    readout,
                    plain(
                        "div",
                        {},
                        t("Карта {1} · X {2} · Y {3} · Z {4}", {
                            1: chosen.map,
                            2: chosen.x.toFixed(2),
                            3: chosen.y.toFixed(2),
                            4: Number.isFinite(chosen.z) ? chosen.z.toFixed(2) : "—",
                        }),
                    ),
                    plain(
                        "div",
                        { class: "small muted" },
                        Number.isFinite(chosen.o)
                            ? t("Взгляд на {1}° — потяните от метки, чтобы повернуть.", { 1: orientationDegrees(chosen.o) })
                            : t("Направление взгляда не задано: потяните мышью от метки."),
                    ),
                    note ? plain("div", { class: "small muted" }, note) : null,
                );
            };

            const highlight = () => {
                for (const [id, row] of rows) {
                    const active = activeZone && id === activeZone.id;
                    row.style.background = active ? "var(--accent-soft)" : "";
                    row.style.borderColor = active ? "var(--line-strong)" : "transparent";
                }
            };

            const applyView = () => {
                canvas.style.transform = `translate(${view.tx}px, ${view.ty}px) scale(${view.scale})`;
                // Метку приближение не раздувает: она указатель, а не часть карты.
                marker.style.transform = `scale(${1 / view.scale})`;
                drawArrow();
            };

            /** Не даём карте уехать из рамки: за её краем смотреть не на что. */
            const clampView = () => {
                const width = image.clientWidth * view.scale;
                const height = image.clientHeight * view.scale;
                view.tx = Math.min(0, Math.max(image.clientWidth - width, view.tx));
                view.ty = Math.min(0, Math.max(image.clientHeight - height, view.ty));
            };

            const resetView = () => {
                view.scale = 1;
                view.tx = 0;
                view.ty = 0;
                applyView();
            };

            /** Где метка сейчас на экране, в пикселях рамки: от неё считаются стрелка и захват мышью. */
            const markerScreen = () =>
                spot
                    ? { x: view.tx + spot.fx * image.clientWidth * view.scale, y: view.ty + spot.fy * image.clientHeight * view.scale }
                    : null;

            function drawArrow() {
                const at = markerScreen();
                if (!at || !bounds || !Number.isFinite(chosen?.o)) {
                    arrow.style.display = "none";
                    return;
                }
                // Направление в долях зоны переводим в пиксели картинки: стороны у
                // зоны разной длины, и без этого стрелка смотрела бы мимо.
                const { fdx, fdy } = fractionsFromOrientation(bounds, chosen.o);
                arrow.style.left = `${at.x}px`;
                arrow.style.top = `${at.y}px`;
                arrow.style.transform = `rotate(${Math.atan2(fdy * image.clientHeight, fdx * image.clientWidth)}rad)`;
                arrow.style.display = "block";
            }

            const placeMarker = (fx, fy) => {
                spot = { fx, fy };
                marker.style.left = `${fx * 100}%`;
                marker.style.top = `${fy * 100}%`;
                marker.style.display = "block";
                drawArrow();
            };

            /** Направление взгляда по вектору от метки до курсора. */
            const turnTo = (px, py) => {
                const at = markerScreen();
                if (!at || !bounds || !chosen) return;
                const dx = px - at.x;
                const dy = py - at.y;
                // У самой метки угол скачет от дрожания руки — ждём осмысленного вектора.
                if (Math.hypot(dx, dy) < 8) return;
                chosen.o = orientationFromFractions(bounds, dx / (image.clientWidth * view.scale), dy / (image.clientHeight * view.scale));
                drawArrow();
                showPoint();
            };

            const openZone = async (zone) => {
                activeZone = zone;
                highlight();
                const mine = ++zoneToken;
                marker.style.display = "none";
                arrow.style.display = "none";
                spot = null;
                bounds = null;
                resetView();
                image.removeAttribute("src");
                // Название зоны подставляем через t(): подстановки в перевод попадают
                // как есть, и имя из игры не уйдёт в словарь ключом.
                mount(status, t("Готовим карту зоны «{1}» — первый раз это занимает пару секунд.", { 1: zone.name }));
                try {
                    const answer = await request(ROUTES.zone(zone.id));
                    if (mine !== zoneToken) return;
                    image.src = answer.image ?? `/worldmap/${zone.id}.png`;
                    bounds = answer.bounds ?? null;
                    mount(status, "Щелчок ставит метку и подбирает высоту. Колесо приближает, перетаскивание двигает карту, а если тянуть от метки — задаётся поворот.");
                    // Если выбранная точка попадает в эту зону, сразу показываем её метку:
                    // доля вне 0..1 означает, что точка лежит за краем карты, и метке не место.
                    if (chosen && chosen.map === zone.map) {
                        const place = await request(ROUTES.fraction(zone.id, chosen.x, chosen.y));
                        if (mine !== zoneToken) return;
                        if (place.fx >= 0 && place.fx <= 1 && place.fy >= 0 && place.fy <= 1) placeMarker(place.fx, place.fy);
                    }
                } catch (error) {
                    if (mine !== zoneToken) return;
                    mount(status, h("span", { style: { color: "var(--bad)" } }, error.message));
                }
            };

            /** Ставит точку туда, куда щёлкнули: пиксели рамки → доли карты → запрос координат. */
            const pickAt = async (px, py) => {
                if (!activeZone || !image.getAttribute("src")) return;
                const width = image.clientWidth * view.scale;
                const height = image.clientHeight * view.scale;
                if (width <= 0 || height <= 0) return;
                const fx = Math.min(1, Math.max(0, (px - view.tx) / width));
                const fy = Math.min(1, Math.max(0, (py - view.ty) / height));
                placeMarker(fx, fy);
                const mine = ++pointToken;
                mount(readout, "Считаем координаты…");
                try {
                    const point = await request(ROUTES.point(activeZone.id, fx, fy));
                    if (mine !== pointToken) return;
                    // Поворот переносится на новое место: человек выбрал направление
                    // один раз, а точку двигает, пока не понравится.
                    chosen = { map: point.map, x: point.x, y: point.y, z: point.z, liquid: point.liquid, reason: point.reason, o: chosen?.o };
                    accept.disabled = false;
                    showPoint();
                    drawArrow();
                } catch (error) {
                    if (mine !== pointToken) return;
                    mount(readout, h("span", { style: { color: "var(--bad)" } }, error.message));
                }
            };

            /** Координаты события в пикселях рамки. */
            const inFrame = (event) => {
                const box = frame.getBoundingClientRect();
                return { px: event.clientX - box.left, py: event.clientY - box.top };
            };

            frame.addEventListener(
                "wheel",
                (event) => {
                    if (!image.getAttribute("src")) return;
                    event.preventDefault();
                    const { px, py } = inFrame(event);
                    const next = Math.min(8, Math.max(1, view.scale * (event.deltaY < 0 ? 1.25 : 0.8)));
                    if (next === view.scale) return;
                    // Место под курсором остаётся под курсором: иначе при приближении
                    // карта уезжает, и человек теряет то, во что целился.
                    view.tx = px - (px - view.tx) * (next / view.scale);
                    view.ty = py - (py - view.ty) * (next / view.scale);
                    view.scale = next;
                    clampView();
                    applyView();
                },
                { passive: false },
            );

            // Левая кнопка делает три вещи: потянули по карте — двигаем её, потянули
            // от метки — задаём направление взгляда, просто щёлкнули — ставим точку.
            let drag = null;

            frame.addEventListener("pointerdown", (event) => {
                if (event.button !== 0 || !image.getAttribute("src")) return;
                // Гасим и выделение подписей, и нативное перетаскивание картинки: без
                // этого сдвиг карты и задание поворота идут вперемешку с «копированием»
                // изображения, а курсор превращается в значок переноса файла.
                event.preventDefault();
                const { px, py } = inFrame(event);
                const at = markerScreen();
                const onMarker = Boolean(at && Math.hypot(px - at.x, py - at.y) <= 12);
                drag = { mode: onMarker ? "turn" : "pan", px, py, moved: false };
                frame.setPointerCapture(event.pointerId);
                frame.style.cursor = onMarker ? "crosshair" : "grabbing";
            });

            frame.addEventListener("pointermove", (event) => {
                if (!drag) return;
                const { px, py } = inFrame(event);
                if (Math.abs(px - drag.px) > 3 || Math.abs(py - drag.py) > 3) drag.moved = true;
                if (drag.mode === "turn") {
                    turnTo(px, py);
                    return;
                }
                view.tx += px - drag.px;
                view.ty += py - drag.py;
                drag.px = px;
                drag.py = py;
                clampView();
                applyView();
            });

            frame.addEventListener("pointerup", (event) => {
                if (!drag) return;
                const wasClick = drag.mode === "pan" && !drag.moved;
                drag = null;
                frame.style.cursor = "crosshair";
                if (wasClick) {
                    const { px, py } = inFrame(event);
                    pickAt(px, py);
                }
            });

            frame.addEventListener("pointercancel", () => {
                drag = null;
                frame.style.cursor = "crosshair";
            });

            // Пока картинка не загрузилась, её размер нулевой: метка встанет сама
            // по процентам, а вот стрелку надо пересчитать, когда размер появится.
            image.addEventListener("load", applyView);

            const renderList = () => {
                const needle = search.value.trim().toLowerCase();
                const found = needle
                    ? zones.filter(
                          (zone) =>
                              zone.name.toLowerCase().includes(needle) ||
                              zone.file.toLowerCase().includes(needle) ||
                              String(zone.id) === needle,
                      )
                    : zones;
                rows.clear();
                if (found.length === 0) {
                    mount(list, h("div", { class: "muted small" }, "Ничего не найдено"));
                    return;
                }
                const nodes = [];
                let group = null;
                for (const zone of found) {
                    // Зоны приходят сгруппированными по карте — рисуем заголовок при её смене.
                    if (zone.mapName !== group) {
                        group = zone.mapName;
                        nodes.push(plain("div", { class: "section-title" }, group || t("Карта {1}", { 1: zone.map })));
                    }
                    const row = h(
                        "div",
                        { class: "result-row", onClick: () => openZone(zone) },
                        plain("div", { class: "grow" }, zone.name),
                        h("div", { class: "id" }, zone.id),
                    );
                    rows.set(zone.id, row);
                    nodes.push(row);
                }
                mount(list, ...nodes);
                highlight();
            };

            search.addEventListener("input", debounce(renderList, 160));
            renderList();
            showPoint();
            if (start) openZone(start);
            else mount(status, "Выберите зону слева — её карта появится здесь.");

            accept.addEventListener("click", () => close(chosen));

            return h(
                "div",
                { style: { display: "flex", gap: "var(--s3)", alignItems: "flex-start", flexWrap: "wrap" } },
                h("div", { style: { width: "260px", flex: "none", display: "flex", flexDirection: "column", gap: "6px" } }, search, list),
                h("div", { style: { flex: "1", minWidth: "320px" } }, status, frame, readout),
            );
        },
        footer: (close) => [h("button", { class: "btn", onClick: () => close(null) }, "Отмена"), accept],
    });

    return result ?? null;
}
