// Сборка готовых файлов датаскриптов из сущностей контента.

import { isLocalRef, KINDS, quote, slugify } from "../../shared/model.mjs";
import { KIND_RECIPES, recipeDefaults } from "../../shared/recipes/index.mjs";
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
    return { ...result, warnings, ir };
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
    const found = new Set();
    const visit = (value) => {
        if (!value || typeof value !== "object") return;
        if (isLocalRef(value)) {
            if (value.local === kind) found.add(slugify(value.id));
            return;
        }
        for (const item of Object.values(value)) visit(item);
    };
    visit(entity);
    return found;
}

/**
 * Порядок записей внутри одного файла. Ссылка на запись того же раздела
 * печатается как `КОНСТАНТА.ID`, поэтому та должна быть объявлена выше —
 * иначе сборка падает с ReferenceError. Остальное остаётся по алфавиту.
 */
function orderByLocalRefs(entities, kind, warnings) {
    const byId = new Map(entities.map((entity) => [slugify(entity.id ?? ""), entity]));
    const done = new Set();
    const active = new Set();
    const ordered = [];
    let cycle;
    const visit = (entity) => {
        if (done.has(entity)) return;
        active.add(entity);
        for (const id of localRefsOf(entity, kind)) {
            const target = byId.get(id);
            if (!target || target === entity) continue;
            if (active.has(target)) {
                if (!cycle) cycle = [target, entity];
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
    warnings.push(`«${label(cycle[0])}» и «${label(cycle[1])}» ссылаются друг на друга — проверьте порядок вручную.`);
    return entities;
}

/**
 * Полный набор файлов модуля.
 * @param {string} moduleName
 * @param {Record<string, object[]>} entitiesByKind
 * @param {object} catalog
 */
export function generateModule(moduleName, entitiesByKind, catalog) {
    const warnings = [];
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

    // Порядок файлов важен: запись может ссылаться на запись другого файла
    // (задание — на существо), а модули CommonJS не любят циклов. Поэтому файлы
    // идут от «базовых» к «составным», и ссылки назад запрещены.
    // «Мир» стоит до существ и объектов: их точки появления могут ссылаться на событие.
    const ORDER = ["spell", "item", "world", "creature", "gameobject", "profession", "quest", "achievement", "classkit", "generic"];
    const fileOrder = ORDER.map((kind) => KINDS[kind].file);

    const pendingExtras = new Map(); // файл → [{code, imports}]
    for (const kind of ORDER) {
        const meta = KINDS[kind];
        const entities = (entitiesByKind[kind] ?? []).filter((entity) => !entity.broken && entity.enabled !== false);
        const emitter = EMITTERS[kind];
        if (entities.length > 0 && !emitter) {
            warnings.push(`Раздел «${meta.label}» пока не поддерживается конструктором — ${entities.length} шт. пропущено.`);
        }

        const imports = new Set(["std"]);
        const crossImports = new Map(); // файл → Set констант
        const blocks = [];
        // Пустой раздел не пропускаем: ниже к нему могут добавиться хвосты из других файлов
        for (const entity of emitter ? orderByLocalRefs(entities, kind, warnings) : []) {
            try {
                const ir = buildIR(entity);
                // Рецепт мог заметить проблему сам (например, ссылка на свою запись
                // там, где нужен номер) — его замечания попадают в общий список.
                for (const note of ir.notes ?? []) warnings.push(`«${locLabel(entity.name, entity.id)}»: ${note}`);
                const result = emitter(ir, catalog, moduleName, warnings);
                for (const name of result.imports ?? []) imports.add(name);
                for (const entry of result.crossImports ?? []) {
                    const [file, constant] = entry.split("|");
                    if (file === meta.file) continue; // своя же запись — import не нужен
                    if (fileOrder.indexOf(file) > fileOrder.indexOf(meta.file)) {
                        warnings.push(
                            `«${locLabel(entity.name, entity.id)}»: ссылка на запись раздела «${file}» невозможна из раздела «${meta.label}» (порядок сборки). Укажите номер после первой сборки.`,
                        );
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
                warnings.push(`«${locLabel(entity.name, entity.id)}»: ${error.message}`);
            }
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
        warnings.push(`Дополнения к файлу «${file}» (${list.length} шт.) не попали в код: этот раздел собирается раньше того, который их создал.`);
    }

    // Шапки и служебные комментарии собраны без Writer — переводим их отдельно (при английском интерфейсе)
    for (const output of outputs) output.code = localizeCode(output.code);
    return { outputs, warnings };
}
