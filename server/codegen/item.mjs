// Печать кода предметов из промежуточного описания (IR).

import { constantName, quote } from "../../shared/model.mjs";
import { entryExpression, enumKey, idOf, modifyBanner, Writer } from "./emit.mjs";

const RANDOM_STAT_RU = { STRENGTH: "к силе", AGILITY: "к ловкости", STAMINA: "к выносливости", INTELLECT: "к интеллекту", SPIRIT: "к духу", HEALTH: "к здоровью", MANA: "к мане", MELEE_HIT: "к меткости", DODGE_RATING: "к уклонению", PARRY_RATING: "к парированию", DEFENSE_RATING: "к защите" };

export function emitItem(ir, catalog, _moduleName, warnings = []) {
    const writer = new Writer();
    const ctx = { imports: new Set() };
    const variable = constantName("ITEM", ir.id);
    const imports = new Set(["std"]);

    writer.banner(ir.name?.ru || ir.id, ir.comment);
    const createArgs = ["MODULE", quote(ir.id)];
    if (Number(ir.parent) > 0) createArgs.push(String(Number(ir.parent)));
    if (ir.key && ir.edit) {
        // Ключ — это пара новых записей, существующий предмет так не поправить.
        warnings.push(`«${ir.name?.ru || ir.id}»: ключ создаёт пару «предмет + заклинание», поэтому в режиме правки он пропущен — правятся только обычные поля.`);
    }
    if (ir.key && !ir.edit) {
        // Ключ — это пара «предмет + заклинание с эффектом OPEN_LOCK»: клиент сам применяет
        // ключ, когда игрок щёлкает по запертому объекту. std.Keys создаёт обе записи.
        const keyVar = `${variable}_KEY`;
        writer.line(`const ${keyVar} = std.Keys.create(MODULE, ${quote(ir.id)}, "GAMEOBJECT");`);
        writer.line(`export const ${variable} = ${keyVar}.AsItem.get();`);
        // Отрицательное число зарядов = предмет исчезает, когда заряды кончились (положительное — остаётся пустышкой)
        if (ir.key.charges > 0) writer.line(`${keyVar}.Charges.Raw.set(-${ir.key.charges});`);
    } else {
        modifyBanner(ir, writer);
        writer.line(`export const ${variable} = ${entryExpression(ir, "std.Items", createArgs)};`);
    }
    writer.blank();

    if (ir.name?.ru) writer.line(`${variable}.Name.ruRU.set(${quote(ir.name.ru)});`);
    if (ir.name?.en) writer.line(`${variable}.Name.enGB.set(${quote(ir.name.en)});`);
    if (ir.description?.ru) writer.line(`${variable}.Description.ruRU.set(${quote(ir.description.ru)});`);
    if (ir.description?.en) writer.line(`${variable}.Description.enGB.set(${quote(ir.description.en)});`);

    writer.blank();
    const knownClasses = catalog?.itemClasses ?? [];
    if (ir.itemClass && knownClasses.length > 0 && !knownClasses.includes(ir.itemClass)) {
        warnings.push(
            `«${ir.name?.ru || ir.id}»: класс предмета «${ir.itemClass}» не поддерживается tswow и пропущен — выберите другой.`,
        );
    } else if (ir.itemClass) {
        if (enumKey(ir.itemClass, warnings, "Класс предмета")) writer.line(`${variable}.Class.${ir.itemClass}.set();`);
    }
    if (enumKey(ir.inventoryType, warnings, "Куда надевается")) writer.line(`${variable}.InventoryType.${ir.inventoryType}.set();`);
    if (enumKey(ir.sheath, warnings, "Как носится")) writer.line(`${variable}.Sheath.${ir.sheath}.set();`);
    if (enumKey(ir.material, warnings, "Материал")) writer.line(`${variable}.Material.${ir.material}.set();`);
    if (enumKey(ir.quality, warnings, "Качество")) writer.line(`${variable}.Quality.${ir.quality}.set();`);
    if (ir.itemLevel !== undefined) writer.line(`${variable}.ItemLevel.set(${ir.itemLevel});`);
    if (ir.requiredLevel !== undefined) writer.line(`${variable}.RequiredLevel.set(${ir.requiredLevel});`);
    if (enumKey(ir.bonding, warnings, "Привязка")) writer.line(`${variable}.Bonding.${ir.bonding}.set();`);
    if (ir.maxStack) writer.line(`${variable}.MaxStack.set(${ir.maxStack});`);
    if (ir.maxCount) writer.line(`${variable}.MaxCount.set(${ir.maxCount});`);
    if (ir.durability) writer.line(`${variable}.Durability.set(${ir.durability});`);
    if (ir.armor) writer.line(`${variable}.Armor.set(${ir.armor});`);
    if (ir.block) writer.line(`${variable}.Block.set(${ir.block});`);
    if (ir.damage) {
        writer.line(`${variable}.Damage.addPhysical(${ir.damage.min}, ${ir.damage.max});`);
    }
    if (ir.delayMs) writer.line(`${variable}.Delay.setAsMilliseconds(${ir.delayMs});`);
    if (ir.startsQuest) writer.line(`${variable}.StartQuest.set(${ir.startsQuest});`);
    if (ir.durationSeconds) writer.line(`${variable}.Duration.set(${ir.durationSeconds});`);
    if (ir.price && (ir.price.sell || ir.price.buy)) {
        writer.line(`${variable}.Price.setAsCopper(${ir.price.sell ?? 0}, ${ir.price.buy ?? 0});`);
    }

    // Иконка: предмету создаётся собственная запись отображения. Так предмет
    // не зависит от чужих display-id и переносится вместе с модулем.
    const icon = ir.icon || ir.defaultIcon;
    if (icon) {
        writer.blank();
        writer.line("// Собственная запись отображения — только ради иконки.");
        writer.line(`${variable}.DisplayInfo.setSimpleIcon(MODULE, ${quote(`${ir.id}-display`)}, ${quote(icon)});`);
    }

    if (ir.stats?.length) {
        writer.blank();
        writer.line("// Характеристики предмета");
        for (const stat of ir.stats) writer.line(`${variable}.Stats.add(${quote(stat.stat)}, ${stat.value});`);
        if (ir.stats.length > 10) warnings.push("У предмета больше 10 характеристик — игра покажет только первые 10.");
    }

    if (ir.spells?.length) {
        writer.blank();
        writer.line("// Заклинания предмета");
        for (const spell of ir.spells) {
            writer.line(`${variable}.Spells.addMod((itemSpell) => {`);
            writer.line(`    itemSpell.Spell.set(${idOf(spell.spell, ctx)});`);
            writer.line(`    itemSpell.Trigger.${spell.trigger ?? "ON_EQUIP"}.set();`);
            if (spell.cooldownMs) writer.line(`    itemSpell.Cooldown.set(${spell.cooldownMs});`);
            if (spell.charges) writer.line(`    itemSpell.Charges.Raw.set(${spell.charges});`);
            writer.line("});");
        }
    }

    if (ir.sockets?.length) {
        writer.blank();
        writer.line("// Сокеты: у предмета ровно три ячейки, лишние остаются пустыми.");
        ir.sockets.slice(0, 3).forEach((color, index) => {
            writer.line(`${variable}.Socket.get(${index}).set(${quote(color)}, 0);`);
        });
    }

    if (ir.pages?.length) {
        writer.blank();
        writer.line("// Страницы текста: предмет открывается и читается. Флаг HAS_TEXT показывает подсказку «Прочитать».");
        writer.line(`${variable}.Flags.HAS_TEXT.set(true);`);
        writer.line(`${variable}.PageText.setSimpleLoc(MODULE, ${quote(`${ir.id}-page`)}, [`);
        for (const page of ir.pages) writer.line(`    { ruRU: ${quote(page.ru)}, enGB: ${quote(page.en || page.ru)} },`);
        writer.line("]);");
    }

    if (ir.flags?.length) {
        writer.blank();
        writer.line(`${variable}.Flags.set([${ir.flags.map((flag) => quote(flag)).join(", ")}]);`);
    }

    if (ir.randomProps?.length) {
        // Случайные свойства: каждый вариант — запись ItemRandomProperties (суффикс имени +
        // до трёх чар), варианты собраны в группу item_enchantment_template, на которую
        // ссылается предмет. Экземпляр предмета при создании получает один из вариантов.
        imports.add("DBC");
        imports.add("SQL");
        writer.blank();
        writer.line("// Случайные свойства предмета: «…Медведя», «…Орла» — один вариант на экземпляр");
        const groupVar = `${variable}_RANDOM_GROUP`;
        writer.line("// Номер группы вариантов (item_enchantment_template.entry): свой диапазон выше базовых 1–9000, чтобы не смешаться с группами TDB");
        writer.line(`const ${groupVar} = 100000 + std.IDs.ItemRandomProperties.id(MODULE, ${quote(`${ir.id}-random-group`)});`);
        for (const prop of ir.randomProps) {
            const propVar = `${variable}_RANDOM_${prop.index}`;
            const enchantVars = [];
            prop.stats.forEach((stat, statIndex) => {
                const enchantVar = `${propVar}_ENCH_${statIndex + 1}`;
                enchantVars.push(enchantVar);
                writer.line(`const ${enchantVar} = std.Enchantments.create(MODULE, ${quote(`${ir.id}-random-${prop.index}-${statIndex + 1}`)});`);
                writer.line(`${enchantVar}.Name.set({ ruRU: ${quote(`+${stat.value} ${RANDOM_STAT_RU[stat.stat] ?? stat.stat}`)}, enGB: ${quote(`+${stat.value} ${stat.stat}`)} });`);
                writer.line(`${enchantVar}.Effects.clearAll();`);
                writer.line(`${enchantVar}.Effects.addMod((effect) => { effect.Type.STAT.set().Stat.${stat.stat}.set().MinStat.set(${stat.value}).MaxStat.set(${stat.value}); });`);
            });
            writer.line(`const ${propVar} = std.IDs.ItemRandomProperties.id(MODULE, ${quote(`${ir.id}-random-${prop.index}`)});`);
            writer.line(`DBC.ItemRandomProperties.add(${propVar}, {`);
            writer.line(`    Name: ${quote(`${ir.id}-random-${prop.index}`)},`);
            writer.line(`    Name2: { ruRU: ${quote(prop.name)}, enGB: ${quote(prop.name)} },`);
            writer.line(`    Enchantment: [${[0, 1, 2].map((slot) => (enchantVars[slot] ? `${enchantVars[slot]}.ID` : "0")).join(", ")}, 0, 0],`);
            writer.line("});");
            writer.line(`SQL.item_enchantment_template.add(${groupVar}, ${propVar}, { chance: ${prop.chance} });`);
        }
        writer.line(`${variable}.RandomProperty.set(${groupVar});`);
    }

    return { variable, code: writer.text(), imports: [...imports], crossImports: [...ctx.imports] };
}
