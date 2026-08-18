// Печать кода раздела «Классы и снаряжение».

import { constantName, quote } from "../../shared/model.mjs";
import { hasId, idOf, Writer } from "./emit.mjs";
import { lootCall } from "./world.mjs";
import { talentProblems } from "../../shared/talents.mjs";
import { classTalentTabs } from "../talenttabs.mjs";

const loc = (value) => `{ ruRU: ${quote(value?.ru ?? "")}, enGB: ${quote(value?.en || value?.ru || "")} }`;

export function emitClasskit(ir, _catalog, _moduleName, warnings = []) {
    const writer = new Writer();
    const ctx = { imports: new Set() };
    const label = ir.name?.ru || ir.id;
    const imports = new Set(["std"]);
    const done = (variable) => ({ variable, code: writer.text(), imports: [...imports], crossImports: [...ctx.imports] });

    switch (ir.mode) {
        case "start-kit": {
            const variable = constantName("STARTKIT", ir.id);
            writer.banner(label, `${ir.comment}: ${ir.clsKey}`);
            const races = ir.races.length ? `[${ir.races.map((race) => quote(race)).join(", ")}]` : "";
            const raceIds = ir.races.map((race) => RACE_IDS[race]).filter(Boolean);
            writer.line(`export const ${variable} = std.Classes.load(${ir.cls});`);
            if (ir.items.length) {
                writer.line("// Предметы в сумке при создании персонажа");
                if (raceIds.length === 0) {
                    for (const entry of ir.items) writer.line(`${variable}.Inventory.add(${idOf(entry.item, ctx)}, ${entry.count});`);
                } else {
                    // Для конкретных рас — прямой SQL: playercreateinfo_item хранит НОМЕР расы, а не маску
                    imports.add("SQL");
                    for (const raceId of raceIds) for (const entry of ir.items) writer.line(`SQL.playercreateinfo_item.add(${raceId}, ${ir.cls}, ${idOf(entry.item, ctx)}).amount.set(${entry.count});`);
                }
            }
            if (ir.gear?.length) {
                writer.line("// Надетые вещи при создании (CharStartOutfit) — для пар «класс + раса», оба пола");
                const filter = raceIds.length ? `.filter((pair) => [${raceIds.join(", ")}].includes(pair.Race.get()))` : "";
                writer.line(`${variable}.Races${filter}.forEach((pair) => pair.Outfits.both((gear) => {`);
                for (const entry of ir.gear) writer.line(`    gear.Items.add(${idOf(entry.item, ctx)}${entry.slot ? `, 0, ${quote(entry.slot)}` : ""});`);
                writer.line("}));");
            }
            if (ir.spells.length) {
                writer.line("// Заклинания на первом уровне — через автоизучение самих заклинаний");
                for (const entry of ir.spells) writer.line(`std.Spells.load(${idOf(entry.spell, ctx)}).AutoLearn.add(1, [${quote(ir.clsKey)}]${races ? `, ${races}` : ""});`);
            }
            if (!ir.items.length && !ir.spells.length && !ir.gear?.length) warnings.push(`«${label}»: набор пуст — добавьте предметы или заклинания.`);
            return done(variable);
        }
        case "talent-tree": {
            const variable = constantName("TALENTS", ir.id);
            writer.banner(label, ir.comment);
            const placement = ir.placement ?? "extend";
            // Ветки класса из DBC датасета: нужны и чтобы сослаться на нужную,
            // и чтобы знать, какие клетки уже заняты штатными талантами.
            let classTabs = [];
            try {
                classTabs = classTalentTabs(ir.cls).tabs;
            } catch {
                // Датасета нет — обойдёмся без справки по веткам.
            }
            // Своих веток (их создаёт модуль) в справке быть не должно: берём штатные по порядку.
            const stockTab = classTabs.filter((tab) => tab.orderIndex === ir.tabIndex).sort((left, right) => left.id - right.id)[0];
            if (placement === "new") {
                // Своя вкладка: у класса их станет больше трёх — а в окне талантов
                // клиента ровно три кнопки, и лишняя вкладка ломает его lua-ошибкой.
                writer.line("// Новая вкладка талантов класса.");
                writer.line(`export const ${variable} = std.Classes.load(${ir.cls}).TalentTrees.addGet(MODULE, ${quote(ir.id)}, ${ir.tabIndex});`);
                warnings.push(
                    `«${label}»: выбрана новая ветка талантов. В окне талантов клиента ровно три кнопки вкладок: если у класса уже три ветки, четвёртая встретит игрока ошибкой «attempt to index local 'tab' (a nil value)» и окно не откроется. Либо выберите «добавить в существующую ветку», либо освободите место, удалив штатную.`,
                );
            } else {
                // Ветку берём по её номеру в DBC, а не поиском по OrderIndex: у класса
                // может оказаться две ветки с одинаковым порядком (например, если раньше
                // уже добавляли свою), и поиск взял бы не ту.
                writer.line("// Существующая ветка талантов класса: клиент показывает ровно три, новую добавлять нельзя.");
                if (stockTab) {
                    writer.line(`export const ${variable} = std.TalentTrees.load(${stockTab.id}); // ${stockTab.name || `ветка ${ir.tabIndex}`}`);
                } else {
                    writer.line(`export const ${variable} = std.Classes.load(${ir.cls}).TalentTrees.filter((tree) => tree.OrderIndex.get() === ${ir.tabIndex})[0];`);
                }
            }
            if (placement === "replace") {
                writer.line("// Ветка занимается целиком: штатные таланты убираем, дальше ставим свои");
                writer.line(`${variable}.Talents.forEach((talent) => talent.delete());`);
            }
            if (placement !== "extend" && ir.name?.ru) writer.line(`${variable}.Name.ruRU.set(${quote(ir.name.ru)});`);
            if (placement !== "extend" && ir.name?.en) writer.line(`${variable}.Name.enGB.set(${quote(ir.name.en)});`);
            if (placement !== "extend" && ir.icon) writer.line(`${variable}.Icon.setPath(${quote(ir.icon)});`);
            if (ir.talents.length === 0) warnings.push(`«${label}»: в дереве нет талантов.`);
            // Клиент не проверяет раскладку: неверная связь, занятая клетка или
            // ряд вне сетки оборачиваются потоком lua-ошибок при открытии вкладки.
            // Штатные таланты ветки — такие же занятые клетки, поэтому берём их из DBC.
            const stock = placement === "extend" ? stockTab?.talents ?? [] : [];
            for (const problem of talentProblems(ir.talents, stock)) warnings.push(`«${label}»: ${problem}`);
            if (placement !== "new" && classTabs.length > 3) {
                warnings.push(
                    `«${label}»: у класса уже ${classTabs.length} ветки талантов (${classTabs.map((tab) => tab.name || tab.id).join(", ")}), а клиент показывает три. Лишнюю ветку нужно убрать из модуля, который её создал, и пересобрать данные — иначе окно талантов останется сломанным.`,
                );
            }
            for (const talent of ir.talents) {
                writer.blank();
                writer.line(`// Талант: ряд ${talent.row + 1}, колонка ${talent.column + 1}, рангов ${talent.ranks}`);
                writer.line(`${variable}.Talents.addMod(MODULE, ${quote(talent.id)}, (talent) => {`);
                writer.line(`    talent.Position.set(${talent.row}, ${talent.column});`);
                writer.line("    // Ранг 1 — выбранное заклинание; остальные ранги — его копии (усильте их отдельно в разделе заклинаний, если нужно)");
                writer.line(`    talent.Spells.add([${Array.from({ length: talent.ranks }, () => idOf(talent.spell, ctx)).join(", ")}]);`);
                if (talent.requiresRow >= 0 && talent.requiresColumn >= 0) {
                    writer.line(`    talent.Requirements.addPos(${talent.requiresRow}, ${talent.requiresColumn}, ${talent.requiresRank});`);
                }
                writer.line("});");
            }
            return done(variable);
        }
        case "gathering-node": {
            const variable = constantName("NODE", ir.id);
            writer.banner(label, ir.comment);
            writer.line(`export const ${variable} = std.Professions.load(${idOf(ir.profession, ctx)}).GatheringNodes.addGet(MODULE, ${quote(ir.id)}, ${ir.lockType}, ${ir.level});`);
            if (ir.name?.ru) writer.line(`${variable}.Name.ruRU.set(${quote(ir.name.ru)});`);
            if (ir.name?.en) writer.line(`${variable}.Name.enGB.set(${quote(ir.name.en)});`);
            if (ir.display > 0) writer.line(`${variable}.Display.set(${ir.display});`);
            else warnings.push(`«${label}»: не выбран внешний вид — узел будет невидим.`);
            if (ir.loot.length) {
                writer.line(`${variable}.Loot.modRefCopy((loot) => {`);
                for (const row of ir.loot) writer.line(`    loot.${lootCall(row, ctx)};`);
                writer.line("});");
            } else warnings.push(`«${label}»: не задано, что добывается.`);
            ir.spawns.forEach((spawn, index) => {
                writer.line(`${variable}.Spawns.add(MODULE, ${quote(`${ir.id}-spawn-${index + 1}`)}, [{ map: ${spawn.map}, x: ${spawn.x}, y: ${spawn.y}, z: ${spawn.z}, o: ${spawn.o} }]);`);
            });
            return done(variable);
        }
        case "gem": {
            const variable = constantName("GEM", ir.id);
            writer.banner(label, `${ir.comment}: ${ir.color}, +${ir.amount} ${ir.stat}`);
            writer.line(`export const ${variable} = std.Gems.create(MODULE, ${quote(ir.id)}, ${quote(ir.color)});`);
            if (ir.name?.ru) writer.line(`${variable}.Name.ruRU.set(${quote(ir.name.ru)});`);
            if (ir.name?.en) writer.line(`${variable}.Name.enGB.set(${quote(ir.name.en)});`);
            if (ir.description?.ru) writer.line(`${variable}.Description.ruRU.set(${quote(ir.description.ru)});`);
            if (ir.icon) writer.line(`${variable}.DisplayInfo.setSimpleIcon(MODULE, ${quote(`${ir.id}-display`)}, ${quote(ir.icon)});`);
            writer.line("// Эффект чар камня: прибавка к характеристике");
            writer.line(`${variable}.Effects.clearAll();`);
            writer.line(`${variable}.Effects.addMod((effect) => {`);
            writer.line(`    effect.Type.STAT.set().Stat.${ir.stat}.set().MinStat.set(${ir.amount}).MaxStat.set(${ir.amount});`);
            writer.line("});");
            writer.line(`${variable}.EffectDescription.ruRU.set(${quote(`+${ir.amount} ${STAT_RU[ir.stat] ?? ir.stat}`)});`);
            return done(variable);
        }
        case "enchant": {
            const variable = constantName("ENCHANT", ir.id);
            writer.banner(label, ir.comment);
            writer.line(`export const ${variable} = std.Enchantments.create(MODULE, ${quote(ir.id)});`);
            if (ir.name?.ru) writer.line(`${variable}.Name.ruRU.set(${quote(ir.name.ru)});`);
            if (ir.name?.en) writer.line(`${variable}.Name.enGB.set(${quote(ir.name.en)});`);
            writer.line(`${variable}.Effects.clearAll();`);
            if (hasId(ir.spell)) {
                writer.line("// Пока предмет надет, действует заклинание");
                writer.line(`${variable}.Effects.addMod((effect) => { effect.Type.BUFF_EQUIPPED.set(); (effect as any).Arg.set(${idOf(ir.spell, ctx)}); });`);
            } else {
                writer.line(`${variable}.Effects.addMod((effect) => {`);
                writer.line(`    effect.Type.STAT.set().Stat.${ir.stat}.set().MinStat.set(${ir.amount}).MaxStat.set(${ir.amount});`);
                writer.line("});");
            }
            writer.line("// Чтобы наложить чары в игре, создайте заклинание с эффектом «Наложить чары (постоянно)» и укажите номер этих чар (Enchant).");
            return done(variable);
        }
        case "glyph": {
            const variable = constantName("GLYPH", ir.id);
            writer.banner(label, ir.comment);
            writer.line(`export const ${variable} = std.Glyphs.create(MODULE, ${quote(ir.id)});`);
            writer.line(`${variable}.Spell.set(${idOf(ir.spell, ctx)});`);
            if (ir.icon) writer.line(`${variable}.Icon.setPath(${quote(ir.icon)});`);
            writer.line(`${variable}.Flags.set([${ir.major ? "" : quote("MINOR")}]);`);
            writer.line("// Предмет-символ, который изучает игрок (в сумке, класс — по маске)");
            writer.line(`${variable}.Items.addMod(MODULE, ${quote(`${ir.id}-item`)}, (item) => {`);
            if (ir.name?.ru) writer.line(`    item.Name.set(${loc(ir.name)});`);
            writer.line(`    item.GetItem().ClassMask.set([${quote(ir.clsKey)}]);`);
            writer.line("});");
            return done(variable);
        }
        case "mount": {
            const variable = constantName("MOUNT", ir.id);
            writer.banner(label, ir.comment);
            writer.line(`export const ${variable} = std.Mounts.create(MODULE, ${quote(ir.id)}, ${ir.speed}, ${ir.flightSpeed}, ${ir.item ? "true" : "false"}, false);`);
            if (ir.name?.ru || ir.name?.en) writer.line(`${variable}.Name.set(${loc(ir.name)});`);
            if (hasId(ir.creature)) writer.line(`${variable}.CreatureTemplate.set(${idOf(ir.creature, ctx)});`);
            else warnings.push(`«${label}»: не выбрано существо-модель для транспорта.`);
            if (ir.icon) writer.line(`${variable}.Icon.setCopy(MODULE, ${quote(`${ir.id}-icon`)}, ${quote(ir.icon)});`);
            return done(variable);
        }
        default:
            throw new Error(`Неизвестный рецепт раздела классов: ${ir.mode}`);
    }
}

/** Номера рас (RaceIDs tswow) по именам маски RaceMask. */
const RACE_IDS = { HUMAN: 1, ORC: 2, DWARF: 3, NIGHTELF: 4, UNDEAD: 5, TAUREN: 6, GNOME: 7, TROLL: 8, BLOODELF: 10, DRAENEI: 11 };

const STAT_RU = {
    STRENGTH: "к силе", AGILITY: "к ловкости", STAMINA: "к выносливости", INTELLECT: "к интеллекту", SPIRIT: "к духу",
    HEALTH: "к здоровью", MANA: "к мане", MELEE_HIT: "к меткости", SPELL_HIT: "к меткости заклинаний",
    DODGE_RATING: "к уклонению", PARRY_RATING: "к парированию", DEFENSE_RATING: "к защите",
};
