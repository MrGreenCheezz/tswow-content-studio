// Кто на кого ссылается внутри модуля.
//
// Записи модуля связаны локальными ссылками — { local: "<вид>", id: "<идентификатор>" }
// (см. isLocalRef в shared/model.mjs). Настоящие номера присваивает уже tswow при
// сборке, поэтому внутри студии связь живёт только этой парой.
//
// Ищем обходом самого JSON, а не через промежуточное описание (IR): IR строится
// рецептом, теряет по дороге всё, что рецепт не понял, и у сломанной записи не
// строится вовсе. Обход же видит ссылку везде, где она лежит, включая поля, о
// которых этот файл ничего не знает.

import { isLocalRef, KINDS } from "../shared/model.mjs";
import { locText } from "../shared/locales.mjs";
import { loadConfig } from "./config.mjs";
import { listAllEntities } from "./project.mjs";

/** Куда именно смотрит ссылка: params.loot[2].item — так человеку понятно, что править. */
function joinPath(path) {
    return path.reduce((text, step) => (typeof step === "number" ? `${text}[${step}]` : text ? `${text}.${step}` : String(step)), "");
}

/**
 * Обойти значение вглубь и позвать visit на каждой локальной ссылке.
 * Глубина ограничена: запись — это данные формы, а не граф, и уходить дальше
 * незачем; заодно это защита от кольца, если оно когда-нибудь появится.
 */
function walk(value, visit, path = [], depth = 0) {
    if (depth > 12 || value === null || typeof value !== "object") return;
    if (isLocalRef(value)) {
        visit(value, path);
        return;
    }
    if (Array.isArray(value)) {
        value.forEach((item, index) => walk(item, visit, [...path, index], depth + 1));
        return;
    }
    for (const [key, item] of Object.entries(value)) walk(item, visit, [...path, key], depth + 1);
}

/** Подпись записи для сообщения человеку — на любом заполненном языке. */
function labelOf(entity) {
    return locText(entity?.name, loadConfig().primaryLocale) || entity?.id || "";
}

/**
 * Кто в модуле ссылается на запись.
 *
 * @param {string} moduleName
 * @param {string} kind вид записи, на которую ищем ссылки
 * @param {string} id идентификатор записи
 * @returns {Array<{kind: string, id: string, label: string, name: object, path: string}>}
 *   по одному элементу на каждое поле-ссылку; одна запись может встретиться несколько раз
 */
export function dependentsOf(moduleName, kind, id) {
    const wanted = String(id ?? "");
    if (!wanted || !Object.hasOwn(KINDS, kind)) return [];
    const found = [];
    const all = listAllEntities(moduleName);
    for (const entities of Object.values(all)) {
        for (const entity of entities) {
            // Ссылку на саму себя зависимостью не считаем: удаляем-то её целиком.
            if (entity.kind === kind && entity.id === wanted) continue;
            if (entity.broken) continue;
            walk(entity, (ref, path) => {
                if (ref.local !== kind || String(ref.id) !== wanted) return;
                found.push({
                    kind: entity.kind,
                    id: entity.id,
                    label: labelOf(entity),
                    name: entity.name ?? {},
                    path: joinPath(path),
                });
            });
        }
    }
    return found;
}

/**
 * Убрать из записи все ссылки на удаляемую. Возвращает копию и число замен.
 *
 * Ссылка заменяется нулём, а не удаляется вместе со строкой списка: строка могла
 * нести и другие настройки (шанс, количество, цену), и молча выбрасывать их —
 * значит удалять больше, чем просили. Пустая строка списка видна в форме, и
 * генератор о ней предупреждает.
 */
export function stripRefs(entity, kind, id) {
    const wanted = String(id ?? "");
    let replaced = 0;

    const clean = (value, depth = 0) => {
        if (depth > 12 || value === null || typeof value !== "object") return value;
        if (isLocalRef(value)) {
            if (value.local === kind && String(value.id) === wanted) {
                replaced++;
                return 0;
            }
            return value;
        }
        if (Array.isArray(value)) return value.map((item) => clean(item, depth + 1));
        return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clean(item, depth + 1)]));
    };

    return { entity: clean(entity), replaced };
}
