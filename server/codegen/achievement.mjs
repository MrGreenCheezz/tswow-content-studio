// Печать кода достижений с условиями и наградами.

import { constantName, quote } from "../../shared/model.mjs";
import { CRITERIA_TYPES } from "../../shared/recipes/achievement.mjs";
import { entryExpression, hasId, idOf, modifyBanner, Writer } from "./emit.mjs";

const loc = (value) => `{ ruRU: ${quote(value?.ru ?? "")}, enGB: ${quote(value?.en || value?.ru || "")} }`;

/** Одно условие: типизированный шаблон tswow, где он есть, иначе Asset/Quantity. */
function criteriaLines(criteria, ctx) {
    const spec = CRITERIA_TYPES.find((entry) => entry.value === criteria.type);
    if (!spec) return [];
    const p = criteria.params ?? {};
    const num = (key, fallback = 0) => (p[key] && typeof p[key] === "object" ? idOf(p[key], ctx) : Number.isFinite(Number(p[key])) ? Number(p[key]) : fallback);
    const lines = [`criteria.Type.${spec.type}.set()`];
    switch (criteria.type) {
        case "kill":
            lines[0] += `.CreatureTemplate.set(${num("creature")}).KillQuantity.set(${num("count", 1)});`;
            break;
        case "quest":
            lines[0] += `.Quest.set(${num("quest")}).QuestCount.set(1);`;
            break;
        case "questCount":
            lines[0] += `.TotalQuestCount.set(${num("count", 1)});`;
            break;
        case "level":
            lines[0] += `.Level.set(${num("level", 1)});`;
            break;
        case "skill":
            lines[0] += `.Skill.set(${num("skill")}).SkillLevel.set(${num("level", 1)});`;
            break;
        case "achievement":
            lines[0] += `.CompletedAchievement.set(${num("achievement")});`;
            break;
        case "cast":
            lines[0] += `.Spell.set(${num("spell")}).SpellCount.set(${num("count", 1)});`;
            break;
        case "learn":
            lines[0] += `.Spell.set(${num("spell")});`;
            break;
        case "equip":
            lines[0] += `.Item.set(${num("item")}).ItemCount.set(${num("count", 1)});`;
            break;
        case "loot":
        case "own":
        case "use":
            // У этих типов tswow не даёт именованных полей — пишем в общие ячейки записи.
            lines[0] += ";";
            lines.push(`// Предмет и количество для этого типа условия хранятся в общих полях записи.`);
            lines.push(`criteria.Type.${spec.type}.set(); (criteria as any).Asset.set(${num("item")}); (criteria as any).Quantity.set(${num("count", 1)});`);
            lines.splice(0, 1);
            break;
        case "reputation":
            lines[0] += `.Faction.set(${num("faction")}).ReputationAmount.set(${num("amount", 1)});`;
            break;
        case "exalted":
            lines[0] += `.FactionCount.set(${num("count", 1)});`;
            break;
        case "emote":
            lines[0] += `.Emote.set(${num("emote")}).EmoteCount.set(${num("count", 1)});`;
            break;
        case "killedBy":
            lines[0] += `.CreatureTemplate.set(${num("creature")});`;
            break;
        case "explore":
            lines[0] += `.WorldMapOverlay.set(${num("overlay")});`;
            break;
        default:
            lines[0] += ";";
    }
    return lines;
}

export function emitAchievement(ir, _catalog, _moduleName, warnings = []) {
    const writer = new Writer();
    const ctx = { imports: new Set() };
    const variable = constantName("ACHIEVEMENT", ir.id);
    writer.banner(ir.name?.ru || ir.id, ir.comment);
    modifyBanner(ir, writer);
    writer.line(`export const ${variable} = ${entryExpression(ir, "std.Achievements", ["MODULE", quote(ir.id)])};`);
    writer.blank();
    if (ir.name?.ru) writer.line(`${variable}.Name.ruRU.set(${quote(ir.name.ru)});`);
    if (ir.name?.en) writer.line(`${variable}.Name.enGB.set(${quote(ir.name.en)});`);
    if (ir.description?.ru) writer.line(`${variable}.Description.ruRU.set(${quote(ir.description.ru)});`);
    if (ir.description?.en) writer.line(`${variable}.Description.enGB.set(${quote(ir.description.en)});`);
    if (ir.icon) writer.line(`${variable}.Icon.setPath(${quote(ir.icon)});`);
    writer.line(`${variable}.Points.set(${ir.points});`);
    writer.line(`${variable}.Faction.${ir.faction}.set();`);
    if (ir.category) writer.line(`${variable}.Category.set(${ir.category});`);
    const flags = [];
    if (ir.hidden) flags.push("Hidden");
    if (!ir.requireAll && ir.criteria.length > 1) flags.push("CriteriaCount");
    if (flags.length) writer.line(`${variable}.Flags.set([${flags.map((flag) => quote(flag)).join(", ")}]);`);

    if (ir.criteria.length === 0) {
        warnings.push(`«${ir.name?.ru || ir.id}»: у достижения нет ни одного условия — его нельзя будет получить.`);
    } else {
        writer.blank();
        writer.line("// Условия выполнения");
        ir.criteria.forEach((criteria, index) => {
            const spec = CRITERIA_TYPES.find((entry) => entry.value === criteria.type);
            writer.line(`// ${index + 1}. ${spec?.label ?? criteria.type}`);
            writer.line(`${variable}.Criteria.addMod(MODULE, ${quote(`${ir.id}-criteria-${index + 1}`)}, (criteria) => {`);
            for (const line of criteriaLines(criteria, ctx)) writer.line(`    ${line}`);
            if (criteria.description?.ru) writer.line(`    criteria.Description.ruRU.set(${quote(criteria.description.ru)});`);
            writer.line("});");
        });
    }

    if (ir.rewardTitle || hasId(ir.rewardItem) || ir.mail) {
        writer.blank();
        writer.line("// Награда");
        if (ir.rewardTitle) writer.line(`${variable}.Rewards.Title.set(${ir.rewardTitle});`);
        if (hasId(ir.rewardItem)) writer.line(`${variable}.Rewards.Item.set(${idOf(ir.rewardItem, ctx)});`);
        if (ir.mail) writer.line(`${variable}.Rewards.Mail.set(${idOf(ir.mail.sender, ctx)}, ${loc(ir.mail.subject)}, ${loc(ir.mail.body)});`);
    }
    return { variable, code: writer.text(), imports: ["std"], crossImports: [...ctx.imports] };
}
