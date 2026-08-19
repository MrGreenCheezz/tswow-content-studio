// Печать кода ремесла: рецепты крафта и новые профессии.

import { constantName, quote } from "../../shared/model.mjs";
import { entryExpression, hasId, idOf, modifyBanner, Writer } from "./emit.mjs";

export function emitProfession(ir, _catalog, _moduleName, warnings = []) {
    const writer = new Writer();
    const ctx = { imports: new Set() };

    if (ir.mode === "craft") {
        const variable = constantName("RECIPE", ir.id);
        writer.banner(ir.name?.ru || ir.id, ir.comment);
        if (!hasId(ir.output)) warnings.push(`«${ir.name?.ru || ir.id}»: не выбран создаваемый предмет — рецепт бесполезен.`);
        if (ir.reagents.length === 0) warnings.push(`«${ir.name?.ru || ir.id}»: у рецепта нет реагентов — предмет будет создаваться бесплатно.`);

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
        if (ir.name?.ru) writer.line(`${variable}.AsSpell().Name.ruRU.set(${quote(ir.name.ru)});`);
        if (ir.name?.en) writer.line(`${variable}.AsSpell().Name.enGB.set(${quote(ir.name.en)});`);
        if (ir.description?.ru) writer.line(`${variable}.AsSpell().Description.ruRU.set(${quote(ir.description.ru)});`);
        if (ir.description?.en) writer.line(`${variable}.AsSpell().Description.enGB.set(${quote(ir.description.en)});`);
        return { variable, code: writer.text(), imports: ["std"], crossImports: [...ctx.imports] };
    }

    const variable = constantName("RECIPE", ir.id);
    writer.banner(ir.name?.ru || ir.id, ir.comment);
    modifyBanner(ir, writer);
    writer.line(`export const ${variable} = ${entryExpression(ir, "std.Professions", ["MODULE", quote(ir.id)])};`);
    writer.blank();
    if (ir.name?.ru || ir.name?.en) {
        writer.line(`${variable}.Name.set({ ruRU: ${quote(ir.name.ru || ir.name.en)}, enGB: ${quote(ir.name.en || ir.name.ru)} });`);
    }
    writer.line(`${variable}.setHasCrafting(${ir.crafting ? "true" : "false"});`);
    writer.line("// Ступени профессии: предел навыка и подпись ступени.");
    for (const rank of ir.ranks) {
        writer.line(`${variable}.Ranks.add(MODULE, ${quote(rank.id)}, ${rank.maxSkill}, { ruRU: ${quote(rank.ru)}, enGB: ${quote(rank.en)} });`);
    }
    return { variable, code: writer.text(), imports: ["std"] };
}
