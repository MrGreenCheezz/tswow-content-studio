// Печать кода игровых объектов.

import { constantName, quote } from "../../shared/model.mjs";
import { entryExpression, hasId, idOf, locAssign, locLabel, modifyBanner, Writer } from "./emit.mjs";
import { lootCall, lootWarnings } from "./world.mjs";

export function emitGameObject(ir, _catalog, _moduleName, warnings = []) {
    const writer = new Writer();
    const ctx = { imports: new Set() };
    const variable = constantName("GO", ir.id);
    const registry = ir.registry ?? "Generic";

    writer.banner(locLabel(ir.name, ir.id), ir.comment);
    const createArgs = ["MODULE", quote(ir.id)];
    if (Number(ir.parent) > 0) createArgs.push(String(Number(ir.parent)));
    modifyBanner(ir, writer);
    writer.line(`export const ${variable} = ${entryExpression(ir, `std.GameObjectTemplates.${registry}`, createArgs)};`);
    writer.blank();

    locAssign(writer, `${variable}.Name`, ir.name);
    if (ir.castBarCaption) writer.line(`${variable}.CastBarCaption.set(${quote(ir.castBarCaption)});`);

    writer.blank();
    if (ir.display > 0) {
        writer.line("// Модель объекта берётся у существующего объекта игры.");
        writer.line(`${variable}.Display.set(${ir.display});`);
    } else if (!ir.parent) {
        if (!ir.edit) warnings.push(`«${locLabel(ir.name, ir.id)}»: не выбран внешний вид — объект будет невидим в мире.`);
    }
    if (ir.size && ir.size !== 1) writer.line(`${variable}.Size.set(${ir.size});`);

    if (ir.chest) {
        writer.blank();
        writer.line("// Настройки сундука");
        if (ir.chest.level) writer.line(`${variable}.Level.set(${ir.chest.level});`);
        if (ir.chest.restockSeconds) writer.line(`${variable}.RestockTime.set(${ir.chest.restockSeconds});`);
        writer.line(`${variable}.IsConsumable.set(${ir.chest.consumable ? 1 : 0});`);
    }

    lootWarnings(ir.loot, locLabel(ir.name, ir.id), warnings);
    if (ir.loot?.length) {
        writer.blank();
        writer.line("// Содержимое: собственная таблица добычи этого объекта.");
        writer.line(`${variable}.Loot.modRefCopy((loot) => {`);
        for (const entry of ir.loot) writer.line(`    loot.${lootCall(entry, ctx)};`);
        if (ir.loot.some((entry) => entry.group > 0)) writer.line("// Строки с одинаковой группой (>0): выпадает только одна из них.");
        writer.line("});");
    }

    if (ir.lock) {
        writer.blank();
        const lockVar = `${variable}_LOCK`;
        writer.line("// Замок: требования проверяются как альтернативы (любое подходит)");
        writer.line(`const ${lockVar} = std.Locks.create(MODULE, ${quote(`${ir.id}-lock`)});`);
        if (ir.lock.mode === "key" || ir.lock.mode === "keyOrLockpick") {
            if (hasId(ir.lock.key)) writer.line(`${lockVar}.Requirements.addItem(${idOf(ir.lock.key, ctx)}); // нужен предмет-ключ в сумке`);
            else warnings.push(`«${locLabel(ir.name, ir.id)}»: у замка с ключом не выбран предмет-ключ.`);
        }
        if (ir.lock.lockType) {
            const names = { 1: "взлом замка", 2: "травничество", 3: "горное дело" };
            writer.line(`${lockVar}.Requirements.addLockType(${ir.lock.lockType}, ${ir.lock.level}, 1); // ${names[ir.lock.lockType]} ${ir.lock.level}`);
        }
        writer.line(`${variable}.Lock.set(${lockVar}.ID);`);
    }

    if (ir.goober) {
        writer.blank();
        writer.line("// Что происходит при использовании");
        // Заклинания печатаются раньше объектов, поэтому ссылка на своё заклинание здесь работает
        if (hasId(ir.goober.spell)) writer.line(`${variable}.Spell.set(${idOf(ir.goober.spell, ctx)});`);
        if (ir.goober.cooldownSeconds) writer.line(`${variable}.Cooldown.set(${ir.goober.cooldownSeconds});`);
        // Ноль в этих полях = объект остаётся кликабельным без замка и без расхода.
        writer.line(`${variable}.Consumable.set(0);`);
    }

    if (ir.door) {
        writer.blank();
        writer.line(`${variable}.StartOpen.set(${ir.door.startOpen ? 1 : 0});`);
        if (ir.door.autoCloseSeconds) writer.line(`${variable}.AutoClose.set(${ir.door.autoCloseSeconds * 1000});`);
    }

    if (ir.trap) {
        writer.blank();
        writer.line("// Ловушка: срабатывает сама, когда игрок оказывается рядом");
        if (hasId(ir.trap.spell)) writer.line(`${variable}.Spell.set(${idOf(ir.trap.spell, ctx)});`);
        else warnings.push(`«${locLabel(ir.name, ir.id)}»: у ловушки не выбрано заклинание — она ничего не сделает.`);
        writer.line(`${variable}.Diameter.set(${ir.trap.diameter});`);
        if (ir.trap.cooldownSeconds) writer.line(`${variable}.Cooldown.set(${ir.trap.cooldownSeconds});`);
        if (ir.trap.startDelaySeconds) writer.line(`${variable}.StartDelay.set(${ir.trap.startDelaySeconds});`);
        if (ir.trap.level) writer.line(`${variable}.Level.set(${ir.trap.level});`);
        if (ir.trap.stealthed) writer.line(`${variable}.Stealthed.set(1);`);
    }

    if (ir.chair) {
        writer.blank();
        writer.line("// Стул: сколько мест и на какой высоте сидит персонаж");
        writer.line(`${variable}.Slots.set(${ir.chair.slots});`);
        writer.line(`${variable}.Height.set(${ir.chair.height});`);
        if (ir.chair.onlyCreatorUse) writer.line(`${variable}.OnlyCreatorUse.set(1);`);
    }

    if (ir.spellFocus) {
        writer.blank();
        writer.line("// Станок для рецептов: рядом с ним профессия видит свои рецепты");
        writer.line(`${variable}.Focus.set(${ir.spellFocus.focus});`);
        writer.line(`${variable}.Distance.set(${ir.spellFocus.distance});`);
        if (ir.spellFocus.large) writer.line(`${variable}.Large.set(1);`);
        if (!ir.spellFocus.focus) warnings.push(`«${locLabel(ir.name, ir.id)}»: не задан номер фокуса — рецепты профессии его не увидят.`);
    }

    if (ir.text) {
        writer.blank();
        writer.line("// Табличка: страница текста из page_text");
        writer.line(`${variable}.Page.set(${ir.text.page});`);
        if (ir.text.allowMounted) writer.line(`${variable}.AllowMounted.set(1);`);
        if (!ir.text.page) warnings.push(`«${locLabel(ir.name, ir.id)}»: не задана страница текста — по щелчку ничего не откроется.`);
    }

    if (ir.fishingHole) {
        writer.blank();
        writer.line("// Рыбное место: радиус заброса и сколько раз с него можно поймать");
        writer.line(`${variable}.Radius.set(${ir.fishingHole.radius});`);
        writer.line(`${variable}.MinSuccessOpens.set(${ir.fishingHole.minSuccess});`);
        writer.line(`${variable}.MaxSuccessOpens.set(${ir.fishingHole.maxSuccess});`);
    }

    if (ir.meetingStone) {
        writer.blank();
        writer.line("// Камень встреч: для каких уровней работает");
        writer.line(`${variable}.MinLevel.set(${ir.meetingStone.minLevel});`);
        writer.line(`${variable}.MaxLevel.set(${ir.meetingStone.maxLevel});`);
        if (ir.meetingStone.area) writer.line(`${variable}.Area.set(${ir.meetingStone.area});`);
    }

    if (ir.ritual) {
        writer.blank();
        writer.line("// Ритуал: сколько игроков должно щёлкнуть и что сработает");
        if (hasId(ir.ritual.spell)) writer.line(`${variable}.Spell.set(${idOf(ir.ritual.spell, ctx)});`);
        else warnings.push(`«${locLabel(ir.name, ir.id)}»: у ритуала не выбрано заклинание.`);
        writer.line(`${variable}.RequiredParticipants.set(${ir.ritual.participants});`);
        if (ir.ritual.persistent) writer.line(`${variable}.RitualPersistent.set(1);`);
    }

    if (ir.custom) {
        writer.blank();
        writer.line("// Экспертный режим: тип объекта и служебные поля как в gameobject_template");
        writer.line(`${variable}.Type.set(${ir.custom.goType});`);
        if (ir.custom.faction) writer.line(`${variable}.Faction.set(${ir.custom.faction});`);
        if (ir.custom.icon) writer.line(`${variable}.Icon.set(${quote(ir.custom.icon)});`);
        for (const entry of ir.custom.data) writer.line(`${variable}.Data${entry.index}.set(${entry.value});`);
        if (ir.custom.data.length === 0) warnings.push(`«${locLabel(ir.name, ir.id)}»: в экспертном режиме не заполнено ни одного поля data — объект будет пустой заготовкой выбранного типа.`);
    }

    if (ir.spawns?.length) {
        writer.blank();
        writer.line("// Точки появления в мире");
        ir.spawns.forEach((spawn, index) => {
            const position = `[{ map: ${spawn.map}, x: ${spawn.x}, y: ${spawn.y}, z: ${spawn.z}, o: ${spawn.o} }]`;
            if (hasId(ir.gameEvent)) {
                writer.line(`${variable}.Spawns.addMod(MODULE, ${quote(`${ir.id}-spawn-${index + 1}`)}, ${position}, (spawn) => {`);
                writer.line(`    spawn.GameEvents.add(${idOf(ir.gameEvent, ctx)}); // стоит в мире только во время события`);
                writer.line("});");
                return;
            }
            writer.line(`${variable}.Spawns.add(MODULE, ${quote(`${ir.id}-spawn-${index + 1}`)}, ${position});`);
        });
    }

    return { variable, code: writer.text(), imports: ["std"], crossImports: [...ctx.imports] };
}
