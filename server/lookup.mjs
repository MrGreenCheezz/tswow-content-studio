// Проверка ссылок на игровой контент: существует ли запись и как называется.
//
// Заклинания, звания, фракции, достижения читаются из DBC датасета (быстро,
// база не нужна). Предметы, существа, объекты, задания живут в MySQL и
// доступны, пока запущена консоль tswow. Если базы нет — так и говорим,
// не притворяясь, что «всё найдено».

import { areaIndex, openDbc, spellIndex } from "./dbc.mjs";
import { findWorld, sqlStatus } from "./sql.mjs";
import { normalizeDiagnostic, normalizeDiagnostics } from "../shared/diagnostics.mjs";
import { KINDS } from "../shared/model.mjs";
import { locText } from "../shared/locales.mjs";
import { loadConfig } from "./config.mjs";
import { KIND_RECIPES } from "../shared/recipes/index.mjs";
import { CRITERIA_TYPES } from "../shared/recipes/achievement.mjs";
import { BEHAVIOR_ACTIONS } from "../shared/behaviors.mjs";
import { FIELD_META } from "../shared/effect-help.mjs";

const cache = new Map();

/**
 * Быстрые индексы DBC: id → имя. Если файл не открылся, возвращаем пустую карту
 * с пометкой: иначе любая ссылка этого вида выглядела бы как «записи нет в игре»,
 * хотя на самом деле проверить её нечем.
 */
function dbcMap(name, idColumn, nameColumn, isLoc = true) {
    if (cache.has(name)) return cache.get(name);
    const map = new Map();
    try {
        const dbc = openDbc(name);
        for (let row = 0; row < dbc.rowCount; row++) {
            const id = dbc.number(row, idColumn);
            if (!id) continue;
            map.set(id, isLoc ? dbc.loc(row, nameColumn) : dbc.string(row, nameColumn));
        }
    } catch (error) {
        map.unavailable = `Справочник ${name}.dbc недоступен (${error.message}) — проверить ссылку нечем.`;
    }
    cache.set(name, map);
    return map;
}

/** Ответ по индексу DBC: «нет файла» и «нет записи» — разные вещи. */
function fromDbc(map, id) {
    if (map.unavailable) return { unavailable: true, reason: map.unavailable };
    return { found: map.has(id), name: map.get(id) ?? "" };
}

const spellNames = () => {
    if (cache.has("__spells")) return cache.get("__spells");
    const map = new Map(spellIndex().map((spell) => [spell.id, spell.name]));
    cache.set("__spells", map);
    return map;
};

const RESOLVERS = {
    spell: (id) => ({ source: "dbc", name: spellNames().get(id) }),
    title: (id) => ({ source: "dbc", ...fromDbc(dbcMap("CharTitles", "ID", "Name"), id) }),
    faction: (id) => ({ source: "dbc", ...fromDbc(dbcMap("Faction", "ID", "Name"), id) }),
    achievement: (id) => ({ source: "dbc", ...fromDbc(dbcMap("Achievement", "ID", "Title"), id) }),
    skill: (id) => ({ source: "dbc", ...fromDbc(dbcMap("SkillLine", "ID", "DisplayName"), id) }),
    area: (id) => ({ source: "dbc", name: areaIndex().find((area) => area.id === id)?.name }),
    item: (id) => sqlResolve("item", id),
    creature: (id) => sqlResolve("creature", id),
    gameobject: (id) => sqlResolve("gameobject", id),
    quest: (id) => sqlResolve("quest", id),
};

/** Мировая база: живой MySQL или офлайн-дамп TDB (см. sql.mjs). */
async function sqlResolve(kind, id) {
    try {
        const { item, source, note } = await findWorld(kind, id);
        return { source, name: item?.name, note: note ?? "" };
    } catch (error) {
        return { source: "sql", unavailable: true, reason: error.message };
    }
}

/**
 * @param {string} kind spell|item|creature|gameobject|quest|title|faction|achievement|skill
 * @returns {Promise<{kind, id, found: boolean|null, name: string, note: string, source?: string}>}
 */
export async function lookup(kind, rawId) {
    const id = Number(rawId) || 0;
    // Вид ссылки приходит из адреса запроса: «constructor» и «__proto__» — не виды
    const resolver = Object.hasOwn(RESOLVERS, kind) ? RESOLVERS[kind] : undefined;
    if (!id || !resolver) return { kind, id, found: null, name: "", note: "" };
    const key = `${kind}:${id}`;
    if (cache.has(key)) return cache.get(key);
    const result = await resolver(id);
    const answer = result.unavailable
        ? { kind, id, found: null, name: "", note: result.reason || "База данных не запущена — проверить нельзя" }
        : {
              kind,
              id,
              found: Boolean(result.name),
              name: result.name ?? "",
              note: result.name ? result.note ?? "" : `Запись с таким номером не найдена${result.source === "tdb" ? " (проверено по дампу TDB — свой контент базы там не виден)" : ""}`,
              source: result.source,
          };
    // Ответы «база недоступна» не кэшируем: она может подняться. Ответы дампа —
    // тоже не навсегда: живая база знает больше (в ней ваш контент).
    if (!result.unavailable && result.source !== "tdb") cache.set(key, answer);
    return answer;
}

export async function lookupMany(list) {
    const items = (Array.isArray(list) ? list : []).slice(0, 500);
    return Promise.all(items.map((entry) => lookup(entry.kind, entry.id)));
}

export function resetLookups() {
    cache.clear();
}

// ── Сбор ссылок из сущности ─────────────────────────────────────────────────

/** Регистры generic-редактора → вид ссылки. */
const REGISTRY_KIND = {
    Spells: "spell",
    Items: "item",
    CreatureTemplates: "creature",
    Titles: "title",
    Factions: "faction",
    Achievements: "achievement",
    SkillLines: "skill",
};

function push(list, kind, id, where, path = "") {
    if (id && typeof id === "object" && id.local) return; // запись этого же модуля
    const number = Number(id) || 0;
    if (number > 0) list.push({ kind, id: number, where, path });
}

function pointerSegment(value) {
    return String(value).replace(/~/g, "~0").replace(/\//g, "~1");
}

/**
 * IR хранит уже преобразованные ссылки, а Problems Center должен открыть поле
 * исходного JSON. Для простых числовых ссылок путь можно восстановить без
 * догадок: используем его только когда значение встречается ровно один раз.
 * Неоднозначный результат безопаснее оставить на уровне записи.
 */
function uniqueReferencePath(entity, id) {
    const matches = [];
    const visit = (value, path) => {
        if (value === null || value === undefined) return;
        if (typeof value === "object") {
            if (!Array.isArray(value) && value.local) return;
            for (const [key, child] of Object.entries(value)) visit(child, `${path}/${pointerSegment(key)}`);
            return;
        }
        if ((typeof value === "number" || typeof value === "string") && String(value).trim() && Number(value) === id) matches.push(path);
    };
    if (Number(entity.target) === id) matches.push("/target");
    if (Number(entity.parent) === id) matches.push("/parent");
    visit(entity.params, "/params");
    const unique = [...new Set(matches)];
    return unique.length === 1 ? unique[0] : "";
}

/**
 * Все внешние ссылки сущности: [{kind, id, where}].
 * Работает по IR (уже нормализованные значения) плюс по полям, которые в IR
 * не попадают (например, обучение у тренера).
 */
export function collectReferences(entity, ir) {
    const refs = [];
    const label = locText(entity.name, loadConfig().primaryLocale) || entity.id;
    // Правка игровой записи — тоже ссылка: её видно в панели «на что ссылается».
    if (entity.kind !== "generic" && entity.mode === "modify") push(refs, entity.kind, entity.target, "правится запись игры", "/target");
    switch (entity.kind) {
        case "spell": {
            push(refs, "spell", ir.parent, "заклинание-основа");
            for (const effect of ir.effects ?? []) {
                for (const [field, value] of Object.entries(effect.fields ?? {})) {
                    const meta = FIELD_META[field];
                    if (meta?.kind) push(refs, meta.kind, value, `эффект «${effect.comment || effect.type}» → ${meta.label}`);
                }
                if (effect.miscValueA && /SUMMON|TRANSFORM|MOUNTED/.test(`${effect.type} ${effect.aura ?? ""}`)) {
                    push(refs, "creature", effect.miscValueA, `эффект «${effect.comment || effect.type}» → существо`);
                }
            }
            if (ir.learn?.trainer) push(refs, "creature", ir.learn.trainer, "тренер");
            if (ir.learn?.skillLine) push(refs, "skill", ir.learn.skillLine, "вкладка книги заклинаний");
            break;
        }
        case "item": {
            push(refs, "item", ir.parent, "предмет-основа");
            for (const spell of ir.spells ?? []) push(refs, "spell", spell.spell, "заклинание предмета");
            break;
        }
        case "classkit": {
            for (const entry of ir.items ?? []) push(refs, "item", entry.item, "стартовый предмет");
            for (const entry of ir.gear ?? []) push(refs, "item", entry.item, "стартовая экипировка");
            for (const entry of ir.spells ?? []) push(refs, "spell", entry.spell, "стартовое заклинание");
            for (const talent of ir.talents ?? []) push(refs, "spell", talent.spell, "талант");
            for (const row of ir.loot ?? []) push(refs, "item", row.item, "добыча точки сбора");
            if (ir.spell) push(refs, "spell", ir.spell, "заклинание");
            if (ir.creature) push(refs, "creature", ir.creature, "существо-модель");
            break;
        }
        case "creature": {
            push(refs, "creature", ir.parent, "существо-основа");
            for (const entry of ir.vendorItems ?? []) {
                push(refs, "item", entry.item, "товар");
                for (const token of entry.cost?.items ?? []) push(refs, "item", token.item, "жетон-цена товара");
            }
            for (const entry of ir.trainer?.spells ?? []) push(refs, "spell", entry.spell, "обучение");
            for (const list of ["loot", "skinningLoot", "pickpocketLoot"]) for (const row of ir[list] ?? []) push(refs, "item", row.item, "добыча");
            for (const rule of ir.behaviors ?? []) {
                const spec = BEHAVIOR_ACTIONS.find((action) => action.value === rule.action);
                for (const param of spec?.params ?? []) if (param.kind) push(refs, param.kind, rule.params?.[param.name], `поведение: ${spec.label}`);
            }
            for (const option of ir.gossip?.options ?? []) {
                if (option.quest) push(refs, "quest", option.quest, "диалог: задание");
                if (option.spell) push(refs, "spell", option.spell, "диалог: заклинание");
            }
            break;
        }
        case "gameobject": {
            push(refs, "gameobject", ir.parent, "объект-основа");
            for (const row of ir.loot ?? []) push(refs, "item", row.item, "содержимое");
            if (ir.goober?.spell) push(refs, "spell", ir.goober.spell, "заклинание при использовании");
            if (ir.lock?.key) push(refs, "item", ir.lock.key, "ключ замка");
            break;
        }
        case "world": {
            if (ir.mode === "fishing") {
                push(refs, "area", ir.area, "зона рыбалки");
                for (const row of ir.loot ?? []) push(refs, "item", row.item, "улов");
            }
            if (ir.mode === "flight-path") {
                push(refs, "creature", ir.mount, "маунт маршрута");
                if (ir.flightMasters) push(refs, "creature", ir.flightMasterTemplate, "образец распорядителя полётов");
            }
            break;
        }
        case "quest": {
            push(refs, "creature", ir.starter, "кто выдаёт");
            push(refs, "creature", ir.ender, "кому сдавать");
            for (const entry of ir.objectives?.creatures ?? []) push(refs, "creature", entry.id, "цель: убить");
            for (const entry of ir.objectives?.items ?? []) push(refs, "item", entry.item, "цель: принести");
            for (const entry of ir.rewards?.items ?? []) push(refs, "item", entry.item, "награда");
            for (const entry of ir.rewards?.choiceItems ?? []) push(refs, "item", entry.item, "награда на выбор");
            if (ir.startItem) push(refs, "item", ir.startItem, "стартовый предмет");
            break;
        }
        case "profession": {
            if (ir.mode === "craft") {
                push(refs, "item", ir.output, "создаваемый предмет");
                for (const reagent of ir.reagents ?? []) push(refs, "item", reagent.item, "реагент");
                push(refs, "skill", ir.professionId, "профессия");
            }
            break;
        }
        case "achievement": {
            for (const criteria of ir.criteria ?? []) {
                const spec = CRITERIA_TYPES.find((entry) => entry.value === criteria.type);
                for (const param of spec?.params ?? []) if (param.kind) push(refs, param.kind, criteria.params?.[param.name], `условие: ${spec.label}`);
            }
            push(refs, "item", ir.rewardItem, "награда: предмет");
            push(refs, "title", ir.rewardTitle, "награда: звание");
            if (ir.mail) push(refs, "creature", ir.mail.sender, "отправитель письма");
            break;
        }
        case "generic": {
            const kind = REGISTRY_KIND[entity.registry] ?? (String(entity.registry).startsWith("GameObjectTemplates.") ? "gameobject" : "");
            if (kind && entity.mode === "modify") push(refs, kind, entity.target, "изменяемая запись");
            if (kind && entity.parent) push(refs, kind, entity.parent, "запись-основа");
            break;
        }
        default:
            break;
    }
    const sourceEntity = {
        kind: String(entity.kind ?? ""),
        id: String(entity.id ?? ""),
        label: String(label ?? ""),
    };
    return refs.map((ref) => ({
        ...ref,
        path: ref.path || uniqueReferencePath(entity, ref.id),
        entity: label,
        sourceEntity,
        sourceEntityKind: sourceEntity.kind,
        sourceEntityId: sourceEntity.id,
        sourceEntityLabel: sourceEntity.label,
    }));
}

/** Проверка всех ссылок набора сущностей → список проблем. */
export async function checkReferences(entities, buildIR) {
    const problems = [];
    let unavailable = false;
    let offline = false;
    let checked = 0;
    const unavailableReasons = new Set();
    for (const kind of Object.keys(KINDS)) {
        for (const entity of entities[kind] ?? []) {
            if (entity.broken || entity.enabled === false) continue;
            let ir;
            try {
                ir = buildIR(entity);
            } catch {
                continue;
            }
            for (const ref of collectReferences(entity, ir)) {
                const result = await lookup(ref.kind, ref.id);
                if (result.found === null) {
                    if (result.note) {
                        unavailable = true;
                        unavailableReasons.add(result.note);
                    }
                    continue;
                }
                checked++;
                if (result.source === "tdb") offline = true;
                if (!result.found) problems.push({ ...ref, message: `${KIND_LABEL[ref.kind] ?? ref.kind} №${ref.id} не найден(а)` });
            }
        }
    }
    const diagnostics = problems.map((problem) =>
        normalizeDiagnostic(problem, {
            severity: "warning",
            code: "REFERENCE_NOT_FOUND",
            path: problem.path,
            hint: problem.where,
            source: "references",
        }),
    );
    if (unavailable) {
        diagnostics.push(
            normalizeDiagnostic([...unavailableReasons].join(" "), {
                severity: "warning",
                code: "REFERENCE_CHECK_UNAVAILABLE",
                source: "references",
            }),
        );
    }
    if (offline) {
        diagnostics.push(
            normalizeDiagnostic("Предметы, существа и объекты проверены по дампу TDB (консоль tswow не запущена): записи ваших модулей и правки базы там не видны.", {
                severity: "info",
                code: "REFERENCE_CHECK_OFFLINE",
                source: "references",
            }),
        );
    }
    return { problems, checked, unavailable, offline, sql: sqlStatus(), diagnostics: normalizeDiagnostics(diagnostics) };
}

const KIND_LABEL = {
    spell: "Заклинание",
    item: "Предмет",
    creature: "Существо",
    gameobject: "Игровой объект",
    title: "Звание",
    faction: "Фракция",
    achievement: "Достижение",
    skill: "Навык",
    quest: "Задание",
    area: "Зона",
};

// Тише линтер: KIND_RECIPES нужен только чтобы гарантировать загрузку модулей рецептов.
void KIND_RECIPES;
