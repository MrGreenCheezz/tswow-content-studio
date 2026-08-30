// Сборка готовых файлов датаскриптов из сущностей контента.

import { diagnosticsFromLegacy, normalizeDiagnostic, normalizeDiagnostics } from "../../shared/diagnostics.mjs";
import { isLocalRef, KINDS, localConstant, quote, slugify } from "../../shared/model.mjs";
import { KIND_RECIPES, recipeDefaults, requiredDiagnostics } from "../../shared/recipes/index.mjs";
import { loadConfig } from "../config.mjs";
import { buildEntityCatalog } from "../catalog/entities.mjs";
import { emitAchievement } from "./achievement.mjs";
import { emitClasskit } from "./classkit.mjs";
import { emitCreature } from "./creature.mjs";
import { fileHeader, localizeCode, locLabel } from "./emit.mjs";
import { emitGameObject } from "./gameobject.mjs";
import { emitGeneric } from "./generic.mjs";
import { emitItem } from "./item.mjs";
import { emitProfession } from "./profession.mjs";
import { emitQuest } from "./quest.mjs";
import { emitSpell } from "./spell.mjs";
import { emitWorld } from "./world.mjs";

/** Универсальная запись любого реестра — печатается по описанию из типов tswow. */
function emitRegistryEntry(ir, catalog, _moduleName, warnings) {
    const registry = buildEntityCatalog().registries.find((entry) => entry.name === ir.registry);
    if (!registry) throw new Error(`Реестр «${ir.registry}» не найден в этой версии tswow.`);
    return emitGeneric(ir, registry, warnings, catalog);
}

const EMITTERS = {
    spell: emitSpell,
    item: emitItem,
    creature: emitCreature,
    gameobject: emitGameObject,
    quest: emitQuest,
    profession: emitProfession,
    achievement: emitAchievement,
    classkit: emitClasskit,
    world: emitWorld,
    generic: emitRegistryEntry,
};

function diagnosticEntity(kind, entity) {
    return {
        kind: String(kind ?? entity?.kind ?? ""),
        id: String(entity?.id ?? ""),
        label: locLabel(entity?.name, entity?.id),
    };
}

function pointerSegment(value) {
    return String(value).replace(/~/g, "~0").replace(/\//g, "~1");
}

function jsonPointer(segments) {
    return segments.length ? `/${segments.map(pointerSegment).join("/")}` : "";
}

/** Required blockers одной recipe-записи без запуска emitter или тяжёлого каталога. */
export function requiredFieldDiagnostics(entity, kind = entity?.kind, options = {}) {
    const recipes = KIND_RECIPES[kind];
    if (!recipes) return [];
    const primaryLocale = options.primaryLocale ?? loadConfig().primaryLocale;
    const recipe = recipes?.recipes.find((item) => item.id === entity?.recipe) ?? recipes?.recipes[0];
    const diagnosticEntity = { ...entity, kind };
    const common = requiredDiagnostics(
        { fields: recipes.common ?? [] },
        entity ?? {},
        diagnosticEntity,
        { pathPrefix: [], primaryLocale },
    );
    if (!recipe) return common;
    const values = { ...recipeDefaults(recipe), ...(entity?.params ?? {}) };
    return [
        ...common,
        ...requiredDiagnostics(recipe, values, diagnosticEntity, { pathPrefix: ["params"], primaryLocale }),
    ];
}

/** Промежуточное описание для сущности любого типа. */
export function buildIR(entity) {
    if (entity.kind === "generic") {
        return {
            kind: "generic",
            id: entity.id,
            label: locLabel(entity.name, entity.id),
            registry: entity.registry,
            mode: entity.mode === "modify" ? "modify" : "create",
            target: Number(entity.target) || 0,
            parent: Number(entity.parent) || 0,
            createExtra: entity.params?.createExtra ?? {},
            values: entity.params?.values ?? {},
            lists: entity.params?.lists ?? {},
            effectOverrides: entity.params?.effectOverrides ?? [],
            comment: entity.params?.comment ?? "",
        };
    }
    const recipes = KIND_RECIPES[entity.kind];
    if (!recipes) throw new Error(`Тип контента «${entity.kind}» пока не поддерживается конструктором.`);
    const ir = recipes.build(entity);
    // Правка игрового оригинала: тот же рецепт, но запись загружается (std.X.load),
    // а не создаётся заново. tswow это разрешает у всех реестров.
    //
    // Признак кладётся в отдельное поле: ir.mode у разделов «Мир», «Профессии»
    // и «Классы» занят вариантом рецепта («game-event», «craft», «talent-tree»),
    // и запись «modify» туда ломала бы выбор ветки в генераторе.
    if (entity.mode === "modify" && Number(entity.target) > 0) {
        ir.edit = true;
        ir.editTarget = Number(entity.target);
        ir.parent = 0;
    }
    return ir;
}

/** Код одной сущности (для предпросмотра). */
export function emitEntity(entity, catalog, moduleName) {
    const warnings = [];
    const emitter = EMITTERS[entity.kind];
    if (!emitter) throw new Error(`Тип контента «${entity.kind}» пока не поддерживается конструктором.`);
    const ir = buildIR(entity);
    // Замечания рецепта (незаполненное обязательное поле, ссылка не того рода)
    // печатаются в комментарий записи, но в предпросмотре формы человек смотрит
    // на список предупреждений, а не вычитывает комментарии. Сборка модуля их
    // поднимает — пусть и одиночный предпросмотр делает то же.
    for (const note of ir.notes ?? []) warnings.push(`«${locLabel(entity.name, entity.id)}»: ${note}`);
    const result = emitter(ir, catalog, moduleName, warnings);
    // Правка игровой записи должна менять только то, что человек тронул: рецепт
    // подставляет свои значения по умолчанию, и без этой чистки правка Хоггера
    // сбросила бы ему уровень, фракцию и всё остальное к заготовке рецепта.
    if (entity.kind !== "generic" && ir.edit) {
        result.code = onlyChanged(result.code, baselineCode(entity, catalog, moduleName));
        // Рецепт мог правку не поддержать (у него своя процедура создания) — скажем
        // прямо. Ищем именно загрузку нашей записи: у иных рецептов есть свои load()
        // (профессия у рецепта крафта, зона у рыбного места), и они правкой не считаются.
        if (!result.code.includes(`.load(${ir.editTarget})`)) {
            warnings.push(`«${locLabel(entity.name, entity.id)}»: этот рецепт правит запись не через load — код создаёт новую запись, а не меняет игровую. Снимите режим правки.`);
        }
    }
    const recipeDiagnostics = normalizeDiagnostics(ir.diagnostics);
    const requiredWarnings = new Set(
        recipeDiagnostics
            .filter((diagnostic) => diagnostic.code === "REQUIRED_FIELD")
            .map((diagnostic) => `«${locLabel(entity.name, entity.id)}»: ${diagnostic.message}`),
    );
    const diagnostics = [
        ...recipeDiagnostics,
        ...diagnosticsFromLegacy(
            { warnings: warnings.filter((warning) => !requiredWarnings.has(warning)) },
            {
                source: "preflight",
                warningCode: "GENERATION_WARNING",
                entity: diagnosticEntity(entity.kind, entity),
            },
        ),
    ];
    return { ...result, warnings, diagnostics, ir };
}

/** Тот же рецепт с нетронутыми значениями — с чем сравнивать правку. */
function baselineCode(entity, catalog, moduleName) {
    try {
        const recipes = KIND_RECIPES[entity.kind];
        const recipe = recipes?.recipes.find((item) => item.id === entity.recipe) ?? recipes?.recipes[0];
        if (!recipe) return "";
        // Название печатается, только если его просили сменить в игре: обычно это
        // подпись для списка студии, а не новое имя записи.
        const name = entity.renameInGame ? { ru: "", en: "" } : entity.name;
        const plain = { ...entity, name, description: entity.renameInGame ? { ru: "", en: "" } : entity.description, params: recipeDefaults(recipe) };
        return EMITTERS[entity.kind](buildIR(plain), catalog, moduleName, []).code;
    } catch {
        // Не вышло — лучше напечатать всё, чем потерять правку.
        return "";
    }
}

/**
 * Куски кода: строка-предложение или блок в фигурных скобках целиком.
 * Резать блоки построчно нельзя — получится незакрывающийся код.
 */
function chunks(code) {
    const lines = String(code).split("\n");
    const out = [];
    let buffer = [];
    let depth = 0;
    for (const line of lines) {
        buffer.push(line);
        depth += (line.match(/[({[]/g) ?? []).length - (line.match(/[)}\]]/g) ?? []).length;
        if (depth <= 0) {
            out.push(buffer.join("\n"));
            buffer = [];
            depth = 0;
        }
    }
    if (buffer.length) out.push(buffer.join("\n"));
    return out;
}

/** Оставить только те куски, которых нет в «нетронутом» варианте. */
function onlyChanged(code, baseline) {
    if (!baseline) return code;
    const seen = new Map();
    for (const chunk of chunks(baseline)) {
        const key = chunk.trim();
        seen.set(key, (seen.get(key) ?? 0) + 1);
    }
    const kept = [];
    let header = true;
    for (const chunk of chunks(code)) {
        const key = chunk.trim();
        // Шапка (комментарии рецепта и сама строка load) остаётся всегда.
        if (header) {
            kept.push(chunk);
            if (key.includes("export const")) header = false;
            continue;
        }
        const left = seen.get(key) ?? 0;
        if (left > 0 && key !== "") {
            seen.set(key, left - 1);
            continue;
        }
        kept.push(chunk);
    }
    return kept.join("\n").replace(/\n{3,}/g, "\n\n");
}

/** Идентификаторы записей ЭТОГО ЖЕ раздела, на которые ссылается запись. */
function localRefsOf(entity, kind) {
    const found = new Map();
    for (const ref of allLocalRefsOf(entity)) {
        if (ref.kind === kind && !found.has(ref.id)) found.set(ref.id, ref);
    }
    return [...found.values()];
}

/**
 * Идентификаторы, которые действительно экспортирует emitter записи.
 * Заклинание с рангами экспортирует и алиас базового id, и отдельные
 * константы `id-rank-N`; последние нельзя считать «отсутствующими» при
 * проверке локальных ссылок.
 */
function generatedIdsOf(entity, kind) {
    const baseId = slugify(entity.id ?? "");
    const ids = [{ id: baseId, virtual: false }];
    if (kind !== "spell") return ids;
    // buildSpellIR отбрасывает ранги с scale <= 0, а emitter после этого
    // перенумеровывает оставшиеся с единицы — повторяем именно этот порядок.
    const ranks = (Array.isArray(entity.ranks) ? entity.ranks : []).filter((rank) => {
        if (!rank) return false;
        return (Number.isFinite(Number(rank.scale)) ? Number(rank.scale) : 100) > 0;
    });
    ranks.forEach((rank, index) => {
        ids.push({ id: slugify(`${entity.id}-rank-${index + 1}`), virtual: true });
    });
    return ids;
}

/** Все локальные ссылки записи, включая ссылки между разными разделами. */
function allLocalRefsOf(entity) {
    const refs = [];
    const visit = (value, path) => {
        if (!value || typeof value !== "object") return;
        if (isLocalRef(value)) {
            refs.push({ kind: String(value.local), id: slugify(value.id), rawId: String(value.id), path: jsonPointer(path) });
            return;
        }
        for (const [key, item] of Object.entries(value)) visit(item, [...path, key]);
    };
    visit(entity, []);
    return refs;
}

/**
 * Проверки, которые нельзя оставлять предупреждениями: ссылка на выключенную
 * или отсутствующую запись ломает сгенерированный модуль, а совпавший id
 * создаёт две одинаковые константы. Проверяем только записи, прошедшие
 * фильтр enabled/broken в inspectGenerationInput.
 */
function localRefIntegrityErrors(entities) {
    const errors = [];
    const available = new Map(); // kind → generated id → owners
    for (const [kind, list] of Object.entries(entities)) {
        const ids = new Map();
        available.set(kind, ids);
        for (const entity of list) {
            for (const generated of generatedIdsOf(entity, kind)) {
                if (!ids.has(generated.id)) ids.set(generated.id, []);
                ids.get(generated.id).push({ entity, virtual: generated.virtual });
            }
        }
    }

    for (const [kind, ids] of available) {
        for (const [id, owners] of ids) {
            if (owners.length < 2) continue;
            const labels = owners.map(({ entity }) => locLabel(entity.name, entity.id));
            const firstOwner = owners[0].entity;
            errors.push({
                severity: "error",
                code: "DUPLICATE_ID",
                kind,
                id,
                entity: labels[0],
                diagnosticEntity: diagnosticEntity(kind, firstOwner),
                path: "/id",
                owners: owners.map(({ entity, virtual }) => ({
                    id: String(entity.id ?? ""),
                    entity: locLabel(entity.name, entity.id),
                    virtual,
                })),
                message: `Идентификатор «${id}» раздела «${KINDS[kind]?.label ?? kind}» генерируется несколькими записями: ${labels.join(", ")}.`,
            });
        }
    }

    for (const [kind, list] of Object.entries(entities)) {
        for (const source of list) {
            const sourceLabel = locLabel(source.name, source.id);
            const seen = new Set();
            for (const ref of allLocalRefsOf(source)) {
                const key = `${ref.kind}|${ref.id}`;
                if (seen.has(key)) continue;
                seen.add(key);
                const targets = available.get(ref.kind)?.get(ref.id);
                if (targets?.length) continue;
                errors.push({
                    severity: "error",
                    code: "MISSING_LOCAL_REF",
                    kind,
                    id: String(source.id ?? ""),
                    entity: sourceLabel,
                    diagnosticEntity: diagnosticEntity(kind, source),
                    path: ref.path,
                    localKind: ref.kind,
                    localId: ref.rawId,
                    message: `«${sourceLabel}» ссылается на отсутствующую локальную запись «${ref.kind}/${ref.rawId}» (запись выключена, повреждена или не существует).`,
                });
            }
        }
    }
    return errors;
}

/**
 * Порядок записей внутри одного файла. Ссылка на запись того же раздела
 * печатается как `КОНСТАНТА.ID`, поэтому та должна быть объявлена выше —
 * иначе сборка падает с ReferenceError. Остальное остаётся по алфавиту.
 */
function orderByLocalRefs(entities, kind, errors) {
    const byId = new Map();
    for (const entity of entities) {
        for (const { id } of generatedIdsOf(entity, kind)) {
            // При DUPLICATE_ID порядок уже небезопасен; детерминированно
            // выбираем первого владельца, чтобы не менять остальные сообщения.
            if (!byId.has(id)) byId.set(id, entity);
        }
    }
    const done = new Set();
    const active = new Set();
    const ordered = [];
    let cycle;
    const visit = (entity) => {
        if (done.has(entity)) return;
        active.add(entity);
        for (const ref of localRefsOf(entity, kind)) {
            const target = byId.get(ref.id);
            if (!target || target === entity) continue;
            if (active.has(target)) {
                if (!cycle) cycle = { target, source: entity, path: ref.path };
                continue; // круг: разорвать его сами не можем
            }
            visit(target);
        }
        active.delete(entity);
        done.add(entity);
        ordered.push(entity);
    };
    for (const entity of entities) visit(entity);
    if (!cycle) return ordered;
    const label = (entity) => locLabel(entity.name, entity.id);
    errors.push({
        severity: "error",
        code: "CYCLIC_LOCAL_REF",
        kind,
        id: String(cycle.target.id ?? ""),
        entity: label(cycle.target),
        diagnosticEntity: diagnosticEntity(kind, cycle.source),
        path: cycle.path,
        message: `«${label(cycle.target)}» и «${label(cycle.source)}» ссылаются друг на друга; безопасного порядка генерации нет.`,
    });
    return entities;
}

// Порядок файлов важен: запись может ссылаться на запись другого файла
// (задание — на существо), а модули CommonJS не любят циклов. Поэтому файлы
// идут от «базовых» к «составным», и ссылки назад запрещены.
// «Мир» стоит до существ и объектов: их точки появления могут ссылаться на событие.
const GENERATION_ORDER = ["spell", "item", "world", "creature", "gameobject", "profession", "quest", "achievement", "classkit", "generic"];

/**
 * Отделить выключенные и нечитаемые записи до загрузки тяжёлого каталога tswow.
 * Это позволяет показать повреждённые JSON даже тогда, когда сама инсталяция
 * настроена не полностью, и не даёт route записать частичный output.
 */
export function inspectGenerationInput(entitiesByKind) {
    const entities = {};
    const errors = [];
    const excluded = [];
    for (const kind of GENERATION_ORDER) {
        entities[kind] = [];
        for (const entity of entitiesByKind[kind] ?? []) {
            if (entity.enabled === false) {
                excluded.push({ kind, id: String(entity.id ?? ""), entity: locLabel(entity.name, entity.id), reason: "disabled" });
                continue;
            }
            if (entity.broken) {
                errors.push({
                    severity: "error",
                    code: "BROKEN_ENTITY",
                    kind,
                    id: String(entity.id ?? ""),
                    entity: locLabel(entity.name, entity.id),
                    diagnosticEntity: diagnosticEntity(kind, entity),
                    path: "",
                    message: `Повреждён файл записи: ${entity.error || "JSON не читается"}`,
                });
                continue;
            }
            errors.push(...requiredFieldDiagnostics(entity, kind));
            entities[kind].push(entity);
        }
    }
    errors.push(...localRefIntegrityErrors(entities));
    return {
        entities,
        errors,
        excluded,
        diagnostics: diagnosticsFromLegacy({ errors }, { source: "preflight" }),
    };
}

/**
 * Полный набор файлов модуля.
 * @param {string} moduleName
 * @param {Record<string, object[]>} entitiesByKind
 * @param {object} catalog
 */
export function generateModule(moduleName, entitiesByKind, catalog) {
    const warnings = [];
    const warningDiagnostics = [];
    const inspected = inspectGenerationInput(entitiesByKind);
    const errors = [...inspected.errors];
    const excluded = inspected.excluded;
    const outputs = [
        {
            file: "module",
            code: [
                fileHeader("Общие данные модуля.", moduleName),
                "/** Имя модуля. Используется как пространство имён для всех созданных идентификаторов. */",
                `export const MODULE = ${quote(moduleName)};`,
                "",
            ].join("\n"),
        },
    ];

    const fileOrder = GENERATION_ORDER.map((kind) => KINDS[kind].file);

    const pendingExtras = new Map(); // файл → [{code, imports}]
    for (const kind of GENERATION_ORDER) {
        const meta = KINDS[kind];
        const entities = inspected.entities[kind] ?? [];
        const emitter = EMITTERS[kind];
        if (entities.length > 0 && !emitter) {
            const message = `Раздел «${meta.label}» пока не поддерживается конструктором — ${entities.length} шт. пропущено.`;
            warnings.push(message);
            warningDiagnostics.push(normalizeDiagnostic(message, { severity: "warning", code: "UNSUPPORTED_SECTION", source: "preflight" }));
        }

        const imports = new Set(["std"]);
        const crossImports = new Map(); // файл → Set констант
        const blocks = [];
        // Пустой раздел не пропускаем: ниже к нему могут добавиться хвосты из других файлов
        for (const entity of emitter ? orderByLocalRefs(entities, kind, errors) : []) {
            const entityWarnings = [];
            let ir;
            try {
                ir = buildIR(entity);
                // Рецепт мог заметить проблему сам (например, ссылка на свою запись
                // там, где нужен номер) — его замечания попадают в общий список.
                for (const note of ir.notes ?? []) entityWarnings.push(`«${locLabel(entity.name, entity.id)}»: ${note}`);
                const result = emitter(ir, catalog, moduleName, entityWarnings);
                for (const name of result.imports ?? []) imports.add(name);
                for (const entry of result.crossImports ?? []) {
                    const [file, constant] = entry.split("|");
                    if (file === meta.file) continue; // своя же запись — import не нужен
                    if (fileOrder.indexOf(file) > fileOrder.indexOf(meta.file)) {
                        const ref = allLocalRefsOf(entity).find(
                            (item) => KINDS[item.kind]?.file === file && localConstant(item.kind, item.rawId) === constant,
                        );
                        errors.push({
                            severity: "error",
                            code: "FORWARD_LOCAL_REF",
                            kind,
                            id: String(entity.id ?? ""),
                            entity: locLabel(entity.name, entity.id),
                            diagnosticEntity: diagnosticEntity(kind, entity),
                            path: ref?.path ?? "",
                            message: `Ссылка на запись раздела «${file}» невозможна из раздела «${meta.label}» при текущем порядке сборки. Укажите игровой номер вместо локальной ссылки.`,
                        });
                        continue;
                    }
                    if (!crossImports.has(file)) crossImports.set(file, new Set());
                    crossImports.get(file).add(constant);
                }
                for (const extra of result.extras ?? []) {
                    if (!pendingExtras.has(extra.file)) pendingExtras.set(extra.file, []);
                    pendingExtras.get(extra.file).push(extra);
                }
                blocks.push(result.code);
            } catch (error) {
                errors.push({
                    severity: "error",
                    code: "EMITTER_FAILED",
                    kind,
                    id: String(entity.id ?? ""),
                    entity: locLabel(entity.name, entity.id),
                    diagnosticEntity: diagnosticEntity(kind, entity),
                    path: "",
                    message: error.message,
                });
            }
            warnings.push(...entityWarnings);
            warningDiagnostics.push(
                ...diagnosticsFromLegacy(
                    {
                        warnings: entityWarnings.filter(
                            (warning) => !(ir?.diagnostics ?? []).some(
                                (diagnostic) => diagnostic.code === "REQUIRED_FIELD" && warning === `«${locLabel(entity.name, entity.id)}»: ${diagnostic.message}`,
                            ),
                        ),
                    },
                    {
                        source: "preflight",
                        warningCode: "GENERATION_WARNING",
                        entity: diagnosticEntity(kind, entity),
                    },
                ),
            );
        }
        // Хвосты из других разделов, адресованные этому файлу
        for (const extra of pendingExtras.get(meta.file) ?? []) {
            for (const entry of extra.imports ?? []) {
                const [file, constant] = entry.split("|");
                if (file === meta.file) continue;
                if (!crossImports.has(file)) crossImports.set(file, new Set());
                crossImports.get(file).add(constant);
            }
            blocks.push(`\n${extra.code}\n`);
        }
        pendingExtras.delete(meta.file);
        if (blocks.length === 0) continue;

        const importList = [...imports].sort().join(", ");
        const crossLines = [...crossImports.entries()]
            .sort(([left], [right]) => fileOrder.indexOf(left) - fileOrder.indexOf(right))
            .map(([file, constants]) => `import { ${[...constants].sort().join(", ")} } from "./${file}";`);
        outputs.push({
            file: meta.file,
            code: [
                fileHeader(`${meta.label} модуля.`, moduleName),
                `import { ${importList} } from "wow/wotlk";`,
                'import { MODULE } from "./module";',
                ...crossLines,
                "",
                ...blocks,
            ].join("\n"),
        });
    }

    // Хвост, которому не нашлось файла: молча терять его нельзя — код бы просто не появился
    for (const [file, list] of pendingExtras) {
        errors.push({
            severity: "error",
            code: "UNPLACED_GENERATED_EXTRA",
            kind: "",
            id: "",
            entity: file,
            diagnosticEntity: null,
            path: "",
            message: `Дополнения к файлу «${file}» (${list.length} шт.) не попали в код: этот раздел собирается раньше того, который их создал.`,
        });
    }

    // Шапки и служебные комментарии собраны без Writer — переводим их отдельно (при английском интерфейсе)
    for (const output of outputs) output.code = localizeCode(output.code);
    // Частичный набор файлов опаснее полного отказа: вызывающий код не должен иметь
    // возможности случайно записать его, забыв проверить diagnostics.
    return {
        outputs: errors.length > 0 ? [] : outputs,
        warnings,
        errors,
        excluded,
        diagnostics: [...diagnosticsFromLegacy({ errors }, { source: "preflight" }), ...warningDiagnostics],
    };
}
