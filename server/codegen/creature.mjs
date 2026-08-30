// Печать кода существ (NPC).

import { actionOf, eventOf, targetOf } from "../../shared/behaviors.mjs";
import { constantName, quote } from "../../shared/model.mjs";
import { entryExpression, enumKey, hasId, hasLoc, idOf, locAssign, locLabel, locLiteral, modifyBanner, Writer } from "./emit.mjs";
import { lootCall, lootWarnings } from "./world.mjs";

/** Таблица добычи: собственная копия, чтобы не трогать чужие таблицы. */
function emitLoot(writer, target, rows, title, ctx, warnings, label) {
    // Придирки к таблице считаются раньше печати: пустая таблица ничего не печатает,
    // но сказать о её строках всё равно есть что.
    lootWarnings(rows, label, warnings, title);
    if (!rows?.length) return;
    writer.blank();
    writer.line(`// ${title}`);
    writer.line(`${target}.modRefCopy((loot) => {`);
    for (const row of rows) writer.line(`    loot.${lootCall(row, ctx)};`);
    if (rows.some((row) => row.group > 0)) writer.line("// Строки с одинаковой группой (>0): выпадает только одна из них.");
    writer.line("});");
}

/** Одна строка SmartScript-цели. */
function targetCall(rule) {
    switch (rule.target) {
        case "victim":
            return ".Target.setVictim()";
        case "randomEnemy":
            return ".Target.setHostileRandom()";
        case "randomEnemyNotTop":
            return ".Target.setHostileRandomNotTop()";
        case "invoker":
            return ".Target.setActionInvoker()";
        case "closestPlayer":
            return ".Target.setClosestPlayer(30)";
        case "closestFriendly":
            return ".Target.setClosestFriendly(30, 0)";
        case "self":
        default:
            return ".Target.setSelf()";
    }
}

/** Действие SmartScript по правилу поведения. */
function actionCall(rule, warnings, owner, ctx) {
    const params = rule.params ?? {};
    const number = (key, fallback = 0) => (params[key] && typeof params[key] === "object" ? idOf(params[key], ctx) : Number.isFinite(Number(params[key])) ? Number(params[key]) : fallback);
    switch (rule.action) {
        case "cast":
            if (!hasId(params.spell)) warnings.push(`«${owner}»: в правиле «применить заклинание» не выбрано заклинание.`);
            return `.Action.setCast(${number("spell")}, 0, 0)${targetCall(rule)}`;
        case "say": {
            const text = params.text ?? {};
            // Тип реплики задаётся полем Type у BroadcastText; для простоты используем
            // прямую подпись — «крик» отражаем в комментарии, движок покажет как речь.
            return `.Action.setTalk(${locLiteral(text)}, 5000).Target.setSelf()`;
        }
        case "summon": {
            if (!hasId(params.creature)) warnings.push(`«${owner}»: в правиле «призвать» не выбрано существо.`);
            const duration = number("duration");
            return `.Action.setSummonCreature(${number("creature")}, ${duration > 0 ? quote("TIME_OR_DEATH") : quote("DEATH")}, ${duration * 1000}, 1).Target.setSelf()`;
        }
        case "flee":
            return ".Action.setFleeForAssist(0).Target.setSelf()";
        case "callHelp":
            return `.Action.setCallForHelp(${number("radius", 20)}, 0).Target.setSelf()`;
        case "emote":
            return `.Action.setPlayEmote(${number("emote", 1)}).Target.setSelf()`;
        case "aura":
            return `.Action.setAddAura(${number("spell")}).Target.setSelf()`;
        case "die":
            return ".Action.setDie().Target.setSelf()";
        case "evade":
            return ".Action.setEvade().Target.setSelf()";
        case "threatAll":
            return `.Action.setThreatAllPct(${Math.max(0, number("percent"))}, ${Math.max(0, -number("percent"))}).Target.setSelf()`;
        case "combatZone":
            return ".Action.setSetInCombatWithZone().Target.setSelf()";
        case "faction":
            return `.Action.setSetFaction(${number("faction", 35)}).Target.setSelf()`;
        case "morph":
            return `.Action.setMorphToEntryOrModel(${number("creature")}, 0).Target.setSelf()`;
        default:
            warnings.push(`«${owner}»: неизвестное действие «${rule.action}» пропущено.`);
            return "";
    }
}

/** Регистрация события SmartScript. */
function eventOpen(rule) {
    const params = rule.params ?? {};
    const number = (key, fallback = 0) => (Number.isFinite(Number(params[key])) ? Number(params[key]) : fallback);
    const seconds = (key, fallback) => number(key, fallback) * 1000;
    switch (rule.event) {
        case "aggro":
            return "onAggro(";
        case "timerCombat":
            return `onUpdateIc(${seconds("first", 5)}, ${seconds("first", 5)}, ${seconds("repeat", 10)}, ${seconds("repeat", 10)}, `;
        case "timerOoc":
            return `onUpdateOoc(${seconds("first", 10)}, ${seconds("first", 10)}, ${seconds("repeat", 30)}, ${seconds("repeat", 30)}, `;
        case "healthPct": {
            const repeat = seconds("repeat", 0);
            return `onHealthPct(0, ${number("hp", 30)}, ${repeat}, ${repeat}, `;
        }
        case "kill":
            return "onKill(0, 0, 1, 0, ";
        case "death":
            return "onDeath(";
        case "evade":
            return "onEvade(";
        case "respawn":
            return "onRespawn(0, 0, 0, ";
        case "friendlyHealth":
            return `onFriendlyHealthPct(0, ${number("hp", 40)}, ${seconds("repeat", 8)}, ${seconds("repeat", 8)}, `;
        case "spellHit":
            return `onSpellhit(${number("spell", 0)}, 0, 0, 0, `;
        default:
            return "";
    }
}

/** Блок поведения: по одному вызову на правило. */
function emitBehaviors(writer, variable, rules, warnings, owner, ctx) {
    if (!rules?.length) return;
    writer.blank();
    writer.line("// Поведение в бою — штатный SmartScript, никакого кода на сервере не нужно.");
    for (const rule of rules) {
        const event = eventOf(rule.event);
        const action = actionOf(rule.action);
        const open = eventOpen(rule);
        const call = actionCall(rule, warnings, owner, ctx);
        if (!open || !call) continue;
        const targetLabel = action?.needsTarget ? ` → ${targetOf(rule.target)?.label ?? "на себя"}` : "";
        writer.line(`// ${event?.label ?? rule.event}: ${action?.label ?? rule.action}${targetLabel}`);
        writer.line(`${variable}.Scripts.${open}(script) => {`);
        writer.line(`    script${call};`);
        if (Number(rule.chance) > 0 && Number(rule.chance) < 100) writer.line(`    script.Chance.set(${Number(rule.chance)});`);
        writer.line("});");
    }
}

/** Диалог: текст приветствия и варианты ответа с действиями. */
function emitGossip(writer, variable, gossip, id, ctx, extras) {
    if (!gossip) return;
    writer.blank();
    writer.line("// Диалог: собственное меню с постоянным номером в модуле");
    writer.line(`${variable}.Gossip.modNewStatic(MODULE, ${quote(`${id}-gossip`)}, (gossip) => {`);
    if (hasLoc(gossip.text)) writer.line(`    gossip.Text.add(${locLiteral(gossip.text)});`);
    (gossip.options ?? []).forEach((option, optionIndex) => {
        writer.line("    gossip.Options.addMod((option) => {");
        writer.line(`        option.Text.setSimple(${locLiteral(option.text)});`);
        const icon = option.icon || (option.action === "vendor" ? "VENDOR" : option.action === "trainer" ? "TRAINER" : "CHAT");
        writer.line(`        option.Icon.${icon}.set();`);
        switch (option.action) {
            case "vendor":
                writer.line("        option.Action.VENDOR.set();");
                break;
            case "trainer":
                writer.line("        option.Action.TRAINER.setOwner();");
                break;
            case "innkeeper":
                writer.line("        option.Action.INNKEEPER.set();");
                break;
            case "banker":
                writer.line("        option.Action.BANKER.set();");
                break;
            case "submenu":
                writer.line("        option.Action.GOSSIP.setNew((sub) => {");
                writer.line(`            sub.Text.add(${locLiteral(option.reply)});`);
                writer.line("        });");
                break;
            case "teleport": {
                const pos = option.position ?? {};
                writer.line("        // При выборе — телепорт игрока: координаты берутся у цели, сама цель — игрок");
                writer.line(`        ${variable}.Scripts.onGossipSelect(gossip.ID, option.OptionID, (script) => {`);
                writer.line(`            script.Action.setTeleport(${Number(pos.map) || 0}).Target.setPosition({ map: ${Number(pos.map) || 0}, x: ${Number(pos.x) || 0}, y: ${Number(pos.y) || 0}, z: ${Number(pos.z) || 0}, o: ${Number(pos.o) || 0} }).Target.setActionInvoker();`);
                writer.line("        });");
                break;
            }
            case "cast":
                if (hasId(option.spell)) {
                    writer.line(`        ${variable}.Scripts.onGossipSelect(gossip.ID, option.OptionID, (script) => {`);
                    writer.line(`            script.Action.setCast(${idOf(option.spell, ctx)}, 0, 0).Target.setActionInvoker();`);
                    writer.line("        });");
                }
                break;
            case "item":
                if (hasId(option.item)) {
                    writer.line(`        ${variable}.Scripts.onGossipSelect(gossip.ID, option.OptionID, (script) => {`);
                    writer.line(`            script.Action.setAddItem(${idOf(option.item, ctx)}, ${Number(option.count) || 1}).Target.setActionInvoker();`);
                    writer.line("        });");
                }
                break;
            case "quest":
                if (hasId(option.quest)) {
                    // Задание может быть из этого же модуля, а файл заданий собирается позже —
                    // поэтому SmartScript уезжает в quests.ts (см. extras) со своими импортами.
                    const questCtx = { imports: new Set() };
                    writer.line("        // Предложение задания подключается в файле заданий (quests.ts).");
                    extras.push({
                        file: "quests",
                        code: [
                            `// Диалог существа: вариант «${option.text?.ru ?? ""}» предлагает задание`,
                            `${variable}.Scripts.onGossipSelect(${variable}.Gossip.get(), ${optionIndex}, (script) => {`,
                            `    script.Action.setOfferQuest(${idOf(option.quest, questCtx)}, 0).Target.setActionInvoker();`,
                            "});",
                        ].join("\n"),
                        imports: [`creatures|${variable}`, ...questCtx.imports],
                    });
                }
                break;
            default:
                // Просто закрыть окно — действие не нужно.
                break;
        }
        writer.line("    });");
    });
    writer.line("});");
}

export function emitCreature(ir, _catalog, _moduleName, warnings = []) {
    const writer = new Writer();
    const ctx = { imports: new Set() };
    const variable = constantName("NPC", ir.id);

    writer.banner(locLabel(ir.name, ir.id), ir.comment);
    const createArgs = ["MODULE", quote(ir.id)];
    if (Number(ir.parent) > 0) createArgs.push(String(Number(ir.parent)));
    modifyBanner(ir, writer);
    writer.line(`export const ${variable} = ${entryExpression(ir, "std.CreatureTemplates", createArgs)};`);
    writer.blank();

    locAssign(writer, `${variable}.Name`, ir.name);
    locAssign(writer, `${variable}.Subname`, ir.subname);

    writer.blank();
    if (ir.model > 0) {
        writer.line("// Внешний вид: номер модели существа-донора.");
        // create(parent) копирует все модели основы. Явно выбранная модель
        // должна заменить их, иначе движок всё ещё может выбрать модель основы.
        if (Number(ir.parent) > 0) writer.line(`${variable}.Models.clearAll();`);
        writer.line(`${variable}.Models.addIds(${ir.model});`);
    } else if (!ir.parent) {
        if (!ir.edit) warnings.push(`«${locLabel(ir.name, ir.id)}»: не выбран внешний вид — существо будет невидимым.`);
    }

    if (ir.level) writer.line(`${variable}.Level.set(${ir.level.min}, ${ir.level.max});`);
    if (ir.faction !== undefined) writer.line(`${variable}.FactionTemplate.set(${ir.faction});`);
    if (enumKey(ir.type, warnings, "Тип существа")) writer.line(`${variable}.Type.${ir.type}.set();`);
    if (enumKey(ir.rank, warnings, "Ранг")) writer.line(`${variable}.Rank.${ir.rank}.set();`);
    if (enumKey(ir.unitClass, warnings, "Класс существа")) writer.line(`${variable}.UnitClass.${ir.unitClass}.set();`);
    if (ir.stats) {
        writer.line("// Множители к базовым характеристикам существа его уровня.");
        writer.line(
            `${variable}.Stats.set(${ir.stats.health}, ${ir.stats.mana}, ${ir.stats.armor}, ${ir.stats.damage}, ${ir.stats.experience});`,
        );
    }
    if (ir.scale && ir.scale !== 1) writer.line(`${variable}.Scale.set(${ir.scale});`);
    if (ir.attackTimeMs) writer.line(`${variable}.AttackTime.set(${ir.attackTimeMs});`);
    if (ir.gold) writer.line(`${variable}.Gold.set(${ir.gold.min}, ${ir.gold.max});`);
    if (enumKey(ir.movement, warnings, "Движение")) writer.line(`${variable}.MovementType.${ir.movement}.set();`);
    if (ir.npcFlags?.length) {
        writer.line(`${variable}.NPCFlags.set([${ir.npcFlags.map((flag) => quote(flag)).join(", ")}]);`);
    }
    if (ir.unitFlags?.length) {
        writer.line("// Неатакуемый мирный NPC.");
        writer.line(`${variable}.UnitFlags.add([${ir.unitFlags.map((flag) => quote(flag)).join(", ")}]);`);
    }

    if (ir.vendorItems?.length) {
        writer.blank();
        writer.line("// Ассортимент торговца");
        ir.vendorItems.forEach((entry, index) => {
            let costId = "0";
            if (entry.cost) {
                // Особая цена: запись ItemExtendedCost (честь / очки арены / предметы-жетоны) вместо золота
                const costVar = `${variable}_COST_${index + 1}`;
                const parts = [];
                if (entry.cost.honor) parts.push(`${entry.cost.honor} чести`);
                if (entry.cost.arena) parts.push(`${entry.cost.arena} очков арены`);
                for (const token of entry.cost.items) parts.push(`${token.count} × предмет ${typeof token.item === "object" ? token.item.id : token.item}`);
                writer.line(`// Цена: ${parts.join(" + ")}`);
                writer.line(`const ${costVar} = std.ExtendedCost.create();`);
                if (entry.cost.honor) writer.line(`${costVar}.HonorPoints.set(${entry.cost.honor});`);
                if (entry.cost.arena) writer.line(`${costVar}.ArenaPoints.set(${entry.cost.arena});`);
                for (const token of entry.cost.items) writer.line(`${costVar}.Items.add(${idOf(token.item, ctx)}, ${token.count});`);
                costId = `${costVar}.ID`;
            }
            const tail = entry.maxCount || entry.incrTime ? `, ${entry.maxCount}, ${entry.incrTime}` : "";
            writer.line(`${variable}.Vendor.add(${idOf(entry.item, ctx)}, ${costId}${tail});`);
        });
        if (ir.vendorItems.some((entry) => entry.maxCount && !entry.incrTime)) warnings.push(`«${locLabel(ir.name, ir.id)}»: у товара с ограниченным запасом не задано время восстановления — запас не пополнится.`);
    }

    if (ir.trainer) {
        writer.blank();
        writer.line("// Обучение: собственный список тренера");
        writer.line(`${variable}.Trainer.modRefCopy((trainer) => {`);
        if (hasLoc(ir.trainer.greeting)) writer.line(`    trainer.Greeting.set(${locLiteral(ir.trainer.greeting)});`);
        for (const entry of ir.trainer.spells) {
            writer.line(`    trainer.Spells.add(${idOf(entry.spell, ctx)}, ${entry.cost}, ${entry.level});`);
        }
        writer.line("});");
        if (ir.trainer.spells.length === 0) warnings.push(`«${locLabel(ir.name, ir.id)}»: тренер ничему не учит — добавьте заклинания.`);
    }

    const extras = [];
    emitGossip(writer, variable, ir.gossip, ir.id, ctx, extras);
    emitLoot(writer, `${variable}.NormalLoot`, ir.loot, "Добыча с трупа", ctx, warnings, locLabel(ir.name, ir.id));
    emitLoot(writer, `${variable}.SkinningLoot`, ir.skinningLoot, "Добыча при снятии шкуры", ctx, warnings, locLabel(ir.name, ir.id));
    emitLoot(writer, `${variable}.PickpocketLoot`, ir.pickpocketLoot, "Добыча из карманов", ctx, warnings, locLabel(ir.name, ir.id));
    emitBehaviors(writer, variable, ir.behaviors, warnings, locLabel(ir.name, ir.id), ctx);

    const patrol = ir.patrol ?? [];
    let spawns = ir.spawns ?? [];
    if (patrol.length > 0 && spawns.length === 0) {
        // Маршрут есть, а точки появления нет — ставим существо в начало маршрута.
        spawns = [patrol[0]];
    }
    if (spawns.length) {
        writer.blank();
        writer.line("// Точки появления в мире");
        spawns.forEach((spawn, index) => {
            const position = `{ map: ${spawn.map}, x: ${spawn.x}, y: ${spawn.y}, z: ${spawn.z}, o: ${spawn.o} }`;
            if (index === 0 && patrol.length > 0) {
                writer.line("// Первая точка получает маршрут патруля; существо ходит по нему по кругу.");
                writer.line(`${variable}.Spawns.addMod(MODULE, ${quote(`${ir.id}-spawn-${index + 1}`)}, [${position}], (spawn) => {`);
                writer.line(`    spawn.PatrolPath.add(${quote(ir.patrolPace ?? "WALK")}, [`);
                for (const point of patrol) {
                    const delay = point.delay ? `, delay: ${Math.round(point.delay * 1000)}` : "";
                    writer.line(`        { map: ${point.map}, x: ${point.x}, y: ${point.y}, z: ${point.z}, o: ${point.o}${delay} },`);
                }
                writer.line("    ]);");
                writer.line("});");
                return;
            }
            if (hasId(ir.gameEvent)) {
                writer.line(`${variable}.Spawns.addMod(MODULE, ${quote(`${ir.id}-spawn-${index + 1}`)}, [${position}], (spawn) => {`);
                writer.line(`    spawn.GameEvents.add(${idOf(ir.gameEvent, ctx)}, "SPAWNS"); // стоит в мире только во время события`);
                writer.line("});");
                return;
            }
            writer.line(`${variable}.Spawns.add(MODULE, ${quote(`${ir.id}-spawn-${index + 1}`)}, [${position}]);`);
        });
        if (hasId(ir.gameEvent) && patrol.length > 0) warnings.push(`«${locLabel(ir.name, ir.id)}»: точка с маршрутом патруля не привязана к событию (привязаны остальные).`);
        if (patrol.length > 0 && spawns.length > 1) {
            warnings.push(`«${locLabel(ir.name, ir.id)}»: маршрут патруля привязан только к первой точке появления.`);
        }
    }

    return { variable, code: writer.text(), imports: ["std"], crossImports: [...ctx.imports], extras };
}
