// Направление взгляда на карте зоны: экранный вектор ↔ поворот в игре.
//
// Поворот (orientation) существа задают радианами, и вслепую их не подобрать:
// ноль смотрит на север, а дальше угол растёт против часовой стрелки. На карте
// же человек просто тянет мышью в ту сторону, куда существо должно смотреть.
//
// Пересчёт живёт здесь, а не в браузере рядом с мышью, по двум причинам: он
// нужен в обе стороны (вектор → угол при перетаскивании, угол → вектор при
// отрисовке стрелки), и его единственного из всей возни с картой можно
// проверить тестом без окна браузера.
//
// Оси мира и карты не совпадают: в WoW X смотрит на север, Y — на запад,
// поэтому доля по горизонтали картинки отвечает за Y, а по вертикали — за X
// (та же перестановка, что в server/worldmap.mjs). Границы зоны при этом
// убывают: LocLeft больше LocRight, LocTop больше LocBottom, и знак этой
// разницы сам разворачивает вектор куда надо.

/**
 * Поворот по вектору, протянутому мышью.
 * @param {{left: number, right: number, top: number, bottom: number}} bounds границы зоны (WorldMapArea)
 * @param {number} fdx смещение по картинке слева направо, в долях её ширины
 * @param {number} fdy смещение по картинке сверху вниз, в долях её высоты
 * @returns {number} поворот в радианах, 0..2π (0 — на север, π/2 — на запад)
 */
export function orientationFromFractions(bounds, fdx, fdy) {
    const worldX = (bounds.bottom - bounds.top) * fdy;
    const worldY = (bounds.right - bounds.left) * fdx;
    // Приводим к 0..2π остатком, а не условием: при взгляде строго на север
    // atan2 отдаёт минус-ноль, и он доехал бы до датаскрипта как «-0».
    return (Math.atan2(worldY, worldX) + Math.PI * 2) % (Math.PI * 2);
}

/**
 * Обратно: куда на картинке смотрит заданный поворот.
 * Длина вектора не нормируется — на экране стрелке всё равно задают свою длину,
 * а вот соотношение сторон зоны исказило бы направление, если его потерять.
 * @param {{left: number, right: number, top: number, bottom: number}} bounds границы зоны
 * @param {number} orientation поворот в радианах
 * @returns {{fdx: number, fdy: number}} направление в долях картинки
 */
export function fractionsFromOrientation(bounds, orientation) {
    return {
        fdx: Math.sin(orientation) / (bounds.right - bounds.left),
        fdy: Math.cos(orientation) / (bounds.bottom - bounds.top),
    };
}

/** Поворот в градусах — их человек читает глазами, радианы уходят в датаскрипт. */
export function orientationDegrees(orientation) {
    return Math.round((orientation * 180) / Math.PI);
}
