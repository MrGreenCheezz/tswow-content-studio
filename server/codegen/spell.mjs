// Печать кода заклинаний из промежуточного описания (IR).

import { helpFor } from "../../shared/effect-help.mjs";
import { describeSpell, describeSpellEn } from "../../shared/recipes/spell-describe.mjs";
import { constantName, quote } from "../../shared/model.mjs";
import { CORE_PROC_FLAGS } from "../../shared/recipes/spell.mjs";
import { chain, entryExpression, hasId, hasLoc, idOf, isNumber, locCalls, locEntries, locLabel, modifyBanner, Writer } from "./emit.mjs";

/**
 * Слово «ранг» в подписи заклинания — по колонкам DBC.
 *
 * Это игровой текст, а не строка интерфейса, поэтому через словарь переводов он
 * не идёт: клиент читает ту колонку, которая соответствует его языку, независимо
 * от того, на каком языке работает студия.
 */
const RANK_WORD = {
    ruRU: "Ранг",
    enGB: "Rank",
    deDE: "Rang",
    frFR: "Rang",
    esES: "Rango",
    zhCN: "等级",
    koKR: "레벨",
};

/** Разбивает пояснение на строки комментария нужной ширины. */
function wrapComment(text, width) {
    const words = String(text).split(/\s+/);
    const lines = [];
    let current = "";
    for (const word of words) {
        if (current && current.length + word.length + 1 > width) {
            lines.push(current);
            current = word;
        } else {
            current = current ? `${current} ${word}` : word;
        }
    }
    if (current) lines.push(current);
    return lines;
}

/** Ищет описание типа эффекта или ауры в справочнике. */
function lookup(catalog, kind, name) {
    const list = kind === "aura" ? catalog.auras : catalog.effects;
    return list.find((entry) => entry.name === name);
}

function isAuraEffect(effect) {
    return Boolean(effect.aura);
}

/** Печать одного эффекта внутри Effects.addMod. */
/**
 * Печать одного эффекта.
 * @param {string} opener — как открыть блок: `X.Effects.addMod(` для нового
 *   эффекта или `X.Effects.mod(2, ` для замены существующего.
 */
function emitEffect(writer, variable, effect, index, catalog, warnings, opener = `${variable}.Effects.addMod(`, ctx = {}) {
    const type = effect.type || (isAuraEffect(effect) ? "APPLY_AURA" : "SCHOOL_DAMAGE");
    const typeInfo = lookup(catalog, "effect", type);
    if (!typeInfo) warnings.push(`Неизвестный тип эффекта «${type}» — код всё равно создан, проверьте вручную.`);

    const auraInfo = effect.aura ? lookup(catalog, "aura", effect.aura) : undefined;
    if (effect.aura && !auraInfo) warnings.push(`Неизвестная аура «${effect.aura}».`);

    const template = auraInfo ?? typeInfo;
    const valueCell = template?.value_cell ?? null;
    const templateFields = template?.fields ?? [];

    const title = effect.comment || `${auraInfo?.label ?? typeInfo?.label ?? type}`;
    writer.blank();
    writer.line(`// Эффект ${index + 1} — ${title}`);
    // Короткое пояснение прямо в коде: файл читают и те, кто учится на нём.
    const help = helpFor("aura", effect.aura) ?? helpFor("effect", type);
    if (help?.text) for (const line of wrapComment(help.text, 96)) writer.line(`// ${line}`);

    // Часть настроек живёт на самом эффекте, часть — на его шаблоне.
    // Шаблонные пишем цепочкой, эффектные отдельными строками: так код читается.
    const calls = [];
    const extraTargets = [];
    if (effect.aura) calls.push(`.Aura.${effect.aura}.set()`);
    // У некоторых шаблонов (например, телепорта) своих полей цели нет —
    // тогда цели задаются напрямую на эффекте.
    const targetsOnTemplate = template?.has_target !== false;
    if (effect.targetA) {
        (targetsOnTemplate ? calls : extraTargets).push(
            targetsOnTemplate ? `.ImplicitTargetA.${effect.targetA}.set()` : `effect.ImplicitTargetA.${effect.targetA}.set();`,
        );
    }
    if (effect.targetB) {
        (targetsOnTemplate ? calls : extraTargets).push(
            targetsOnTemplate ? `.ImplicitTargetB.${effect.targetB}.set()` : `effect.ImplicitTargetB.${effect.targetB}.set();`,
        );
    }

    let valueHandled = false;
    if (effect.value !== undefined && effect.value !== null && effect.value !== "") {
        if (valueCell) {
            calls.push(`.${valueCell.cell}.set(${Number(effect.value)})`);
            valueHandled = true;
        }
    }

    const extraLines = [...extraTargets];
    for (const [fieldName, rawValue] of Object.entries(effect.fields ?? {})) {
        if (rawValue === undefined || rawValue === null || rawValue === "") continue;
        const field = templateFields.find((candidate) => candidate.name === fieldName);
        if (!field) {
            if (!effect.fieldsOptional) {
                warnings.push(`Поле «${fieldName}» не поддерживается эффектом «${title}» и пропущено.`);
            }
            continue;
        }
        if (field.kind === "mask") {
            const list = Array.isArray(rawValue) ? rawValue : [rawValue];
            if (list.length === 0) continue;
            calls.push(`.${fieldName}.set([${list.map((item) => quote(item)).join(", ")}])`);
        } else if (field.kind === "enum") {
            calls.push(`.${fieldName}.${rawValue}.set()`);
        } else {
            calls.push(`.${fieldName}.set(${typeof rawValue === "object" ? idOf(rawValue, ctx) : Number(rawValue)})`);
        }
    }

    if (!valueHandled && effect.value !== undefined && effect.value !== null && effect.value !== "") {
        // У шаблона нет собственной ячейки значения — пишем в базовые очки эффекта.
        extraLines.push(`effect.PointsBase.set(${Number(effect.value)});`);
    }
    if (effect.radius) extraLines.push(`effect.Radius.setSimple(${Number(effect.radius)});`);
    if (effect.multipleValue !== undefined && effect.multipleValue !== null && effect.multipleValue !== "") {
        extraLines.push(`effect.MultipleValue.set(${Number(effect.multipleValue)});`);
    }
    if (effect.mechanic) extraLines.push(`effect.Mechanic.${effect.mechanic}.set();`);
    if (effect.miscValueA !== undefined && effect.miscValueA !== null && effect.miscValueA !== "") {
        extraLines.push(`effect.MiscValueA.set(${idOf(effect.miscValueA, ctx)});`);
    }
    if (effect.miscValueB !== undefined && effect.miscValueB !== null && effect.miscValueB !== "") {
        extraLines.push(`effect.MiscValueB.set(${Number(effect.miscValueB)});`);
    }
    if (hasId(effect.triggerSpell)) extraLines.push(`effect.TriggerSpell.set(${idOf(effect.triggerSpell, ctx)});`);
    // Остальные ячейки SpellEffect: период ауры и формула величины
    if (isNumber(effect.auraPeriod)) extraLines.push(`effect.AuraPeriod.set(${Number(effect.auraPeriod)});`);
    if (isNumber(effect.dieSides)) extraLines.push(`effect.PointsDieSides.set(${Number(effect.dieSides)});`);
    if (isNumber(effect.perLevel)) extraLines.push(`effect.PointsPerLevel.set(${Number(effect.perLevel)});`);
    if (isNumber(effect.perCombo)) extraLines.push(`effect.PointsPerCombo.set(${Number(effect.perCombo)});`);
    if (effect.position) {
        const { map, x, y, z, orientation } = effect.position;
        extraLines.push(`effect.TargetPosition.setSpread(${map}, ${x}, ${y}, ${z}, ${orientation ?? 0});`);
    }

    writer.line(`${opener}(effect) => {`);
    if (opener.includes(".mod(")) writer.line("    effect.clear(); // старый эффект убираем целиком");
    writer.line(`    ${chain(`effect.Type.${type}.set()`, calls, "        ")}`);
    for (const extra of extraLines) writer.line(`    ${extra}`);
    writer.line("});");
}

/**
 * Переопределение эффекта существующего заклинания (режим «изменить»).
 * mode "value" — только величина; "replace" — эффект задаётся заново.
 */
export function emitEffectInto(writer, variable, override, catalog, warnings) {
    const index = Math.max(0, Math.min(2, Number(override.index) || 0));
    if (override.mode === "replace") {
        emitEffect(writer, variable, override.effect ?? {}, index, catalog, warnings, `${variable}.Effects.mod(${index}, `);
        return;
    }
    if (override.value === undefined || override.value === null || override.value === "") return;
    writer.line(`// Эффект ${index + 1}: новая величина (базовые очки; для процентных аур это и есть процент)`);
    writer.line(`${variable}.Effects.mod(${index}, (effect) => effect.PointsBase.set(${Number(override.value)}));`);
}

/** Полный код одного заклинания. */
/** Кто и как получает заклинание: автоизучение, вкладка книги, тренер. */
function emitLearn(writer, variable, learn, spellLabel, ctx = {}) {
    if (!learn) return;
    writer.blank();
    writer.line("// Как игроки получают заклинание");
    const classes = learn.classes?.length ? `[${learn.classes.map((item) => quote(item)).join(", ")}]` : "";
    const races = learn.races?.length ? `[${learn.races.map((item) => quote(item)).join(", ")}]` : "";
    if (learn.skillLine > 0) {
        writer.line("// Вкладка книги заклинаний (SkillLine) и классы, у которых она есть");
        writer.line(`${variable}.SkillLines.add(${learn.skillLine}${classes ? `, ${classes}` : ""}${races ? `, ${races}` : ""});`);
    }
    if (learn.level > 0) {
        writer.line(`// Выучивается само при достижении ${learn.level} уровня`);
        writer.line(`${variable}.AutoLearn.add(${learn.level}${classes || races ? `, ${classes || "[]"}` : ""}${races ? `, ${races}` : ""});`);
    }
    if (hasId(learn.trainer)) {
        writer.line(`// Продаётся у тренера ${typeof learn.trainer === "object" ? "из этого модуля" : `№${learn.trainer}`} (у существа появляется собственный список обучения)`);
        writer.line(`std.CreatureTemplates.load(${idOf(learn.trainer, ctx)}).Trainer.modRefCopy((trainer) => {`);
        writer.line(`    trainer.Spells.add(${variable}.ID, ${learn.trainerCost}, ${learn.trainerLevel});`);
        writer.line("});");
    }
    if (learn.level > 0 && !learn.classes?.length) {
        writer.line("// Внимание: классы не выбраны — автоизучение сработает для всех классов.");
    }
}

export function emitSpell(ir, catalog, moduleName, warnings = []) {
    const writer = new Writer();
    const variable = constantName("SPELL", ir.id);
    const imports = new Set(["std"]);
    const ctx = { imports: new Set() };
    const parent = Number(ir.parent) || 0;

    // ── Ранги: несколько копий заклинания, связанных в цепочку ─────────────
    if (ir.ranks?.length) {
        // Ранги — это новые заклинания, поэтому править ими игровой оригинал нечем.
        if (ir.edit) {
            warnings.push(`«${locLabel(ir.name, ir.id)}»: рангами правку существующего заклинания не сделать — ранги создают новые записи. Уберите ранги или создавайте новое заклинание.`);
        }
        const rankVariables = [];
        ir.ranks.forEach((rank, index) => {
            const rankNumber = index + 1;
            const scale = (rank.scale || 100) / 100;
            const rankIr = {
                ...ir,
                ranks: undefined,
                id: `${ir.id}-rank-${rankNumber}`,
                comment: `${ir.comment ? `${ir.comment} — ` : ""}ранг ${rankNumber} (сила ${rank.scale || 100}%)`,
                effects: (ir.effects ?? []).map((effect) => ({
                    ...effect,
                    value: effect.value === undefined || effect.value === null || effect.value === "" ? effect.value : Math.round(Number(effect.value) * scale),
                })),
                levels: rank.level > 0 ? { spell: rank.level, base: rank.level, max: rank.level } : ir.levels,
                power: rank.mana > 0 && ir.power ? { ...ir.power, costBase: rank.mana } : ir.power,
                // Тренер добавляется один раз для всех рангов — ниже, после цикла.
                learn: ir.learn ? { ...ir.learn, level: rank.level > 0 ? rank.level : ir.learn.level, trainer: 0 } : undefined,
                rankNumber,
                firstRankVariable: rankVariables[0],
            };
            const result = emitSpell(rankIr, catalog, moduleName, warnings);
            for (const line of result.code.split("\n")) writer.line(line);
            // Рангу может понадобиться свой импорт (SQL для внутренней перезарядки прока)
            for (const name of result.imports ?? []) imports.add(name);
            for (const entry of result.crossImports ?? []) ctx.imports.add(entry);
            rankVariables.push(result.variable);
        });
        if (hasId(ir.learn?.trainer)) {
            writer.blank();
            writer.line(`// Все ранги продаются у тренера ${typeof ir.learn.trainer === "object" ? "из этого модуля" : `№${ir.learn.trainer}`}`);
            writer.line(`std.CreatureTemplates.load(${idOf(ir.learn.trainer, ctx)}).Trainer.modRefCopy((trainer) => {`);
            rankVariables.forEach((rankVariable, index) => {
                const level = ir.ranks[index].level > 0 ? ir.ranks[index].level : ir.learn.trainerLevel;
                writer.line(`    trainer.Spells.add(${rankVariable}.ID, ${ir.learn.trainerCost}, ${level});`);
            });
            writer.line("});");
        }
        writer.blank();
        writer.line(`/** Первый ранг — удобно ссылаться на него из других мест. */`);
        writer.line(`export const ${variable} = ${rankVariables[0]};`);
        return { variable, code: writer.text(), imports: [...imports], crossImports: [...ctx.imports] };
    }

    writer.banner(locLabel(ir.name, ir.id), ir.comment);
    const createArgs = [`MODULE`, quote(ir.id)];
    if (parent > 0) createArgs.push(String(parent));
    modifyBanner(ir, writer);
    writer.line(`export const ${variable} = ${entryExpression(ir, "std.Spells", createArgs)};`);
    writer.blank();
    if (ir.rankNumber) {
        // Подпись ранга под названием заклинания. Печатаем на всех языках, для
        // которых знаем слово: раньше их было два, и немецкий клиент не видел
        // под названием ничего. Языки, которых тут нет, лучше оставить пустыми —
        // выдуманный перевод в игре заметнее пустоты.
        for (const [column, word] of Object.entries(RANK_WORD)) {
            writer.line(`${variable}.Subtext.${column}.set(${quote(`${word} ${ir.rankNumber}`)});`);
        }
        writer.line(`${variable}.Rank.set(${ir.firstRankVariable ?? variable}.ID, ${ir.rankNumber});`);
    }

    // Совсем пустое описание заменяем автоматическим — с макросами $s1/$d, которые
    // клиент подставит сам. Иначе подсказка заклинания в игре будет пустой.
    //
    // Проверяется именно «пусто на всех языках»: прежде условием была пустота
    // русского, и описание, написанное только по-английски (или по-немецки),
    // затиралось автоматическим русским.
    if (!hasLoc(ir.description) && ir.recipeId) {
        const auto = describeSpell(ir.recipeId, ir.recipeValues ?? {});
        if (auto) {
            // Рецепты знают своё описание на русском и английском — печатаем оба,
            // остальные языки остаются пустыми: выдумывать перевод нечем.
            ir.description = { ru: auto, en: describeSpellEn(ir.recipeId, ir.recipeValues ?? {}) };
            writer.line("// Описание собрано автоматически из рецепта; $s1 и $d клиент заменит числами.");
        }
    }

    // Тексты и иконка — одной цепочкой, как принято в датаскриптах tswow.
    const textCalls = [];
    textCalls.push(...locCalls("Name", ir.name));
    // Описание и его же вариант для эффекта-ауры: клиент показывает то одно, то другое.
    for (const [column, text] of locEntries(ir.description)) {
        textCalls.push(`.Description.${column}.set(${quote(text)})`);
        textCalls.push(`.AuraDescription.${column}.set(${quote(text)})`);
    }
    if (ir.icon) textCalls.push(`.Icon.setPath(${quote(ir.icon)})`);
    if (textCalls.length > 0) writer.line(chain(variable, textCalls));

    const settings = [];
    if (ir.schoolMask?.length) {
        settings.push(`${variable}.SchoolMask.set([${ir.schoolMask.map((school) => quote(school)).join(", ")}]);`);
    }
    // Внешний вид и звук: Spell.Visual в tswow ссылается на Spell.dbc → SpellVisualID.
    // Не задан — заклинание наследует вид основы, как было до появления поля.
    if (Number(ir.visual) > 0) settings.push(`${variable}.Visual.set(${Number(ir.visual)});`);
    // Звуки идут строго ПОСЛЕ Visual.set: modRefCopy копирует то, на что ссылка
    // смотрит в этот момент, и при обратном порядке звук достался бы копии визуала
    // родителя, которую следующая строка тут же и выбросила бы.
    //
    // Именно modRefCopy, а не modRef: без копии правилась бы общая строка Blizzard,
    // и звук произнесения сменился бы у всех огненных заклинаний игры разом.
    const soundSlots = [
        ["cast", "CastKit", "при произнесении"],
        ["impact", "ImpactKit", "при попадании"],
    ];
    for (const [key, kit, what] of soundSlots) {
        const sound = Number(ir.sounds?.[key]) || 0;
        if (!sound) continue;
        settings.push(`// Звук ${what}: копия визуала и его набора, чтобы не трогать общие записи игры`);
        settings.push(`${variable}.Visual.modRefCopy((visual) => visual.${kit}.modRefCopy((kit) => kit.Sound.set(${sound})));`);
    }
    if (Number(ir.sounds?.missile) > 0) {
        settings.push("// Звук летящего снаряда живёт не в наборе, а прямо у визуала");
        settings.push(`${variable}.Visual.modRefCopy((visual) => visual.Missile.mod((missile) => missile.Sound.set(${Number(ir.sounds.missile)})));`);
    }
    if (ir.dispelType) settings.push(`${variable}.DispelType.${ir.dispelType}.set();`);
    if (ir.castTimeMs !== undefined) settings.push(`${variable}.CastTime.setSimple(${ir.castTimeMs});`);
    if (ir.cooldownMs) settings.push(`${variable}.Cooldown.Time.set(${ir.cooldownMs});`);
    if (ir.gcdMs) settings.push(`${variable}.Cooldown.GlobalTime.set(${ir.gcdMs});`);
    if (ir.power) {
        settings.push(`${variable}.Power.Type.${ir.power.type ?? "MANA"}.set();`);
        if (ir.power.costBase) settings.push(`${variable}.Power.CostBase.set(${ir.power.costBase});`);
        if (ir.power.costPercent) settings.push(`${variable}.Power.CostPercent.set(${ir.power.costPercent});`);
    }
    if (ir.range) settings.push(`${variable}.Range.setSimple(${ir.range.min ?? 0}, ${ir.range.max});`);
    if (ir.durationMs !== undefined) settings.push(`${variable}.Duration.setSimple(${ir.durationMs});`);
    if (ir.stacks) settings.push(`${variable}.Stacks.set(${ir.stacks});`);
    if (ir.maxTargets) settings.push(`${variable}.MaxTargets.set(${ir.maxTargets});`);
    if (ir.levels) {
        settings.push(`${variable}.Levels.set(${ir.levels.spell ?? 1}, ${ir.levels.base ?? 1}, ${ir.levels.max ?? 1});`);
    }
    if (settings.length > 0) {
        writer.blank();
        for (const setting of settings) writer.line(setting);
    }

    if (ir.attributes?.length) {
        writer.blank();
        writer.line("// Флаги поведения заклинания");
        for (const attribute of ir.attributes) writer.line(`${variable}.Attributes.${attribute}.set(true);`);
    }

    if (ir.effects?.length || ir.clearEffects) {
        writer.blank();
        if (ir.clearEffects) {
            writer.line("// Эффекты собираются заново, чтобы от заклинания-основы ничего лишнего не осталось.");
            writer.line(`${variable}.Effects.clearAll();`);
        }
        ir.effects.forEach((effect, index) => emitEffect(writer, variable, effect, index, catalog, warnings, undefined, ctx));
    }

    if (ir.proc) {
        writer.blank();
        writer.line("// Условия срабатывания прока.");
        writer.line("// Значения записаны числами по SpellMgr.h ядра: одноимённое перечисление");
        writer.line("// внутри tswow смещено, и по именам прок молча не сработал бы.");
        const flags = (ir.proc.flagNames ?? []).filter((name) => CORE_PROC_FLAGS[name] !== undefined);
        const mask = flags.reduce((total, name) => total | CORE_PROC_FLAGS[name], 0);
        if (ir.proc.comment) writer.line(`// ${ir.proc.comment}`);
        if (mask > 0) {
            writer.line(`// ${flags.join(" | ")}`);
            writer.line(`(${variable}.Proc.TriggerMask as any).set(0x${mask.toString(16).toUpperCase()});`);
        }
        if (ir.proc.chance) writer.line(`${variable}.Proc.Chance.set(${ir.proc.chance});`);
        if (ir.proc.hitMask?.length) {
            writer.line(`${variable}.Proc.HitMask.set([${ir.proc.hitMask.map((hit) => quote(hit)).join(", ")}]);`);
        }
        if (ir.proc.cooldownMs) {
            // Внутренняя перезарядка живёт только в SQL-таблице spell_proc:
            // строка уже создана настройками прока выше, поэтому её достаточно найти.
            imports.add("SQL");
            writer.line("// Внутренняя перезарядка прока (колонка Cooldown таблицы spell_proc)");
            writer.line(`const [${variable}_PROC] = SQL.spell_proc.queryAll({ SpellId: ${variable}.ID });`);
            writer.line(`if (${variable}_PROC) ${variable}_PROC.Cooldown.set(${ir.proc.cooldownMs});`);
        }
    }

    emitLearn(writer, variable, ir.learn, locLabel(ir.name, ir.id), ctx);

    return { variable, code: writer.text(), imports: [...imports], crossImports: [...ctx.imports] };
}
