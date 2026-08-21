// Компиляционный гейт: сгенерированный код действительно собирается в tswow.
//
// Снимки доказывают, что генератор печатает то, что задумано. Они НЕ доказывают,
// что напечатанное вообще существует в API tswow: «SPELL.Visual.set(67)» может
// быть выдумкой, и снимок этого не заметит. Проверяет только компилятор — тот
// самый tsc из инсталяции, которым потом соберётся модуль.
//
// Тест создаёт временный модуль в настоящей инсталяции, компилирует его и
// удаляет за собой. Компиляция одного файла занимает около полутора секунд, так
// что гейт работает всегда: проверка, которую надо не забыть включить, рано или
// поздно оказывается выключенной.
//
// Если папка с таким именем уже есть — тест не трогает её и пропускается: чужой
// модуль стереть нельзя даже ради проверки.

import { strict as assert } from "node:assert";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { installPaths } from "../server/config.mjs";
import { buildCatalog } from "../server/catalog/index.mjs";
import { generateModule } from "../server/codegen/index.mjs";
import { createModule, listAllEntities, modulePath, saveEntity, writeGenerated } from "../server/project.mjs";
import { typecheckModule } from "../server/validate.mjs";

/** Имя нарочно длинное и приметное: если тест упадёт и не уберёт за собой, будет видно. */
const MODULE = "studio-typecheck-probe";

const installed = existsSync(join(installPaths().root ?? "", "modules"));
const occupied = installed && existsSync(join(installPaths().modules, MODULE));
const reason = !installed ? "нет установки tswow" : occupied ? `папка модуля «${MODULE}» занята — не трогаем` : false;

describe("компиляция сгенерированного кода", { skip: reason }, () => {
    after(() => {
        // Убираем за собой в любом случае: временный модуль в чужой инсталяции
        // жить не должен, даже если проверка провалилась.
        try {
            const path = modulePath(MODULE);
            if (existsSync(path)) rmSync(path, { recursive: true, force: true });
        } catch {
            /* уже нет — и хорошо */
        }
    });

    it("заклинание с внешним видом и звуками собирается компилятором tswow", async () => {
        createModule(MODULE, { description: "временный модуль проверки компиляции" });

        saveEntity(MODULE, {
            kind: "spell",
            recipe: "damage",
            id: "probe-spell",
            name: { ru: "Пробное заклинание", en: "Probe spell" },
            description: { ru: "", en: "" },
            icon: "",
            parent: 133,
            // Ради этого поля тест и написан: Spell.Visual — единственное место,
            // где студия обращается к API tswow, найденному разведкой, а не по образцу.
            visual: 67,
            // Звуки печатаются цепочкой modRefCopy — той самой, что разведка
            // подтвердила компилятором. Гейт держит именно её.
            sounds: { cast: 1484, impact: 1507, missile: 3011 },
            params: {},
            enabled: true,
        });

        const { outputs, warnings } = generateModule(MODULE, listAllEntities(MODULE), buildCatalog());
        writeGenerated(MODULE, outputs);

        const spells = outputs.find((output) => output.file === "spells");
        assert.ok(spells, "файл заклинаний должен быть создан");
        assert.match(spells.code, /\.Visual\.set\(67\)/, "внешний вид должен быть напечатан");
        assert.match(spells.code, /CastKit\.modRefCopy\(\(kit\) => kit\.Sound\.set\(1484\)\)/, "звук произнесения");
        assert.match(spells.code, /ImpactKit\.modRefCopy\(\(kit\) => kit\.Sound\.set\(1507\)\)/, "звук попадания");
        assert.match(spells.code, /Missile\.mod\(\(missile\) => missile\.Sound\.set\(3011\)\)/, "звук снаряда");
        // Порядок принципиален: modRefCopy копирует то, на что ссылка смотрит сейчас,
        // поэтому Visual.set обязан стоять раньше звуковых строк — иначе звук
        // достанется копии визуала родителя, которую следующая строка и выбросит.
        assert.ok(
            spells.code.indexOf(".Visual.set(67)") < spells.code.indexOf("CastKit.modRefCopy"),
            "Visual.set должен печататься раньше звуков",
        );
        // modRef без Copy правил бы общую строку Blizzard — звук произнесения
        // сменился бы у всех огненных заклинаний игры разом.
        assert.ok(!/\.modRef\(/.test(spells.code), "правка общих записей игры недопустима: только modRefCopy");
        assert.deepEqual(warnings ?? [], [], `генератор не должен ругаться: ${(warnings ?? []).join(" | ")}`);

        const result = await typecheckModule(MODULE);
        // Пропуск — не успех: если компилятора нет, тест обязан сказать об этом,
        // а не сделать вид, что проверка прошла.
        assert.equal(result.skipped ?? false, false, `проверка не состоялась: ${result.summary ?? ""}`);
        assert.equal(
            result.ok,
            true,
            `компилятор tswow не принял код:\n${(result.errors ?? []).map((error) => `${error.file}:${error.line} ${error.message}`).join("\n")}`,
        );
    });
});
