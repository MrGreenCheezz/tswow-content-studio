// Сборка tswow-аддона из экранов дизайнера интерфейса.
//
// Экраны (kind "addon") живут в content/addon/*.json и собираются в
// modules/<mod>/addon/generated/ui/<Имя>.ts. Точка входа addon/addon.ts
// подключает generated/ui/all-screens; файл логики addon/<id>.logic.ts
// создаётся один раз и дальше принадлежит человеку. Проверка — tsc из
// инсталяции tswow по addon/tsconfig.json (тот же конфиг, что пишет tswow
// при `build addon`).

import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { emitAddonScreen, emitBlizzardTweaks, emitLogicStub, variableName } from "./codegen/addon.mjs";
import { localizeCode } from "./codegen/emit.mjs";
import { BLIZZARD_FRAMES } from "../shared/ui-model.mjs";
import { installPaths } from "./config.mjs";
import { listEntities, modulePath } from "./project.mjs";
import { defaultScreen, pascalCase } from "../shared/ui-model.mjs";

/**
 * Сводный файл экранов. Имя не index.ts намеренно: при регистрации модуля tswow
 * отбрасывает «.index» (addons/RequirePreload.ts), а путь в require оставляет как
 * есть — require к index-файлу в игре не находится никогда.
 */
const SCREENS_MODULE = "all-screens";
const SCREENS_FILE = `${SCREENS_MODULE}.ts`;
/** Как точка входа подключает экраны: импорт с присвоением плюс использование. */
const screensImport = () => [
    localizeCode("// Экраны из дизайнера интерфейса студии."),
    `import { screens } from "./generated/ui/${SCREENS_MODULE}";`,
    localizeCode("// Ссылка обязательна: неиспользуемый импорт tstl просто выбросит."),
    "export const uiScreens = screens;",
];

/** IR экрана из сохранённой записи. */
export function buildAddonIR(entity) {
    const params = entity.params ?? {};
    if (params.mode === "blizzard") {
        // Правки штатного интерфейса: список фреймов с флагами
        // Окно правки бывает и не из зашитого списка: человек мог добавить любое окно
        // клиента, и тогда подпись, полосы и аддон-владелец лежат в params.frames.
        const added = Array.isArray(params.frames) ? params.frames : [];
        const tweaks = (Array.isArray(params.tweaks) ? params.tweaks : []).map((tweak) => {
            const known = BLIZZARD_FRAMES.find((frame) => frame.name === tweak.name) ?? added.find((frame) => frame.name === tweak.name);
            return {
                ...tweak,
                label: known?.label ?? tweak.label ?? tweak.name,
                bars: known?.bars ?? tweak.bars ?? [],
                // Аддон-владелец: окна подгружаемых аддонов существуют не с самого входа
                // в мир, и правки для них приходится применять по их загрузке.
                addon: known?.addon ?? tweak.addon ?? "",
            };
        });
        return { kind: "addon", mode: "blizzard", id: entity.id, name: entity.name ?? {}, tweaks };
    }
    const screen = params.screen && params.screen.type ? params.screen : defaultScreen(entity.id);
    if (!screen.name) screen.name = pascalCase(entity.id);
    return {
        kind: "addon",
        id: entity.id,
        name: entity.name ?? {},
        screen,
        slash: params.slash ?? "",
        packets: params.packets ?? { enabled: false, opcodeIn: 0, opcodeOut: 0 },
    };
}

/** Код одного экрана (для предпросмотра). */
export function previewAddon(entity, moduleName) {
    const warnings = [];
    const ir = buildAddonIR(entity);
    if (ir.mode === "blizzard") {
        const result = emitBlizzardTweaks(ir, moduleName, warnings);
        return { code: result.code, logic: "", warnings, screenName: result.screenName };
    }
    const result = emitAddonScreen(ir, moduleName, warnings);
    return { code: result.code, logic: emitLogicStub(ir, result.screenName, result.handlers, moduleName, result.widgets), warnings, screenName: result.screenName };
}

function addonDir(moduleName) {
    return join(modulePath(moduleName), "addon");
}

/**
 * Экран удалили: его файл логики импортирует несуществующий экран и ломает сборку
 * всего аддона. Удалять чужой код нельзя, поэтому просто убираем расширение .ts —
 * файл остаётся рядом, но в сборку не попадает.
 * @returns {string} новое имя файла, если он был
 */
export function archiveAddonLogic(moduleName, id) {
    if (!id) return "";
    const from = join(addonDir(moduleName), `${id}.logic.ts`);
    if (!existsSync(from)) return "";
    for (let counter = 0; counter < 100; counter++) {
        const to = `${from}.off${counter ? counter + 1 : ""}`;
        if (existsSync(to)) continue;
        try {
            renameSync(from, to);
            return to;
        } catch {
            return "";
        }
    }
    return "";
}

/**
 * Готовит запись экрана к переезду под новым идентификатором.
 *
 * Имя окна (`params.screen.name`) — это имя генерируемого файла, функции `create<Имя>`
 * и глобального фрейма в игре, а идентификатор записи — имя файла логики. Пока имя
 * окна никто не задавал руками, оно идёт за идентификатором: иначе после переименования
 * запись зовётся по-новому, а окно в игре — по-старому, и вернуть его нечем (поля имени
 * в дизайнере нет). Если же имя задано своё, переименование записи его не трогает.
 *
 * @param {object} entity запись как её прислала форма (с previousId)
 * @param {object} [stored] та же запись, как она лежит на диске сейчас
 * @returns {{entity: object, oldName: string, newName: string}} запись для сохранения и
 *          старое/новое имя экрана — по ним перенацеливается файл логики
 */
export function prepareAddonRename(entity, stored = null) {
    const previousId = entity?.previousId || entity?.id || "";
    const same = { entity, oldName: "", newName: "" };
    if (!entity || entity.params?.mode === "blizzard") return same;

    // Как экран называется сейчас: имя из записи на диске, а до первой сборки —
    // выведенное из идентификатора.
    const oldName = pascalCase(stored?.params?.screen?.name || previousId);
    const screen = entity.params?.screen;
    if (screen?.name) {
        // Имя задано в форме — оно и есть новое, менять запись не нужно.
        const newName = pascalCase(screen.name);
        return newName === oldName ? same : { entity, oldName, newName };
    }

    // Имени нет: оно идёт за идентификатором, иначе после переименования запись
    // зовётся по-новому, а окно в игре — по-старому.
    const newName = pascalCase(entity.id);
    if (newName === oldName) return same;
    return {
        entity: { ...entity, params: { ...entity.params, screen: { ...(screen ?? {}), name: newName } } },
        oldName,
        newName,
    };
}

/**
 * Перенацеливает файл логики на новое имя экрана.
 * Отдельно от работы с диском, потому что вся суть здесь — две замены в тексте,
 * и проверять их удобнее без модуля на диске.
 */
export function retargetLogicSource(text, oldName, newName) {
    if (!oldName || !newName || oldName === newName) return text;
    return text.replaceAll(`/generated/ui/${oldName}`, `/generated/ui/${newName}`).replaceAll(`create${oldName}`, `create${newName}`);
}

/**
 * Переименование экрана: файл логики принадлежит человеку и привязан к id записи —
 * без переезда он остался бы сиротой (и предупреждал бы о пропавшем экране), а рядом
 * появилась бы пустая заготовка с новым именем.
 *
 * Внутри файла правим ровно столько, сколько нужно: импорт и вызов `create<Имя>` живут
 * не под идентификатором записи, а под именем окна. Раньше здесь стоял pascalCase(id) —
 * у записи с заданным именем окна это меняло верный импорт на несуществующий, и весь
 * аддон переставал собираться.
 * @returns {string} новое имя файла, если переезд состоялся
 */
export function renameAddonLogic(moduleName, oldId, newId, oldName = "", newName = "") {
    if (!oldId || !newId) return "";
    const root = addonDir(moduleName);
    const from = join(root, `${oldId}.logic.ts`);
    const to = join(root, `${newId}.logic.ts`);
    if (!existsSync(from)) return "";
    if (from !== to && existsSync(to)) return "";
    try {
        const before = readFileSync(from, "utf8");
        const after = retargetLogicSource(before, oldName, newName);
        // Идентификатор мог остаться прежним: тогда переезда нет, но имя окна сменилось,
        // и файл логики всё равно смотрит на исчезнувший generated/ui.
        if (from === to) {
            if (after === before) return "";
            writeFileSync(from, after, "utf8");
            return `${newId}.logic.ts`;
        }
        writeFileSync(to, after, "utf8");
        rmSync(from);
        return `${newId}.logic.ts`;
    } catch {
        return "";
    }
}

/** tsconfig как у tswow (Addon.js defaultTsConfig) — чтобы проверка совпадала со сборкой. */
function defaultTsConfig() {
    return {
        compilerOptions: {
            target: "esnext",
            lib: ["esnext", "dom"],
            moduleResolution: "node",
            rootDir: "../",
            outDir: "./build",
            typeRoots: ["node_modules/@wartoshika/wow-declarations", "node_modules/lua-types/5.1", "node_modules/@types"],
            experimentalDecorators: true,
            skipLibCheck: true,
            types: ["typescript-to-lua/language-extensions"],
        },
        include: ["./", "../shared"],
        exclude: ["../scripts", "../assets", "../data"],
        tstl: { luaTarget: "5.1", noImplicitSelf: true },
    };
}

/**
 * Записывает все экраны модуля в addon/generated/ui и подключает их.
 * @returns {{files: string[], warnings: string[], created: string[]}}
 */
export function buildAddon(moduleName) {
    // Запись без идентификатора собрать некуда: раньше из такой получался файл
    // логики «undefined.logic.ts», который потом ломал сборку аддона.
    const entities = listEntities(moduleName, "addon").filter((entity) => !entity.broken && entity.enabled !== false && entity.id);
    const root = addonDir(moduleName);
    const generated = join(root, "generated", "ui");
    mkdirSync(generated, { recursive: true });
    const warnings = [];
    const files = [];
    const created = [];
    const screens = [];
    const taken = new Set(); // имена экранов: у «x-1» и «x1» оно совпадает

    for (const entity of entities) {
        try {
            const ir = buildAddonIR(entity);
            // Имя экрана — имя файла и функции: одинаковое у двух записей означало бы,
            // что второй экран молча затирает первый.
            const wanted = ir.mode === "blizzard" ? `Blizzard${pascalCase(ir.id)}` : pascalCase(ir.screen?.name || ir.id);
            let name = wanted;
            for (let counter = 2; taken.has(name); counter++) name = `${wanted}${counter}`;
            taken.add(name);
            if (name !== wanted) {
                ir.screenName = name;
                warnings.push(`«${entity.name?.ru || entity.id}»: имя экрана «${wanted}» уже занято другой записью — этот экран собран как «${name}».`);
            }
            const result = ir.mode === "blizzard" ? emitBlizzardTweaks(ir, moduleName, warnings) : emitAddonScreen(ir, moduleName, warnings);
            const file = join(generated, `${result.screenName}.ts`);
            writeFileSync(file, result.code, "utf8");
            files.push(file);
            screens.push({ entity, screenName: result.screenName, handlers: result.handlers, widgets: result.widgets ?? [], ir });
        } catch (error) {
            warnings.push(`«${entity.name?.ru || entity.id}»: ${error.message}`);
        }
    }

    // Мёртвые экраны убираем (заодно уходит старый index.ts — см. ниже про SCREENS_FILE)
    const keep = new Set([...screens.map((screen) => `${screen.screenName}.ts`), SCREENS_FILE]);
    for (const name of readdirSync(generated)) if (name.endsWith(".ts") && !keep.has(name)) rmSync(join(generated, name));

    // Сводный файл generated/ui: подключает файлы логики (они импортируют экраны сами).
    //
    // Импорты обязательно с присвоением (import * as …), и файл не может называться
    // index.ts. Причина в tswow: пути в require он переписывает только в строках вида
    // `local X = require("…")` (runtime/Addon.ts), а при регистрации модуля отбрасывает
    // «.index» (addons/RequirePreload.ts). Побочный импорт `import "./x"` компилируется
    // в голый require со старым путём — в игре это «Module not preloaded: addon.…» на
    // самой первой строке, и аддон не грузится целиком.
    const logicImports = [];
    const logicNames = [];
    for (const screen of screens) {
        const alias = `${variableName(screen.screenName)}Module`;
        if (screen.ir.mode === "blizzard") {
            // Правкам штатного интерфейса файл логики не нужен — подключаем экран напрямую
            logicImports.push(`import * as ${alias} from "./${screen.screenName}";`);
            logicNames.push({ alias, key: screen.entity.id });
            continue;
        }
        const logicFile = join(root, `${screen.entity.id}.logic.ts`);
        if (!existsSync(logicFile)) {
            writeFileSync(logicFile, localizeCode(emitLogicStub(screen.ir, screen.screenName, screen.handlers, moduleName, screen.widgets)), "utf8");
            created.push(logicFile);
        }
        logicImports.push(`import * as ${alias} from "../../${screen.entity.id}.logic";`);
        logicNames.push({ alias, key: screen.entity.id });
    }

    // Файл логики принадлежит человеку и остаётся на диске, но он импортирует наш
    // generated/ui: если экрана больше нет (удалён или переименован), из-за одного
    // такого файла перестаёт собираться весь аддон. Подключать его нельзя — предупреждаем.
    for (const name of readdirSync(root)) {
        if (!name.endsWith(".logic.ts")) continue;
        let text = "";
        try {
            text = readFileSync(join(root, name), "utf8");
        } catch {
            continue;
        }
        for (const [, missing] of text.matchAll(/from\s+"\.\/generated\/ui\/([A-Za-z0-9_]+)"/g)) {
            if (screens.some((screen) => screen.screenName === missing)) continue;
            warnings.push(`Файл «${name}» ссылается на экран «${missing}», которого больше нет: удалите файл или верните экран — иначе аддон не соберётся.`);
        }
    }
    writeFileSync(
        join(generated, SCREENS_FILE),
        localizeCode([
            "/**",
            " * Экраны, собранные дизайнером интерфейса студии. Файл создаётся автоматически.",
            " * Каждый экран подключается через свой файл логики addon/<id>.logic.ts —",
            " * там ваши обработчики; сами макеты лежат рядом и пересобираются студией.",
            " */",
            "",
            ...logicImports,
            "",
            "/** Модули экранов. Обращение к ним обязательно: иначе tstl выбросит импорты как неиспользуемые. */",
            "export const screens = {",
            ...logicNames.map((entry) => `    ${JSON.stringify(entry.key)}: ${entry.alias},`),
            "};",
            "",
        ].join("\n")),
        "utf8",
    );
    files.push(join(generated, SCREENS_FILE));

    // Точка входа аддона и служебные файлы, как их создаёт tswow
    const entry = join(root, "addon.ts");
    const importLines = screensImport();
    if (!existsSync(entry)) {
        writeFileSync(entry, localizeCode(["// Точка входа аддона модуля (tswow: addon/addon.ts → Lua).", "// Экраны из дизайнера студии подключаются строками ниже; свой код можно писать здесь.", ""].join("\n")) + `\n${importLines.join("\n")}\n`, "utf8");
        created.push(entry);
    } else {
        let text = readFileSync(entry, "utf8");
        // Старая строка подключения ломала аддон в игре (голый require + index) — заменяем
        // вместе с комментарием студии над ней, иначе он остаётся сиротой.
        const legacy = /(?:^[ \t]*\/\/[^\n]*(?:дизайнер|designer)[^\n]*\r?\n)?^[ \t]*import\s+"\.\/generated\/ui(?:\/index)?";[ \t]*\r?\n?/gm;
        if (legacy.test(text)) {
            writeFileSync(entry, `${text.replace(legacy, "").trimEnd()}\n\n${importLines.join("\n")}\n`, "utf8");
        } else if (!text.includes(`./generated/ui/${SCREENS_MODULE}`)) {
            writeFileSync(entry, `${text.trimEnd()}\n\n${importLines.join("\n")}\n`, "utf8");
        }
    }
    if (!existsSync(join(root, "tsconfig.json"))) writeFileSync(join(root, "tsconfig.json"), `${JSON.stringify(defaultTsConfig(), null, 4)}\n`, "utf8");
    const globalTypes = join(installPaths().root, "bin", "include-addon", "global.d.ts");
    if (!existsSync(join(root, "global.d.ts")) && existsSync(globalTypes)) copyFileSync(globalTypes, join(root, "global.d.ts"));

    return { files, warnings, created, directory: generated, screens: screens.map((screen) => ({ id: screen.entity.id, screenName: screen.screenName, variable: variableName(screen.screenName) })) };
}

function runProcess(command, args, options) {
    return new Promise((resolve) => {
        const child = spawn(command, args, { ...options, windowsHide: true });
        let stdout = "";
        let stderr = "";
        child.stdout?.on("data", (chunk) => (stdout += chunk.toString()));
        child.stderr?.on("data", (chunk) => (stderr += chunk.toString()));
        child.on("error", (error) => resolve({ code: -1, stdout, stderr: `${stderr}${error.message}` }));
        child.on("close", (code) => resolve({ code: code ?? -1, stdout, stderr }));
    });
}

const ERROR_LINE = /^(.+?)\((\d+),(\d+)\):\s*error\s+(TS\d+):\s*(.+)$/;

/** Компилирует аддон модуля без записи файлов (как tswow, только --noEmit). */
export async function typecheckAddon(moduleName) {
    const paths = installPaths();
    const root = addonDir(moduleName);
    if (!existsSync(join(root, "tsconfig.json"))) return { ok: false, skipped: true, summary: "В модуле ещё нет папки addon — сначала соберите аддон.", errors: [] };
    const compiler = join(paths.nodeModules, "typescript", "bin", "tsc");
    if (!existsSync(compiler)) return { ok: false, skipped: true, summary: "В инсталяции tswow не найден компилятор TypeScript.", errors: [] };
    const node = existsSync(paths.node) ? paths.node : process.execPath;
    const result = await runProcess(node, [compiler, "--noEmit", "-p", "tsconfig.json"], { cwd: root });
    const errors = [];
    for (const raw of `${result.stdout}\n${result.stderr}`.split(/\r?\n/)) {
        const match = ERROR_LINE.exec(raw.trim());
        if (!match) continue;
        const [, file, line, column, code, message] = match;
        errors.push({ file, line: Number(line), column: Number(column), code, message, entity: file.replace(/^.*[\\/]/, "").replace(/\.ts$/, ""), hint: "" });
    }
    const ok = result.code === 0 && errors.length === 0;
    return {
        ok,
        skipped: false,
        summary: ok ? "Аддон компилируется: можно выполнять build addon в консоли tswow." : `Найдено ошибок: ${errors.length || 1}.`,
        errors,
        raw: ok ? "" : `${result.stdout}${result.stderr}`.trim().slice(0, 4000),
    };
}
