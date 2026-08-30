// Универсальное описание сущностей tswow по их типам.
//
// Для каждого реестра (std.Achievements, std.Titles, std.Factions, ...) студия
// читает класс сущности и её ячейки: числа, тексты, перечисления, маски, ссылки,
// вложенные подструктуры. По этому описанию строится форма экспертного режима и
// печатается код `X.Path.To.Field.set(...)`. Так покрываются все реестры сразу,
// а не только те, для которых написан отдельный мастер.

import { readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { installPaths } from "../config.mjs";
import { collectDeclarationFiles, parseEnums } from "./dts.mjs";

// ── Что показывать новичку ───────────────────────────────────────────────────

/**
 * Реестры, доступные в редакторе. Русское имя, группа и подсказка.
 * Всё, что относится к картам, моделям, звуку и освещению, сюда не попадает —
 * это не задачи студии.
 */
export const REGISTRY_INFO = {
    // Основные — для них есть отдельные мастера, здесь только экспертный слой.
    Spells: { label: "Заклинания", group: "Основное", hint: "Полный доступ ко всем полям заклинания." },
    Items: { label: "Предметы", group: "Основное" },
    CreatureTemplates: { label: "Существа", group: "Основное" },
    Quests: { label: "Задания", group: "Основное" },

    // Персонаж и прогресс
    Achievements: { label: "Достижения", group: "Персонаж", hint: "Достижения с условиями и наградами." },
    AchievementCategory: { label: "Категории достижений", group: "Персонаж" },
    Titles: { label: "Звания", group: "Персонаж", hint: "Титул перед или после имени персонажа." },
    TalentTrees: { label: "Деревья талантов", group: "Персонаж" },
    Classes: { label: "Классы", group: "Персонаж", hint: "Осторожно: новый класс требует правок клиента." },
    Glyphs: { label: "Символы", group: "Персонаж" },
    Currency: { label: "Валюты", group: "Персонаж" },
    CurrencyCategory: { label: "Категории валют", group: "Персонаж" },
    Mounts: { label: "Ездовые животные", group: "Персонаж" },
    Companions: { label: "Спутники (питомцы-компаньоны)", group: "Персонаж" },

    // Профессии и предметы
    Professions: { label: "Профессии", group: "Профессии и предметы" },
    SkillLines: { label: "Линии навыков", group: "Профессии и предметы" },
    SkillTiers: { label: "Ступени навыков", group: "Профессии и предметы" },
    Enchantments: { label: "Чары", group: "Профессии и предметы", hint: "Зачарования предметов и эффекты камней." },
    EnchantmentConditions: { label: "Условия чар", group: "Профессии и предметы" },
    Gems: { label: "Камни (самоцветы)", group: "Профессии и предметы" },
    ItemSet: { label: "Наборы предметов", group: "Профессии и предметы", hint: "Бонусы за несколько надетых предметов набора." },
    ExtendedCost: { label: "Особая цена (жетоны, честь)", group: "Профессии и предметы" },
    Locks: { label: "Замки", group: "Профессии и предметы" },
    LockTypes: { label: "Типы замков", group: "Профессии и предметы" },
    TotemCategory: { label: "Категории тотемов и инструментов", group: "Профессии и предметы" },
    TotemType: { label: "Типы тотемов", group: "Профессии и предметы" },
    SpellFocus: { label: "Рабочие места (spell focus)", group: "Профессии и предметы", hint: "Наковальня, кузница и т.п. — то, у чего требуется стоять." },

    // Мир
    Factions: { label: "Фракции и репутация", group: "Мир" },
    GameEvents: { label: "Игровые события", group: "Мир", hint: "Праздники и сезонный контент по расписанию." },
    Holidays: { label: "Праздники (календарь)", group: "Мир" },
    Areas: { label: "Зоны (названия, уровни, флаги)", group: "Мир", hint: "Только данные зоны — без правки ландшафта." },
    AreaGroups: { label: "Группы зон", group: "Мир" },
    AreaTriggers: { label: "Триггеры зон", group: "Мир", hint: "Невидимые точки: вход в подземелье, привязка, телепорт." },
    WorldSafeLocs: { label: "Точки воскрешения", group: "Мир" },
    GMTeleports: { label: "GM-телепорты", group: "Мир", hint: "Именованные точки для команды .tele." },
    Taxi: { label: "Маршруты полётов", group: "Мир" },
    TaxiEndNodes: { label: "Точки полётов", group: "Мир" },
    SpawnGroups: { label: "Группы спавнов", group: "Мир" },
    Vehicles: { label: "Транспортные средства", group: "Мир" },
    GameObjectInstances: { label: "Размещённые объекты", group: "Мир" },
    CreatureInstances: { label: "Размещённые существа", group: "Мир" },

    // Тексты и общение
    NPCText: { label: "Тексты NPC (диалоги)", group: "Тексты" },
    BroadcastTexts: { label: "Реплики (broadcast text)", group: "Тексты" },
    CreatureTexts: { label: "Реплики существ", group: "Тексты" },
    MailTemplates: { label: "Шаблоны писем", group: "Тексты" },
    Languages: { label: "Языки", group: "Тексты" },

    // Технические, но полезные
    SpellRange: { label: "Дальности заклинаний", group: "Технические" },
    SpellRuneCost: { label: "Стоимость в рунах", group: "Технические" },
    SpellStackGroups: { label: "Группы стаков", group: "Технические" },
    SpellMissile: { label: "Снаряды заклинаний", group: "Технические" },
    SpellVisuals: { label: "Визуальные эффекты заклинаний", group: "Технические" },
    SpellVisualKits: { label: "Наборы визуальных эффектов", group: "Технические" },
    SpellVisualEffects: { label: "Визуальные модели эффектов", group: "Технические" },
    CreatureOutfits: { label: "Наряды существ (внешность гуманоидов)", group: "Технические" },
    CreatureDisplayInfo: { label: "Отображение существ", group: "Технические" },
    ItemDisplayInfo: { label: "Отображение предметов", group: "Технические" },
    WorldStates: { label: "Мировые состояния", group: "Технические" },
    WorldStateUIs: { label: "Мировые состояния (UI)", group: "Технические" },
    ParticleColors: { label: "Цвета частиц", group: "Технические" },
    LoadingScreens: { label: "Экраны загрузки", group: "Технические" },
};

/** Реестры, которые не нужны студии совсем (карты, модели, звук, освещение). */
const HIDDEN_REGISTRIES = new Set([
    "Maps", "Lights", "WMOArea", "WorldMapAreas", "WorldMapContinents", "WorldMapOverlays",
    "WorldMapTransforms", "DungeonMaps", "CreatureModels", "CreatureSoundData", "NPCSounds",
    "FootstepTerrainLookup", "GroundEffectDoodad", "TerrainType", "TerrainTypeSound",
    "SoundEntries", "SoundAmbience", "ZoneMusic", "ZoneIntroMusic", "GameObjectDisplays",
]);

// ── Разбор ───────────────────────────────────────────────────────────────────

const REGISTRY_LINE = /^\s{4}(\w+):\s*(?:import\("([^"]+)"\)\.)?(\w+RegistryClass);/;
const CLASS_START = /export declare (?:abstract )?class (\w+)/g;

/** Читает сбалансированный фрагмент <...> начиная с позиции открывающей скобки. */
function readAngle(text, openIndex) {
    let depth = 0;
    for (let index = openIndex; index < text.length; index++) {
        const char = text[index];
        if (char === "<") depth++;
        else if (char === ">") {
            depth--;
            if (depth === 0) return { inner: text.slice(openIndex + 1, index), end: index + 1 };
        }
    }
    return null;
}

/**
 * Все объявления классов по всем .d.ts: имя → {base, baseArgs, params, body, file}.
 * Заголовки разбираются вручную: у базовых классов реестров generic-параметры
 * содержат вложенные <> и даже { }, регулярным выражением их не взять.
 */
function indexClasses(files) {
    const classes = new Map();
    for (const file of files) {
        const text = readFileSync(file, "utf8");
        CLASS_START.lastIndex = 0;
        let start;
        while ((start = CLASS_START.exec(text)) !== null) {
            const name = start[1];
            let cursor = start.index + start[0].length;
            const skipSpace = () => {
                while (cursor < text.length && /\s/.test(text[cursor])) cursor++;
            };

            // Собственные generic-параметры класса
            let params = [];
            skipSpace();
            if (text[cursor] === "<") {
                const angle = readAngle(text, cursor);
                if (!angle) continue;
                params = angle.inner.split(",").map((part) => part.trim().split(/\s+/)[0]).filter(Boolean);
                cursor = angle.end;
            }

            // extends Base<Args>
            let base = "";
            let baseArgs = "";
            skipSpace();
            if (text.startsWith("extends", cursor)) {
                cursor += "extends".length;
                skipSpace();
                const baseMatch = /^[\w.]+/.exec(text.slice(cursor));
                if (baseMatch) {
                    base = baseMatch[0].replace(/^.*\./, "");
                    cursor += baseMatch[0].length;
                    skipSpace();
                    if (text[cursor] === "<") {
                        const angle = readAngle(text, cursor);
                        if (angle) {
                            baseArgs = angle.inner;
                            cursor = angle.end;
                        }
                    }
                }
            }
            // implements ... — пропускаем до тела
            const bodyStart = text.indexOf("{", cursor);
            if (bodyStart < 0) continue;
            const body = readBlock(text, bodyStart);
            if (body === null) continue;

            const entry = { name, base, baseArgs, params, body, file };
            // Дубли имён: приоритет у файлов из std/, среди них — у первого встреченного.
            if (!classes.has(name)) classes.set(name, entry);
            else if (!classes.get(name).file.includes(`${sep}std${sep}`) && file.includes(`${sep}std${sep}`)) classes.set(name, entry);
        }
    }
    return classes;
}

/** Первый generic-аргумент с учётом вложенных <>. */
function firstArg(args) {
    let depth = 0;
    for (let index = 0; index < args.length; index++) {
        const char = args[index];
        if (char === "<") depth++;
        else if (char === ">") depth--;
        else if (char === "," && depth === 0) return args.slice(0, index).trim();
    }
    return args.trim();
}

function readBlock(text, openIndex) {
    let depth = 0;
    for (let index = openIndex; index < text.length; index++) {
        const char = text[index];
        if (char === "{") depth++;
        else if (char === "}") {
            depth--;
            if (depth === 0) return text.slice(openIndex + 1, index);
        }
    }
    return null;
}

const CELL_KINDS = new Set([
    "Cell", "CellWrapper", "CellRoot", "CellReadOnly", "CellWrapperReadOnly", "CellIndexWrapper",
    "EnumCell", "EnumCellT", "EnumCellTransform", "MaskCell", "MaskCell32", "MaskCell32T", "MaskCell64",
    "PercentCell", "ShiftedNumberCell", "DurationCell", "MoneyCell", "BoolCell", "OffsetCell",
    "SQLCell", "SQLCellReadOnly", "MaybeSQLCell", "MaybeDBCCell", "DBCCell", "MulticastCell",
    "RefStatic", "RefDynamic", "RefNoCreate", "RefReadOnly", "RefUnknown", "RefBase", "SelfRef",
    "RefStaticT", "RefDynamicT", "RefNoCreateT", "RefNoCreateTT", "RefStaticTT",
    "MaskBit", "MaskPart", "MaskMultiBit",
]);

const STRUCT_BASES = new Set(["CellSystem", "CellSystemTop", "Substruct", "ChildEntity", "MaybeSQLEntity", "MaybeSQLEntityPublic", "SQLDBCEntity", "MinMaxCell"]);
const LIST_BASES = new Set(["ArraySystem", "MultiRowSystem", "SingleArraySystem", "ArrayEntry", "MultiRowSystemNoClone", "MultiRowSystemBase"]);
const LOC_BASES = new Set(["LocSystem", "SQLLocSystem", "WrappedLoc", "MulticastLocCell"]);
const MASK_BASES = new Set(["MaskCell", "MaskCell32", "MaskCell64", "MaskCell32T", "MaskCellReadOnly"]);
const ENUM_BASES = new Set(["EnumCell", "EnumCellT", "EnumCellTransform"]);

/** Цепочка наследования класса. */
function chainOf(name, classes) {
    const chain = [];
    const guard = new Set();
    let current = name;
    while (current && classes.has(current) && !guard.has(current)) {
        guard.add(current);
        chain.push(current);
        current = classes.get(current).base;
    }
    if (current && !guard.has(current)) chain.push(current);
    return chain;
}

const GETTER = /^\s*get (\w+)\(\):\s*(.+?);\s*$/;
const READONLY = /^\s*readonly (\w+):\s*(.+?);\s*$/;

/** Описание одного члена сущности по его типу. */
function describeMember(name, rawType, classes, enums, depth) {
    const type = rawType.replace(/import\("[^"]*"\)\./g, "").trim();
    let match;

    // Локализованный текст
    if (/^WrappedLoc</.test(type)) return { name, kind: "loc" };

    // Enum / маска с типизированными значениями
    if ((match = /^EnumCellWrite<[^,]+,\s*typeof (\w+)>$/.exec(type))) return { name, kind: "enum", enumName: match[1], values: enumValues(match[1], enums) };
    if ((match = /^EnumCellT<[^,]+,\s*(?:keyof )?typeof (\w+)>$/.exec(type))) return { name, kind: "enum", enumName: match[1], values: enumValues(match[1], enums) };
    if ((match = /^MaskCellWrite<[^,]+,\s*typeof (\w+)>$/.exec(type))) return { name, kind: "mask", enumName: match[1], values: enumValues(match[1], enums) };
    if (/^EnumCellRead<|^MaskCellRead</.test(type)) return null; // только чтение
    if (/^MaskCell32<|^MaskCell64</.test(type)) return { name, kind: "rawmask" };

    // Простые ячейки
    if (/^CellWrapper<number|^CellIndexWrapper<number|^SQLCell<number|^MaybeSQLCell<[^,]+,\s*number|^MaybeDBCCell<[^,]+,\s*number|^DBC(U?Int|Float)Cell</.test(type)) return { name, kind: "number" };
    if (/^CellWrapper<string|^SQLCell<string|^MaybeSQLCell<[^,]+,\s*string|^DBCStringCell</.test(type)) return { name, kind: "text" };
    if (/^CellWrapper<boolean|^BoolCell</.test(type)) return { name, kind: "bool" };
    if (/^CellWrapper<bigint|^MaskCell64/.test(type)) return { name, kind: "rawmask" };
    if (/^PercentCell</.test(type)) return { name, kind: "percent" };
    if (/^ShiftedNumberCell</.test(type)) return { name, kind: "number" };
    if (/^DurationCell</.test(type)) return { name, kind: "duration" };
    if (/^MoneyCell</.test(type)) return { name, kind: "money" };
    if (/ReadOnly</.test(type) || /^DBCKeyCell/.test(type) || /^SelfRef</.test(type) || /^RefReadOnly</.test(type)) return null;

    // Ссылки на другие сущности
    if ((match = /^Ref(?:Static|Dynamic|NoCreate)(?:TT?)?<[^,]+,\s*(\w+)/.exec(type))) return { name, kind: "ref", target: match[1] };
    if (/^RefUnknown</.test(type)) return { name, kind: "number" };

    // Класс из std: подструктура, список, локализация, маска с битами...
    const className = /^(\w+)(?:<.*>)?$/.exec(type)?.[1];
    if (!className || !classes.has(className)) return null;
    const chain = chainOf(className, classes);

    if (chain.some((entry) => LOC_BASES.has(entry))) return { name, kind: "loc" };
    if (chain.some((entry) => ENUM_BASES.has(entry))) {
        // Класс-перечисление с getter-ами вида `get X(): EnumValue...`
        const values = memberNames(classes.get(className).body, /get ([A-Z_0-9]+)\(\):\s*(?:import\("[^"]*"\)\.)?EnumValue/g);
        return values.length ? { name, kind: "enum", values: values.map((key) => ({ key, label: key })) } : null;
    }
    if (chain.some((entry) => MASK_BASES.has(entry))) {
        const bits = memberNames(classes.get(className).body, /get ([A-Z_0-9]+)\(\):\s*(?:import\("[^"]*"\)\.)?Mask(?:Bit|Part|MultiBit)/g);
        return bits.length ? { name, kind: "bitmask", values: bits.map((key) => ({ key, label: key })) } : { name, kind: "rawmask" };
    }
    // Some declaration generators expose a typed row collection directly via
    // add(...) without inheriting ArraySystem. The signature is still explicit
    // schema, so keep it available to the local-reference index.
    if (chain.some((entry) => LIST_BASES.has(entry)) || chain.some((entry) => /^\s*add\([^)]*\)\s*:/m.test(classes.get(entry)?.body ?? ""))) {
        return describeList(name, className, classes, enums);
    }
    if (chain.some((entry) => CELL_KINDS.has(entry))) {
        // Неизвестная ячейка на базе Cell — попробуем угадать по имени класса.
        if (/Loc/.test(className)) return { name, kind: "loc" };
        return { name, kind: "number" };
    }
    if (chain.some((entry) => STRUCT_BASES.has(entry)) || classes.get(className).body.includes("get ")) {
        if (depth >= 2) return { name, kind: "struct", className, fields: [], truncated: true };
        const fields = describeClass(className, classes, enums, depth + 1);
        return fields.length ? { name, kind: "struct", className, fields } : null;
    }
    return null;
}

/**
 * Список (ArraySystem/MultiRowSystem): поддерживается, если у него есть
 * add(...) с простыми аргументами — тогда каждая строка формы становится
 * вызовом `X.List.add(a, b, c)`.
 */
function describeList(name, className, classes, enums) {
    const chain = chainOf(className, classes);
    for (const entry of chain) {
        const body = classes.get(entry)?.body ?? "";
        const match = /^\s*add\(([^)]*)\)\s*:/m.exec(body);
        if (!match) continue;
        const params = splitParameters(match[1])
            .map((part) => part.trim())
            .filter(Boolean)
            .map((part) => {
                const parsed = /^(\w+)(\?)?:\s*(.+)$/.exec(part);
                if (!parsed) return null;
                const [, paramName, optional, rawType] = parsed;
                const type = rawType.replace(/import\("[^"]*"\)\./g, "").trim();
                let kind = "";
                let values;
                if (/^number(\s*\|\s*undefined)?$/.test(type)) kind = "number";
                else if (/^string$/.test(type)) kind = "text";
                else if (/^boolean$/.test(type)) kind = "bool";
                else if (/^loc_constructor$/.test(type)) kind = "loc";
                else if (/^EnumCon<(?:keyof typeof )?(\w+)>$/.test(type)) {
                    kind = "enum";
                    values = enumValues(/(\w+)>$/.exec(type)[1], enums);
                } else if (/^MaskCon<(?:keyof typeof )?(\w+)>$/.test(type)) {
                    kind = "mask";
                    values = enumValues(/(\w+)>$/.exec(type)[1], enums);
                } else if (/^Position(\s*\|\s*Position\[\])?$/.test(type)) kind = "position";
                else if (/^\(?number \| \[number, PercentUnit\]/.test(type)) kind = "number";
                else if (/^Ref(?:Static|Dynamic|NoCreate)(?:TT?)?<[^,]+,\s*(\w+)/.test(type)) {
                    kind = "ref";
                    values = /^Ref(?:Static|Dynamic|NoCreate)(?:TT?)?<[^,]+,\s*(\w+)/.exec(type)[1];
                }
                else return { name: paramName, kind: "unsupported", type };
                return { name: paramName, optional: Boolean(optional), kind, ...(kind === "ref" ? { target: values } : { values }), label: paramName };
            })
            .filter(Boolean);
        if (params.some((param) => param.kind === "unsupported")) {
            return { name, kind: "list", className, supported: false, reason: `add(${match[1].slice(0, 80)})` };
        }
        return { name, kind: "list", className, supported: true, params };
    }
    return { name, kind: "list", className, supported: false };
}

/** Split a declaration parameter list without cutting generic/tuple types. */
function splitParameters(source) {
    const parts = [];
    let current = "";
    let depth = 0;
    for (const character of source) {
        if ("<([{".includes(character)) depth += 1;
        else if (">)]}".includes(character)) depth = Math.max(0, depth - 1);
        if (character === "," && depth === 0) {
            parts.push(current);
            current = "";
        } else current += character;
    }
    if (current) parts.push(current);
    return parts;
}

function memberNames(body, regex) {
    const found = [];
    regex.lastIndex = 0;
    let match;
    while ((match = regex.exec(body)) !== null) found.push(match[1]);
    return found;
}

function enumValues(enumName, enums) {
    return (enums.get(enumName)?.values ?? []).map((entry) => ({ key: entry.key, label: entry.key, value: entry.value }));
}

/** Все редактируемые члены класса (с учётом наследования от других сущностей). */
function describeClass(className, classes, enums, depth = 0) {
    const chain = chainOf(className, classes);
    const seen = new Set(["ID", "row", "objectify", "clear", "codify"]);
    const fields = [];
    for (const name of chain) {
        const declaration = classes.get(name);
        if (!declaration) continue;
        let deprecated = false;
        for (const line of declaration.body.split("\n")) {
            if (/@deprecated/.test(line)) deprecated = true;
            let match = GETTER.exec(line) ?? READONLY.exec(line);
            if (!match) {
                if (/^\s*\*\/\s*$/.test(line)) {
                    /* конец комментария — флаг deprecated сохраняется до getter-а */
                }
                continue;
            }
            const memberName = match[1];
            if (seen.has(memberName) || /^(_|\$)/.test(memberName)) {
                deprecated = false;
                continue;
            }
            seen.add(memberName);
            if (deprecated) {
                deprecated = false;
                continue;
            }
            const described = describeMember(memberName, match[2], classes, enums, depth);
            if (described) fields.push(described);
        }
    }
    return fields;
}

// ── Реестры ──────────────────────────────────────────────────────────────────

/**
 * Как создаётся сущность реестра. Берётся ближайшая по цепочке наследования
 * сигнатура create(): она бывает и стандартной (mod, id, parent?), и особой —
 * например, у фракций есть флаг «с репутацией», у ездовых — скорость.
 * @returns {{kind: 'static'|'dynamic'|'none', extra: object[]}}
 */
function registryCreate(registryClass, classes) {
    const chain = chainOf(registryClass, classes);
    for (const name of chain) {
        const body = classes.get(name)?.body ?? "";
        const match = /^\s*create\(([^)]*)\)/m.exec(body);
        if (!match) continue;
        const params = splitParameters(match[1])
            .map((part) => part.trim())
            .filter(Boolean)
            .map((part) => {
                const [, paramName, optional, type] = /^(\w+)(\?)?:\s*(.+)$/.exec(part) ?? [];
                return paramName ? { name: paramName, optional: Boolean(optional), type: (type ?? "").trim() } : null;
            })
            .filter(Boolean);
        const isStatic = params[0]?.name === "mod" && params[1]?.name === "id";
        const rest = isStatic ? params.slice(2) : params;
        // parent — стандартный необязательный аргумент, форма спрашивает его отдельно.
        const extra = rest
            .filter((param) => param.name !== "parent")
            .map((param) => {
                const refTarget = /^Ref(?:Static|Dynamic|NoCreate)(?:TT?)?<[^,]+,\s*(\w+)/.exec(param.type)?.[1];
                return {
                    name: param.name,
                    optional: param.optional,
                    kind: refTarget ? "ref" : /boolean/.test(param.type) ? "bool" : /number/.test(param.type) ? "number" : /EnumCon<keyof typeof (\w+)>/.test(param.type) ? "enum" : "text",
                    ...(refTarget ? { target: refTarget } : {}),
                    enumName: /EnumCon<keyof typeof (\w+)>/.exec(param.type)?.[1],
                    label: CREATE_ARG_LABELS[param.name] ?? param.name,
                };
            });
        const hasParent = rest.some((param) => param.name === "parent");
        return { kind: isStatic ? "static" : "dynamic", extra, hasParent };
    }
    // Базовые классы реестров могли не проиндексироваться — судим по имени.
    if (chain.some((name) => /^RegistryStatic/.test(name))) return { kind: "static", extra: [], hasParent: !/NoClone/.test(chain.join(" ")) };
    if (chain.some((name) => /^RegistryDynamic/.test(name))) return { kind: "dynamic", extra: [], hasParent: !/NoClone/.test(chain.join(" ")) };
    return { kind: "none", extra: [], hasParent: false };
}

const CREATE_ARG_LABELS = {
    hasReputation: "С репутацией (видна в окне репутации)",
    speed: "Скорость верхом, %",
    flightSpeed: "Скорость полёта, % (0 — не летает)",
    createItem: "Создать предмет-обучалку",
    createCreature: "Создать модель существа",
    color: "Цвет камня",
    parentGem: "Камень-основа (номер)",
    parentEnchantment: "Чары-основа (номер)",
    parentItem: "Предмет-основа (номер)",
    positive: "Положительное",
    negative: "Отрицательное",
    parentSpell: "Заклинание-основа (номер)",
    parentClass: "Класс-основа (номер)",
    parentRace: "Раса-основа (номер)",
    localizedName: "Название",
    isTradeskill: "Это профессия",
    tabName: "Название вкладки",
};

/**
 * Класс сущности реестра: первый generic-аргумент базового Registry*.
 * Если по пути аргумент оказался параметром промежуточного класса
 * (GOChestRegistryClass → GameObjectRegistryBaseClass<GameObjectChest> → RegistryRowBase<T,...>),
 * берётся аргумент с предыдущего уровня.
 */
function registryEntity(registryClass, classes) {
    let current = registryClass;
    let previousArg = "";
    const guard = new Set();
    while (current && classes.has(current) && !guard.has(current)) {
        guard.add(current);
        const declaration = classes.get(current);
        const arg = declaration.baseArgs ? firstArg(declaration.baseArgs).replace(/<.*$/, "") : "";
        if (/^Registry\w*$/.test(declaration.base) && arg) {
            return declaration.params.includes(arg) ? previousArg : arg;
        }
        if (arg && !declaration.params.includes(arg)) previousArg = arg;
        current = declaration.base;
    }
    return "";
}

let cache = null;

/** Полный список реестров с описанием сущностей. */
export function buildEntityCatalog({ reload = false } = {}) {
    if (cache && !reload) return cache;
    const paths = installPaths();
    const files = collectDeclarationFiles(join(paths.root, "bin", "scripts", "wow"));
    const classes = indexClasses(files);
    const enums = parseEnums(files);

    const wotlk = readFileSync(join(paths.root, "bin", "scripts", "wow", "wotlk", "wotlk.d.ts"), "utf8");
    const stdBlock = wotlk.slice(wotlk.indexOf("export declare const std: {"));

    const registries = [];
    const seen = new Set();
    for (const line of stdBlock.split("\n")) {
        const match = REGISTRY_LINE.exec(line);
        if (!match) continue;
        const [, name, , registryClass] = match;
        // Блок std объявлен в wotlk.d.ts дважды — реестры не должны задваиваться.
        if (HIDDEN_REGISTRIES.has(name) || seen.has(name)) continue;
        seen.add(name);
        const entity = registryEntity(registryClass, classes);
        if (!entity) continue;
        const create = registryCreate(registryClass, classes);
        if (create.kind === "none") continue;
        const fields = describeClass(entity, classes, enums);
        if (fields.length === 0 && create.extra.length === 0) continue;
        const info = REGISTRY_INFO[name] ?? {};
        registries.push({
            name,
            path: `std.${name}`,
            entity,
            createKind: create.kind,
            createExtra: create.extra,
            hasParent: create.hasParent,
            label: info.label ?? name,
            group: info.group ?? "Прочее",
            hint: info.hint ?? "",
            fields,
        });
    }

    // Игровые объекты по типам: std.GameObjectTemplates.X
    const goBlock = /GameObjectTemplates: \{([^}]*)\}/.exec(stdBlock)?.[1] ?? "";
    for (const line of goBlock.split("\n")) {
        const match = /^\s+(\w+):\s*(?:import\("[^"]+"\)\.)?(\w+RegistryClass);/.exec(line);
        if (!match || match[1] === "All") continue;
        const entity = registryEntity(match[2], classes);
        if (!entity) continue;
        registries.push({
            name: `GameObjectTemplates.${match[1]}`,
            path: `std.GameObjectTemplates.${match[1]}`,
            entity,
            createKind: "static",
            createExtra: [],
            hasParent: true,
            label: `Игровой объект: ${GO_LABELS[match[1]] ?? match[1]}`,
            group: "Игровые объекты",
            hint: "",
            fields: describeClass(entity, classes, enums),
        });
    }

    const order = ["Основное", "Персонаж", "Профессии и предметы", "Мир", "Игровые объекты", "Тексты", "Технические", "Прочее"];
    registries.sort((left, right) => {
        const groupDiff = order.indexOf(left.group) - order.indexOf(right.group);
        return groupDiff !== 0 ? groupDiff : left.label.localeCompare(right.label, "ru");
    });

    cache = { registries, stats: { registries: registries.length, classes: classes.size } };
    return cache;
}

const GO_LABELS = {
    Doors: "дверь", Buttons: "кнопка", QuestGivers: "выдаёт задание", Chests: "сундук", Traps: "ловушка",
    Chairs: "стул", SpellFocus: "рабочее место", Text: "текст (табличка)", Goobers: "кликабельный (goober)",
    Elevators: "лифт", AreaDamage: "урон по области", Cameras: "камера", Ships: "корабль", Rituals: "ритуал",
    Mailboxes: "почтовый ящик", GuardPosts: "пост стражи", SpellCasters: "применяет заклинание",
    MeetingStones: "камень встреч", FlagStands: "флагшток", FishingHoles: "рыбное место", FlagDrops: "брошенный флаг",
    Minigames: "мини-игра", CapturePoints: "точка захвата", AuraGenerators: "источник ауры",
    DungeonDifficulties: "сложность подземелья", BarberChairs: "кресло парикмахера", Desctructibles: "разрушаемое здание",
    GuildBanks: "гильдейский банк", Trapdoors: "люк", Generic: "декорация",
};

export function resetEntityCatalog() {
    cache = null;
}
