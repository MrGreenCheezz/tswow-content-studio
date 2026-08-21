// Печать кода раздела «Мир и события»: игровые события, рыбалка, маршруты полётов.

import { constantName, quote } from "../../shared/model.mjs";
import { entryExpression, hasId, hasLoc, idOf, locLabel, locLiteral, modifyBanner, Writer } from "./emit.mjs";
import { LOCALES, normalizeLoc } from "../../shared/locales.mjs";
import { checkLoot } from "../../shared/loot-sim.mjs";

/**
 * Подпись распорядителя полётов на языках, где известно принятое в игре звание.
 * Название площадки берётся на том же языке: смешивать «Flugmeister» с русским
 * названием площадки хуже, чем не писать немецкую подпись вовсе.
 */
const FLIGHT_MASTER = { ru: "Распорядитель полётов", en: "Flight Master", de: "Flugmeister", fr: "Maître de vol", es: "Maestro de vuelo" };

/** Подпись «звание: площадка» по всем языкам, где есть и название площадки, и звание. */
function flightMasterSubname(name) {
    const filled = normalizeLoc(name);
    const out = {};
    for (const { code } of LOCALES) {
        if (filled[code] && FLIGHT_MASTER[code]) out[code] = `${FLIGHT_MASTER[code]}: ${filled[code]}`;
    }
    return out;
}

const pos = (point) => `{ map: ${point.map}, x: ${point.x}, y: ${point.y}, z: ${point.z}, o: ${point.o ?? 0} }`;

/**
 * Пустое поле — это не ноль: у шанса и количества свои значения по умолчанию.
 * Такая же мерка стоит в симуляторе добычи (shared/loot-sim.mjs): прогон и
 * напечатанный код обязаны считать одну и ту же строку одинаково.
 */
function numberOr(value, fallback) {
    if (value === undefined || value === null || value === "") return fallback;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * Числа строки добычи. Строка приходит не только из формы: её мог написать
 * прежний выпуск студии или человек руками в content/*.json, и полей там может
 * не быть вовсе. Сырое поле означало бы `addItem(123, undefined, undefined,
 * undefined)` — а это уже не кривая добыча, а падение tsc на сборке модуля.
 *
 * Значения по умолчанию — те же, что подставляет форма: шанс 100 %, одна штука,
 * без группы. Количество округляется до целого (дробных штук в игре не бывает),
 * «до» по умолчанию равно «от» — иначе строка с одним заполненным «от» тихо
 * превратилась бы в «от трёх до одной».
 */
function lootNumbers(row) {
    const min = Math.max(0, Math.round(numberOr(row?.min, 1)));
    return {
        chance: numberOr(row?.chance, 100),
        min,
        max: Math.max(0, Math.round(numberOr(row?.max, min))),
        group: Math.max(0, Math.trunc(numberOr(row?.group, 0))),
    };
}

/** Строки добычи с поддержкой групп («выпадает один из»). */
export function lootCall(row, ctx) {
    const { chance, min, max, group } = lootNumbers(row);
    const args = [idOf(row?.item, ctx), chance, min, max];
    if (group > 0) args.push("false", group);
    return `addItem(${args.join(", ")})`;
}

/**
 * Придирки к таблице добычи — ровно те, что висят под таблицей в форме
 * (checkLoot из shared/loot-sim.mjs). Собранный модуль их прежде не показывал:
 * недостижимая строка, строка без предмета и «от» больше «до» компилируются
 * прекрасно, а добыча получается не та, и без открытия формы это не видно.
 *
 * @param {string} table название таблицы: у существа их три (труп, шкура,
 *   карманы), и без него непонятно, к какой из них придирка.
 */
export function lootWarnings(rows, label, warnings, table = "") {
    for (const problem of checkLoot(rows)) {
        warnings.push(table ? `«${label}», таблица «${table}»: ${problem.text}` : `«${label}», таблица добычи: ${problem.text}`);
    }
}

export function emitWorld(ir, _catalog, _moduleName, warnings = []) {
    const writer = new Writer();
    const ctx = { imports: new Set() };
    const label = locLabel(ir.name, ir.id);
    const done = (variable, imports = ["std"]) => ({ variable, code: writer.text(), imports, crossImports: [...ctx.imports] });

    switch (ir.mode) {
        case "game-event": {
            const variable = constantName("WORLD", ir.id);
            writer.banner(label, ir.comment);
            modifyBanner(ir, writer);
            writer.line(`export const ${variable} = ${entryExpression(ir, "std.GameEvents", ["MODULE", quote(ir.id)])};`);
            writer.line(`${variable}.row.description.set(${quote(locLabel(ir.name, ir.id))}); // у события нет имени — только описание в базе`);
            writer.line(`${variable}.Type.${ir.worldEvent ? "WORLD_EVENT" : "NORMAL"}.set();`);
            switch (ir.schedule) {
                case "yearly":
                    writer.line(`// Ежегодно: месяц, день, час, минута начала`);
                    writer.line(`${variable}.Occurrence.setYearly(${ir.month}, ${ir.day}, ${ir.hour}, ${ir.minute});`);
                    break;
                case "weekly":
                    writer.line(`${variable}.Occurrence.setWeekly(${quote(ir.weekday)}, ${ir.hour}, ${ir.minute});`);
                    break;
                case "daily":
                    writer.line(`${variable}.Occurrence.setDaily(${ir.hour}, ${ir.minute});`);
                    break;
                case "hourly":
                    writer.line(`${variable}.Occurrence.setHourly(${ir.hour}, ${ir.minute});`);
                    break;
                case "once":
                default: {
                    writer.line("// Разовое событие: начало и конец по датам, период — больше срока жизни события");
                    writer.line(`${variable}.Occurrence.StartDate.set(${ir.year}, ${ir.month}, ${ir.day}, ${ir.hour}, ${ir.minute});`);
                    writer.line(`${variable}.Occurrence.EndDate.set(${ir.year + 1}, ${ir.month}, ${ir.day}, ${ir.hour}, ${ir.minute});`);
                    writer.line(`${variable}.Occurrence.Period.set(10, "YEARS"); // период заведомо больше окна — событие не повторится`);
                    break;
                }
            }
            writer.line(`${variable}.Duration.set(${ir.durationHours}, "HOURS");`);
            if (ir.schedule === "daily" && ir.durationHours >= 24) warnings.push(`«${label}»: ежедневное событие длится ${ir.durationHours} ч — это не короче суток, событие никогда не закончится.`);
            if (ir.schedule === "weekly" && ir.durationHours >= 168) warnings.push(`«${label}»: еженедельное событие длится дольше недели.`);
            writer.line(`// Привязка: у существ и объектов есть поле «появляется только во время события», у заданий — «доступно только во время события» (выдача включается вместе с событием у NPC-стартера).`);
            return done(variable);
        }
        case "fishing": {
            const variable = constantName("WORLD", ir.id);
            writer.banner(label, ir.comment);
            if (!ir.area) warnings.push(`«${label}»: не выбрана зона — добыча рыбалки не привязана.`);
            if (ir.loot.length === 0) warnings.push(`«${label}»: список улова пуст.`);
            lootWarnings(ir.loot, label, warnings);
            writer.line(`// Таблица рыбалки зоны ${ir.area}: номер таблицы = номер зоны (AreaTable)`);
            writer.line(`export const ${variable} = std.Loot.Fishing.load(${ir.area});`);
            if (ir.replace) {
                writer.line("// Существующие строки удаляем: улов задаётся заново");
                writer.line(`for (const row of ${variable}.rows) (row as any).delete(); // у строк добычи delete() есть, но не в типе`);
            }
            for (const row of ir.loot) writer.line(`${variable}.${lootCall(row, ctx)};`);
            if (ir.skill > 0) {
                writer.line(`// Минимальный навык рыбалки в зоне (skill_fishing_base_level)`);
                writer.line(`std.Areas.load(${ir.area}).Fishing.Skill.set(${ir.skill});`);
            }
            return done(variable);
        }
        case "flight-path": {
            const variable = constantName("WORLD", ir.id);
            writer.banner(label, ir.comment);
            if (!ir.start || !ir.end) {
                warnings.push(`«${label}»: нужны обе площадки (по одной точке у А и Б).`);
                writer.line(`// Маршрут не собран: не заданы точки площадок.`);
                return done(constantName("WORLD", ir.id));
            }
            const vertices = [ir.start, ...ir.points, ir.end];
            writer.line("// Двусторонний маршрут: первая и последняя точки становятся площадками (TaxiNodes),");
            writer.line("// остальные — путь полёта. Стоимость в меди, маунт 0 — грифон/виверна по умолчанию.");
            writer.line(`export const ${variable} = std.Taxi.createBi(MODULE, ${quote(ir.id)}, "FLIGHTPATH", ${ir.costCopper}, ${ir.mount}, [`);
            for (const point of vertices) writer.line(`    ${pos(point)},`);
            writer.line("], true);");
            if (hasLoc(ir.startName)) writer.line(`${variable}.StartName.set(${locLiteral(ir.startName)});`);
            if (hasLoc(ir.endName)) writer.line(`${variable}.EndName.set(${locLiteral(ir.endName)});`);
            if (ir.points.length === 0) warnings.push(`«${label}»: без промежуточных точек маунт полетит по прямой — сквозь горы.`);
            if (ir.flightMasters) {
                writer.blank();
                writer.line("// Распорядители полётов: копии существа-образца рядом с площадками (связь с площадкой — по расстоянию).");
                [["a", ir.start, ir.startName], ["b", ir.end, ir.endName]].forEach(([suffix, point, name]) => {
                    const npc = constantName("WORLD", `${ir.id}-fm-${suffix}`);
                    writer.line(`export const ${npc} = std.CreatureTemplates.create(MODULE, ${quote(`${ir.id}-flightmaster-${suffix}`)}, ${ir.flightMasterTemplate});`);
                    if (hasLoc(name)) writer.line(`${npc}.Subname.set(${locLiteral(flightMasterSubname(name))});`);
                    writer.line(`${npc}.NPCFlags.set(["GOSSIP", "FLIGHT_MASTER"]);`);
                    writer.line(`${npc}.Spawns.add(MODULE, ${quote(`${ir.id}-flightmaster-${suffix}-spawn`)}, [${pos(point)}]);`);
                });
            }
            return done(variable);
        }
        default:
            throw new Error(`Неизвестный рецепт раздела «Мир»: ${ir.mode}`);
    }
}

// hasId импортирован для будущих проверок ссылок; сейчас все ссылки раздела числовые.
void hasId;
