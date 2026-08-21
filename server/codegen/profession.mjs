// Печать кода ремесла: рецепты крафта и новые профессии.

import { constantName, quote } from "../../shared/model.mjs";
import { entryExpression, hasId, hasLoc, idOf, locAssign, locLabel, locLiteral, modifyBanner, Writer } from "./emit.mjs";

export function emitProfession(ir, _catalog, _moduleName, warnings = []) {
    const writer = new Writer();
    const ctx = { imports: new Set() };

    if (ir.mode === "craft") {
        const variable = constantName("RECIPE", ir.id);
        writer.banner(locLabel(ir.name, ir.id), ir.comment);
        if (!hasId(ir.output)) warnings.push(`«${locLabel(ir.name, ir.id)}»: не выбран создаваемый предмет — рецепт бесполезен.`);
        if (ir.reagents.length === 0) warnings.push(`«${locLabel(ir.name, ir.id)}»: у рецепта нет реагентов — предмет будет создаваться бесплатно.`);

        writer.line(typeof ir.professionId === "object" ? "// Рецепт добавляется к профессии из этого модуля." : `// Рецепт добавляется к существующей профессии №${ir.professionId}.`);
        writer.line(`export const ${variable} = std.Professions.load(${idOf(ir.professionId, ctx)}).Recipes.addGet(MODULE, ${quote(ir.id)});`);
        writer.blank();
        if (hasId(ir.output)) writer.line(`${variable}.OutputItem.set(${idOf(ir.output, ctx)});`);
        writer.line(`${variable}.OutputCount.set(${ir.outputCount});`);
        for (const reagent of ir.reagents) writer.line(`${variable}.Reagents.add(${idOf(reagent.item, ctx)}, ${reagent.count});`);
        writer.line(`// Цвета сложности: до ${ir.yellow} — оранжевый, с ${ir.yellow} — жёлтый, с ${ir.gray} — серый.`);
        writer.line(`${variable}.Ranks.set(${ir.yellow}, ${ir.gray});`);
        writer.line(`${variable}.CastTime.setSimple(${ir.castTimeMs});`);
        if (ir.focus > 0) writer.line(`${variable}.SpellFocus.set(${ir.focus});`);
        writer.line(`// Рецепт выучивается автоматически при достижении ступени.`);
        writer.line(`${variable}.LearnOnRank(${quote(ir.learnTier)});`);
        writer.blank();
        writer.line("// Название и описание самого заклинания создания");
        locAssign(writer, `${variable}.AsSpell().Name`, ir.name);
        locAssign(writer, `${variable}.AsSpell().Description`, ir.description);
        return { variable, code: writer.text(), imports: ["std"], crossImports: [...ctx.imports] };
    }

    const variable = constantName("RECIPE", ir.id);
    writer.banner(locLabel(ir.name, ir.id), ir.comment);
    modifyBanner(ir, writer);
    writer.line(`export const ${variable} = ${entryExpression(ir, "std.Professions", ["MODULE", quote(ir.id)])};`);
    writer.blank();
    if (hasLoc(ir.name)) writer.line(`${variable}.Name.set(${locLiteral(ir.name)});`);
    writer.line(`${variable}.setHasCrafting(${ir.crafting ? "true" : "false"});`);
    writer.line("// Ступени профессии: предел навыка и подпись ступени.");
    for (const rank of ir.ranks) {
        writer.line(`${variable}.Ranks.add(MODULE, ${quote(rank.id)}, ${rank.maxSkill}, ${locLiteral(rank)});`);
    }
    return { variable, code: writer.text(), imports: ["std"] };
}
