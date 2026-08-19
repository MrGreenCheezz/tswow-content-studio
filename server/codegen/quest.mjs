// Печать кода заданий.

import { constantName, quote } from "../../shared/model.mjs";
import { entryExpression, hasId, idOf, modifyBanner, Writer } from "./emit.mjs";

export function emitQuest(ir, _catalog, _moduleName, warnings = []) {
    const writer = new Writer();
    const ctx = { imports: new Set() };
    const imports = new Set(["std"]);
    const variable = constantName("QUEST", ir.id);

    writer.banner(ir.name?.ru || ir.id, ir.comment);
    const createArgs = ["MODULE", quote(ir.id)];
    if (Number(ir.parent) > 0) createArgs.push(String(Number(ir.parent)));
    modifyBanner(ir, writer);
    writer.line(`export const ${variable} = ${entryExpression(ir, "std.Quests", createArgs)};`);
    writer.blank();

    const text = (field, value) => {
        if (value?.ru) writer.line(`${variable}.${field}.ruRU.set(${quote(value.ru)});`);
        if (value?.en) writer.line(`${variable}.${field}.enGB.set(${quote(value.en)});`);
    };
    text("Name", ir.name);
    text("PickupText", ir.description);
    text("ObjectiveText", ir.objectiveText);
    text("CompleteText", ir.completeText);

    writer.blank();
    writer.line(`${variable}.QuestLevel.set(${ir.questLevel ?? 1});`);
    writer.line(`${variable}.MinLevel.set(${ir.minLevel ?? 1});`);
    if (ir.timeLimitSeconds) writer.line(`${variable}.TimeAllowed.set(${ir.timeLimitSeconds});`);
    if (hasId(ir.startItem)) writer.line(`${variable}.StartItem.set(${idOf(ir.startItem, ctx)});`);
    if (ir.nextQuest) writer.line(`${variable}.NextQuest.set(${ir.nextQuest});`);
    if (ir.prevQuest) writer.line(`${variable}.PrevQuest.set(${ir.prevQuest});`);
    if (ir.repeatable) writer.line(`${variable}.SpecialFlags.REPEATABLE.set(true);`);

    if (hasId(ir.starter) || hasId(ir.ender)) {
        writer.blank();
        writer.line("// Кто выдаёт и кому сдавать");
        const same = JSON.stringify(ir.starter) === JSON.stringify(ir.ender);
        if (hasId(ir.gameEvent) && hasId(ir.starter)) {
            // Ядро включает выдачу задания вместе с событием только через game_event_creature_quest
            // (пара «NPC → задание» появляется у NPC на время события). В creature_queststarter
            // задание при этом ставить нельзя — иначе оно доступно всегда.
            imports.add("SQL");
            writer.line("// Выдаётся только во время события: пара «NPC → задание» включается вместе с событием");
            writer.line(`SQL.game_event_creature_quest.add(${idOf(ir.starter, ctx)}, ${variable}.ID).eventEntry.set(${idOf(ir.gameEvent, ctx)});`);
            writer.line(`${variable}.Questgiver.addCreatureEnder(${idOf(ir.ender, ctx)});`);
        } else if (hasId(ir.starter) && same) {
            writer.line(`${variable}.Questgiver.addCreatureBoth(${idOf(ir.starter, ctx)});`);
        } else {
            if (hasId(ir.starter)) writer.line(`${variable}.Questgiver.addCreatureStarter(${idOf(ir.starter, ctx)});`);
            if (hasId(ir.ender)) writer.line(`${variable}.Questgiver.addCreatureEnder(${idOf(ir.ender, ctx)});`);
        }
    } else {
        if (!ir.edit) warnings.push(`«${ir.name?.ru || ir.id}»: не указан NPC, выдающий задание — взять его в игре будет негде.`);
    }

    const creatures = ir.objectives?.creatures ?? [];
    const items = ir.objectives?.items ?? [];
    if (creatures.length > 0 || items.length > 0) {
        writer.blank();
        writer.line("// Цели задания");
        for (const entry of creatures) writer.line(`${variable}.Objectives.Entity.add(${idOf(entry.id, ctx)}, ${entry.count});`);
        for (const entry of items) writer.line(`${variable}.Objectives.Item.add(${idOf(entry.item, ctx)}, ${entry.count});`);
        if (creatures.length + items.length > 4) {
            warnings.push(`«${ir.name?.ru || ir.id}»: у задания больше четырёх целей — игра учтёт только первые четыре.`);
        }
    }

    const rewards = ir.rewards ?? {};
    if (rewards.money || rewards.items?.length || rewards.choiceItems?.length) {
        writer.blank();
        writer.line("// Награда");
        if (rewards.money) writer.line(`${variable}.Rewards.Money.set(${rewards.money});`);
        for (const entry of rewards.items ?? []) writer.line(`${variable}.Rewards.Item.add(${idOf(entry.item, ctx)}, ${entry.count});`);
        for (const entry of rewards.choiceItems ?? []) writer.line(`${variable}.Rewards.ChoiceItem.add(${idOf(entry.item, ctx)}, ${entry.count});`);
    }

    return { variable, code: writer.text(), imports: [...imports], crossImports: [...ctx.imports] };
}
