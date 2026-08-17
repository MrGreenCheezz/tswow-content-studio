// Печать кода игровых объектов.

import { constantName, quote } from "../../shared/model.mjs";
import { hasId, idOf, Writer } from "./emit.mjs";
import { lootCall } from "./world.mjs";

export function emitGameObject(ir, _catalog, _moduleName, warnings = []) {
    const writer = new Writer();
    const ctx = { imports: new Set() };
    const variable = constantName("GO", ir.id);
    const registry = ir.registry ?? "Generic";

    writer.banner(ir.name?.ru || ir.id, ir.comment);
    const createArgs = ["MODULE", quote(ir.id)];
    if (Number(ir.parent) > 0) createArgs.push(String(Number(ir.parent)));
    writer.line(`export const ${variable} = std.GameObjectTemplates.${registry}.create(${createArgs.join(", ")});`);
    writer.blank();

    if (ir.name?.ru) writer.line(`${variable}.Name.ruRU.set(${quote(ir.name.ru)});`);
    if (ir.name?.en) writer.line(`${variable}.Name.enGB.set(${quote(ir.name.en)});`);
    if (ir.castBarCaption) writer.line(`${variable}.CastBarCaption.set(${quote(ir.castBarCaption)});`);

    writer.blank();
    if (ir.display > 0) {
        writer.line("// Модель объекта берётся у существующего объекта игры.");
        writer.line(`${variable}.Display.set(${ir.display});`);
    } else if (!ir.parent) {
        warnings.push(`«${ir.name?.ru || ir.id}»: не выбран внешний вид — объект будет невидим в мире.`);
    }
    if (ir.size && ir.size !== 1) writer.line(`${variable}.Size.set(${ir.size});`);

    if (ir.chest) {
        writer.blank();
        writer.line("// Настройки сундука");
        if (ir.chest.level) writer.line(`${variable}.Level.set(${ir.chest.level});`);
        if (ir.chest.restockSeconds) writer.line(`${variable}.RestockTime.set(${ir.chest.restockSeconds});`);
        writer.line(`${variable}.IsConsumable.set(${ir.chest.consumable ? 1 : 0});`);
    }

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
            else warnings.push(`«${ir.name?.ru || ir.id}»: у замка с ключом не выбран предмет-ключ.`);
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
