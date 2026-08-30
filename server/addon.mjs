// Сборка tswow-аддона из экранов дизайнера интерфейса.
//
// Экраны (kind "addon") живут в content/addon/*.json и собираются в
// modules/<mod>/addon/generated/ui/<Имя>.ts. Точка входа addon/addon.ts
// подключает generated/ui/all-screens; файл логики addon/<id>.logic.ts
// создаётся один раз и дальше принадлежит человеку. Проверка — tsc из
// инсталяции tswow по addon/tsconfig.json (тот же конфиг, что пишет tswow
// при `build addon`).

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { emitAddonScreen, emitBlizzardTweaks, emitLogicStub, variableName } from "./codegen/addon.mjs";
import { localizeCode } from "./codegen/emit.mjs";
import { BLIZZARD_FRAMES } from "../shared/ui-model.mjs";
import { currentDataset, installPaths, STUDIO_ROOT } from "./config.mjs";
import { runProcess } from "./proc.mjs";
import { listEntities, modulePath } from "./project.mjs";
import { defaultScreen, pascalCase } from "../shared/ui-model.mjs";
import { acquireProcessLock, releaseProcessLock, writeFileAtomic } from "./atomic.mjs";

/**
 * Сводный файл экранов. Имя не index.ts намеренно: при регистрации модуля tswow
 * отбрасывает «.index» (addons/RequirePreload.ts), а путь в require оставляет как
 * есть — require к index-файлу в игре не находится никогда.
 */
const SCREENS_MODULE = "all-screens";
const SCREENS_FILE = `${SCREENS_MODULE}.ts`;
const ADDON_STAGING_PREFIX = ".studio-addon-ui-";
const ADDON_BACKUP_SUFFIX = "-backup";
const ADDON_NO_PREVIOUS_SUFFIX = "-no-previous";
const ADDON_COMMITTED_SUFFIX = "-committed";
const ADDON_MANIFEST = ".studio-manifest.json";
const ADDON_SUPPORT_JOURNAL = ".studio-support.json";
const ADDON_LOCK_DIRECTORY = ".studio-ui.lock";
const TSWOW_ADDON_ENTRYPOINT = join("bin", "scripts", "runtime", "runtime", "TSWoW.js");
const ADDON_FINALIZE_TIMEOUT = 10 * 60 * 1000;

function studioVersion() {
    try {
        return String(JSON.parse(readFileSync(join(STUDIO_ROOT, "package.json"), "utf8")).version || "unknown");
    } catch {
        return "unknown";
    }
}

const STUDIO_VERSION = studioVersion();

function addonBusyError(generated, operation, error) {
    const moduleName = basename(dirname(dirname(dirname(generated))));
    error.status = 409;
    error.message = `Аддон модуля «${moduleName}» уже собирается другим процессом Studio. Повторите попытку после завершения сборки.`;
    error.details = { module: moduleName, operation, owner: error.owner ?? null };
    return error;
}

function withAddonGeneratedLock(generated, callback, operation = "build-addon") {
    const root = dirname(dirname(generated));
    mkdirSync(root, { recursive: true });
    let lock;
    try {
        lock = acquireProcessLock(join(root, ADDON_LOCK_DIRECTORY));
    } catch (error) {
        if (error?.code === "STUDIO_LOCK_BUSY") throw addonBusyError(generated, operation, error);
        throw error;
    }
    let result;
    try {
        result = callback();
    } catch (error) {
        releaseProcessLock(lock);
        throw error;
    }
    if (result && typeof result.then === "function") return Promise.resolve(result).finally(() => releaseProcessLock(lock));
    releaseProcessLock(lock);
    return result;
}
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
    const oldAutomaticName = pascalCase(previousId);
    const screen = entity.params?.screen;
    if (screen?.name) {
        const declaredName = pascalCase(screen.name);
        // После первого сохранения автоматическое имя уже записано в JSON и
        // приходит из формы как truthy. Оно всё ещё должно следовать за ID;
        // пользовательским считаем только имя, отличное от старого auto-name.
        const followsIdentifier = declaredName === oldName && oldName === oldAutomaticName;
        if (!followsIdentifier) return declaredName === oldName ? same : { entity, oldName, newName: declaredName };
    }

    // Имени нет или в JSON лежит старое автоматическое имя: оно идёт за
    // идентификатором, иначе запись зовётся по-новому, а окно — по-старому.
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
            writeFileAtomic(from, after, { encoding: "utf8" });
            return `${newId}.logic.ts`;
        }
        writeFileAtomic(to, after, { encoding: "utf8" });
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

function addonSwapDirectories(parent) {
    if (!existsSync(parent)) return [];
    return readdirSync(parent).filter((name) => {
        if (!name.startsWith(ADDON_STAGING_PREFIX)) return false;
        try {
            return statSync(join(parent, name)).isDirectory();
        } catch {
            return false;
        }
    });
}

function addonManifest(outputs) {
    return {
        tool: "tswow-content-studio",
        kind: "addon-generated-ui",
        version: STUDIO_VERSION,
        files: outputs.map((output) => output.file).sort(),
    };
}

function hasValidAddonManifest(dir) {
    try {
        const manifest = JSON.parse(readFileSync(join(dir, ADDON_MANIFEST), "utf8"));
        const files = Array.isArray(manifest?.files) ? manifest.files : [];
        const declared = [...files].sort();
        const actual = readdirSync(dir).filter((file) => file.endsWith(".ts")).sort();
        return (
            manifest?.tool === "tswow-content-studio" &&
            manifest.kind === "addon-generated-ui" &&
            typeof manifest.version === "string" &&
            files.includes(SCREENS_FILE) &&
            new Set(files).size === files.length &&
            files.every((file) => /^[A-Za-z0-9._-]+\.ts$/.test(file) && existsSync(join(dir, file))) &&
            declared.length === actual.length &&
            declared.every((file, index) => file === actual[index])
        );
    } catch {
        return false;
    }
}

function addonSupportName(root, file) {
    const name = relative(root, file).replaceAll("\\", "/");
    if (!/^[A-Za-z0-9._-]+$/.test(name)) throw new Error(`support-файл addon вне корня публикации: ${file}`);
    return name;
}

function addonSupportJournalPath(directory) {
    return join(directory, ADDON_SUPPORT_JOURNAL);
}

/** Persist support state before generated/ui becomes visible. */
function persistAddonSupportJournal(directory, root, support) {
    if (!support) return false;
    if (support.entry && support.entry.before.file !== support.entry.after.file) throw new Error("addon support entry states refer to different files");
    const entry = support.entry
        ? {
            path: addonSupportName(root, support.entry.before.file),
            before: encodeAddonSupportState(support.entry.before),
            after: encodeAddonSupportState(support.entry.after),
        }
        : null;
    const created = [];
    const names = new Set();
    for (const item of support.created ?? []) {
        if (!Buffer.isBuffer(item?.bytes)) throw new Error("invalid addon support created bytes");
        const path = addonSupportName(root, item.file);
        if (names.has(path)) throw new Error(`duplicate addon support journal path: ${path}`);
        names.add(path);
        created.push({ path, bytes: item.bytes.toString("base64") });
    }
    const journal = {
        tool: "tswow-content-studio",
        kind: "addon-support",
        version: 2,
        entry,
        created,
    };
    writeFileAtomic(addonSupportJournalPath(directory), `${JSON.stringify(journal, null, 4)}\n`, { encoding: "utf8" });
    return true;
}

function encodeAddonSupportState(state) {
    if (!state || typeof state.exists !== "boolean" || typeof state.regular !== "boolean") throw new Error("invalid addon support state");
    if (state.regular && (!state.exists || !Buffer.isBuffer(state.bytes))) throw new Error("invalid addon support file bytes");
    return { exists: state.exists, regular: state.regular, bytes: state.regular ? state.bytes.toString("base64") : null };
}

function decodeAddonSupportBytes(value, label) {
    if (typeof value !== "string") throw new Error(`invalid addon support ${label} bytes`);
    const bytes = Buffer.from(value, "base64");
    if (bytes.toString("base64") !== value) throw new Error(`invalid addon support ${label} bytes`);
    return bytes;
}

function decodeAddonSupportState(state, label) {
    if (
        !state ||
        typeof state.exists !== "boolean" ||
        typeof state.regular !== "boolean" ||
        (state.regular && (!state.exists || typeof state.bytes !== "string"))
    ) {
        throw new Error(`invalid addon support ${label} state`);
    }
    return { exists: state.exists, regular: state.regular, bytes: state.regular ? decodeAddonSupportBytes(state.bytes, label) : null };
}

function readAddonSupportJournal(directory, root) {
    const path = addonSupportJournalPath(directory);
    if (!existsSync(path)) return null;
    const journal = JSON.parse(readFileSync(path, "utf8"));
    const entry = journal?.entry;
    const validEntry = entry === null || (
        entry &&
        typeof entry.path === "string" &&
        /^[A-Za-z0-9._-]+$/.test(entry.path)
    );
    if (
        journal?.tool !== "tswow-content-studio" ||
        journal.kind !== "addon-support" ||
        journal.version !== 2 ||
        !validEntry ||
        !Array.isArray(journal.created) ||
        !journal.created.every((item) => item && typeof item.path === "string" && /^[A-Za-z0-9._-]+$/.test(item.path) && typeof item.bytes === "string")
    ) {
        throw new Error("invalid addon support recovery journal");
    }
    const createdNames = new Set();
    const created = journal.created.map((item) => {
        if (createdNames.has(item.path)) throw new Error(`duplicate addon support recovery path: ${item.path}`);
        createdNames.add(item.path);
        return { file: join(root, item.path), bytes: decodeAddonSupportBytes(item.bytes, item.path) };
    });
    return {
        path,
        entry: entry ? {
            file: join(root, entry.path),
            before: decodeAddonSupportState(entry.before, `${entry.path} before`),
            after: decodeAddonSupportState(entry.after, `${entry.path} after`),
        } : null,
        created,
    };
}

function sameAddonSupportState(actual, expected) {
    return actual.exists === expected.exists && actual.regular === expected.regular && (!expected.regular || actual.bytes.equals(expected.bytes));
}

function addonRecoveryConflict(files) {
    const error = new Error(`addon support изменён после прерванной публикации: ${files.join(", ")}`);
    error.code = "STUDIO_RECOVERY_CONFLICT";
    error.status = 409;
    error.files = files;
    return error;
}

/** Undo support writes belonging to a swap that never reached its commit rename. */
function restoreAddonSupportJournal(directory, root) {
    const journal = readAddonSupportJournal(directory, root);
    if (!journal) return false;
    const conflicts = [];
    const currentCreated = journal.created.map((item) => ({ ...item, current: snapshotFile(item.file) }));
    for (const item of currentCreated) {
        if (item.current.exists && (!item.current.regular || !item.current.bytes.equals(item.bytes))) conflicts.push(item.file);
    }
    const currentEntry = journal.entry ? snapshotFile(journal.entry.file) : null;
    if (journal.entry && !sameAddonSupportState(currentEntry, journal.entry.before) && !sameAddonSupportState(currentEntry, journal.entry.after)) {
        conflicts.push(journal.entry.file);
    }
    // Никаких частичных откатов: сначала проверяем каждый support-файл, и только
    // затем меняем хоть один байт или directory snapshot.
    if (conflicts.length) throw addonRecoveryConflict(conflicts);

    for (const item of currentCreated) {
        if (item.current.exists) rmSync(item.file, { force: true });
    }
    if (journal.entry) {
        const before = journal.entry.before;
        if (!sameAddonSupportState(currentEntry, before)) {
            if (!before.exists) rmSync(journal.entry.file, { force: true });
            else if (before.regular) writeFileAtomic(journal.entry.file, before.bytes);
            else throw new Error(`addon entrypoint directory нельзя восстановить автоматически: ${journal.entry.file}`);
        }
    }
    rmSync(journal.path, { force: true });
    return true;
}

/** Полностью записать generated/ui snapshot в уже изолированную директорию. */
export function writeAddonGeneratedSnapshot(dir, outputs) {
    mkdirSync(dir, { recursive: true });
    const names = new Set();
    for (const output of outputs) {
        const name = String(output?.file ?? "");
        if (!/^[A-Za-z0-9._-]+\.ts$/.test(name) || names.has(name)) throw new Error(`Некорректное имя generated addon-файла: ${name || "(пусто)"}`);
        names.add(name);
        writeFileAtomic(join(dir, name), output.code, { encoding: "utf8" });
    }
    if (!names.has(SCREENS_FILE)) throw new Error(`Addon snapshot не содержит ${SCREENS_FILE}.`);
    // Manifest появляется последним: recovery принимает committed candidate только
    // когда каждый перечисленный TS-файл уже закрыт и находится в snapshot.
    writeFileAtomic(join(dir, ADDON_MANIFEST), `${JSON.stringify(addonManifest(outputs), null, 4)}\n`, { encoding: "utf8" });
    return outputs.map((output) => join(dir, output.file));
}

/** Восстановить оборванный directory swap, не трогая соседние рукописные файлы. */
function recoverAddonGeneratedSnapshotUnlocked(generated) {
    const parent = dirname(generated);
    const root = dirname(parent);
    const artifacts = addonSwapDirectories(parent);
    const backups = artifacts.filter((name) => name.endsWith(ADDON_BACKUP_SUFFIX));
    const noPrevious = artifacts.filter((name) => name.endsWith(ADDON_NO_PREVIOUS_SUFFIX));
    const committed = artifacts.filter((name) => name.endsWith(ADDON_COMMITTED_SUFFIX));
    if (backups.length + noPrevious.length + committed.length > 1) {
        throw new Error(`multiple addon generated recovery backups (${backups.length + noPrevious.length + committed.length})`);
    }

    let action = "none";
    if (committed.length === 1) {
        const tombstone = join(parent, committed[0]);
        const firstPublication = committed[0].endsWith(`${ADDON_NO_PREVIOUS_SUFFIX}${ADDON_COMMITTED_SUFFIX}`);
        if (existsSync(generated) && hasValidAddonManifest(generated)) {
            rmSync(tombstone, { recursive: true, force: true });
            action = "cleaned-committed";
        } else if (firstPublication) {
            // Пустой marker не является snapshot. Если committed candidate исчез
            // или потерял manifest, возвращаем support к состоянию до публикации.
            restoreAddonSupportJournal(tombstone, root);
            if (existsSync(generated)) rmSync(generated, { recursive: true, force: true });
            rmSync(tombstone, { recursive: true, force: true });
            action = "discarded-invalid-committed-first";
        } else {
            // Если committed target исчез или неполон, откатываемся к last-good
            // каталогу и согласованному с ним support-состоянию.
            restoreAddonSupportJournal(tombstone, root);
            if (existsSync(generated)) rmSync(generated, { recursive: true, force: true });
            renameSync(tombstone, generated);
            action = "restored-committed";
        }
    } else if (backups.length === 1) {
        const backup = join(parent, backups[0]);
        restoreAddonSupportJournal(backup, root);
        if (existsSync(generated)) rmSync(generated, { recursive: true, force: true });
        renameSync(backup, generated);
        action = "rolled-back";
    } else if (noPrevious.length === 1) {
        const marker = join(parent, noPrevious[0]);
        restoreAddonSupportJournal(marker, root);
        // До rename marker -> committed публикация не завершена: candidate и
        // все support-записи откатываются даже при наличии полного manifest.
        if (existsSync(generated)) rmSync(generated, { recursive: true, force: true });
        action = "discarded-first";
        rmSync(marker, { recursive: true, force: true });
    }

    for (const name of addonSwapDirectories(parent)) rmSync(join(parent, name), { recursive: true, force: true });
    return { recovered: action !== "none" || artifacts.length > 0, action };
}

export function recoverAddonGeneratedSnapshot(generated) {
    if (!existsSync(dirname(generated))) return { recovered: false, action: "none" };
    return withAddonGeneratedLock(generated, () => recoverAddonGeneratedSnapshotUnlocked(generated), "recover-addon");
}

export function recoverAddonGenerated(moduleName) {
    return recoverAddonGeneratedSnapshot(join(addonDir(moduleName), "generated", "ui"));
}

/** Опубликовать один полный snapshot; callback входит в synchronous transaction. */
function publishAddonGeneratedSnapshotUnlocked(generated, outputs, { beforeSwap, afterSwap, support } = {}) {
    recoverAddonGeneratedSnapshotUnlocked(generated);
    const parent = dirname(generated);
    const root = dirname(parent);
    mkdirSync(parent, { recursive: true });
    const staging = mkdtempSync(join(parent, ADDON_STAGING_PREFIX));
    let backup = "";
    let committedBackup = "";
    let backupPrepared = false;
    let hadGenerated = false;
    let swapped = false;
    let committed = false;
    let restored = false;

    try {
        const staged = writeAddonGeneratedSnapshot(staging, outputs);
        beforeSwap?.({ staging, generated });
        hadGenerated = existsSync(generated);
        backup = `${staging}${hadGenerated ? ADDON_BACKUP_SUFFIX : ADDON_NO_PREVIOUS_SUFFIX}`;
        if (hadGenerated) renameSync(generated, backup);
        else mkdirSync(backup);
        backupPrepared = true;
        // Журнал лежит в backup/marker и поэтому переживает kill между swap и
        // commit rename, но не попадает в новый generated/ui.
        persistAddonSupportJournal(backup, root, support);
        renameSync(staging, generated);
        swapped = true;

        afterSwap?.({ generated });
        // Одинаковая атомарная commit-точка нужна и первой публикации: без неё
        // recovery не отличит завершённый afterSwap от оборванного.
        committedBackup = `${backup}${ADDON_COMMITTED_SUFFIX}`;
        renameSync(backup, committedBackup);
        committed = true;
        return staged.map((file) => join(generated, file.slice(staging.length + 1)));
    } catch (error) {
        let rollbackError;
        try {
            if (backupPrepared) restoreAddonSupportJournal(backup, root);
            if (swapped) rmSync(generated, { recursive: true, force: true });
            if (backupPrepared && hadGenerated) renameSync(backup, generated);
            else if (backupPrepared) rmSync(backup, { recursive: true, force: true });
            restored = true;
        } catch (caught) {
            rollbackError = caught;
        }
        if (rollbackError) {
            rollbackError.cause ??= error;
            throw rollbackError;
        }
        throw error;
    } finally {
        if (committed || restored) {
            try { rmSync(staging, { recursive: true, force: true }); } catch { /* best effort */ }
            if (backup) try { rmSync(backup, { recursive: true, force: true }); } catch { /* best effort */ }
            if (committedBackup) try { rmSync(committedBackup, { recursive: true, force: true }); } catch { /* best effort */ }
        } else {
            try { rmSync(staging, { recursive: true, force: true }); } catch { /* backup сохраняем для recovery */ }
        }
    }
}

export function publishAddonGeneratedSnapshot(generated, outputs, options = {}) {
    return withAddonGeneratedLock(generated, () => publishAddonGeneratedSnapshotUnlocked(generated, outputs, options));
}

function snapshotFile(file) {
    if (!existsSync(file)) return { file, exists: false, regular: false, bytes: null };
    try {
        const regular = statSync(file).isFile();
        return { file, exists: true, regular, bytes: regular ? readFileSync(file) : null };
    } catch {
        return { file, exists: true, regular: false, bytes: null };
    }
}

/**
 * Записывает все экраны модуля в addon/generated/ui и подключает их.
 * @returns {{files: string[], warnings: string[], created: string[]}}
 */
export function buildAddon(moduleName, { faults = {} } = {}) {
    const root = addonDir(moduleName);
    const generated = join(root, "generated", "ui");
    return withAddonGeneratedLock(generated, () => buildAddonUnlocked(moduleName, { faults }));
}

/** Build while the caller already owns content then addon locks in that order. */
export function buildAddonUnlocked(moduleName, { faults = {} } = {}) {
    const root = addonDir(moduleName);
    const generated = join(root, "generated", "ui");
    return buildAddonLocked(moduleName, root, generated, { faults });
}

/**
 * Проверяет не исходники Studio, а то, что реально читает клиент: FrameXML.toc,
 * опубликованный TSAddons/<module>/addon и зарегистрированный aggregate-модуль.
 * TSWoW сам владеет TS→Lua, поэтому здесь только проверка его observable output.
 */
export function inspectAddonFinalization(moduleName) {
    const dataset = currentDataset();
    if (!dataset) {
        return { ok: false, skipped: false, summary: "Для публикации аддона не выбран датасет tswow." };
    }
    const frameXml = join(dataset.path, "luaxml", "Interface", "FrameXML");
    const toc = join(frameXml, "FrameXML.toc");
    const moduleSegments = String(moduleName).split(".");
    const tocModule = moduleSegments.join("\\");
    const finalAddon = join(frameXml, "TSAddons", ...moduleSegments, "addon");
    const tocEntry = `TSAddons\\${tocModule}\\addon\\addon.lua`;
    if (!existsSync(toc)) {
        return { ok: false, skipped: false, summary: "TSWoW завершился без итогового FrameXML.toc.", dataset: dataset.id, toc };
    }
    const tocText = readFileSync(toc, "utf8");
    if (!tocText.split(/\r?\n/).some((line) => line.trim() === tocEntry)) {
        return { ok: false, skipped: false, summary: `Итоговый FrameXML.toc не содержит ${tocEntry}. Модуль не подключён к датасету.`, dataset: dataset.id, toc, tocEntry };
    }
    if (!existsSync(join(finalAddon, "addon.lua"))) {
        return { ok: false, skipped: false, summary: "TSWoW не опубликовал addon.lua в итоговый TSAddons.", dataset: dataset.id, toc, finalAddon };
    }

    const sourceGenerated = join(addonDir(moduleName), "generated", "ui");
    for (const file of readdirSync(sourceGenerated, { withFileTypes: true })) {
        if (!file.isFile() || !file.name.endsWith(".ts")) continue;
        const finalFile = join(finalAddon, "generated", "ui", file.name.replace(/\.ts$/, ".lua"));
        if (!existsSync(finalFile)) {
            return { ok: false, skipped: false, summary: `TSWoW не опубликовал ${file.name} в итоговый аддон.`, dataset: dataset.id, toc, finalAddon, missing: finalFile };
        }
    }
    for (const file of readdirSync(addonDir(moduleName), { withFileTypes: true })) {
        if (!file.isFile() || !file.name.endsWith(".logic.ts")) continue;
        const finalFile = join(finalAddon, file.name.replace(/\.ts$/, ".lua"));
        if (!existsSync(finalFile)) {
            return { ok: false, skipped: false, summary: `TSWoW не опубликовал ${file.name} в итоговый аддон.`, dataset: dataset.id, toc, finalAddon, missing: finalFile };
        }
    }
    const allScreens = join(finalAddon, "generated", "ui", "all-screens.lua");
    if (!existsSync(allScreens) || !/tstl_register_module/.test(readFileSync(allScreens, "utf8"))) {
        return { ok: false, skipped: false, summary: "Итоговый all-screens.lua не зарегистрирован как TSTL-модуль.", dataset: dataset.id, toc, finalAddon, missing: allScreens };
    }
    return { ok: true, skipped: false, summary: "Аддон собран и опубликован в итоговый TSAddons/FrameXML.", dataset: dataset.id, toc, finalAddon, tocEntry };
}

/**
 * Запускает официальный TSWoW BuildCommand. Отдельный процесс намеренен:
 * Dataset/Addon API живёт в инсталляции tswow, а Studio не должна дублировать
 * его компилятор и правила RequirePreload/FrameXML.toc.
 */
export async function finalizeAddon(moduleName) {
    const paths = installPaths();
    const entrypoint = join(paths.root, TSWOW_ADDON_ENTRYPOINT);
    if (!existsSync(entrypoint)) {
        return { ok: false, skipped: true, summary: "Исходники аддона собраны, но в инсталляции не найден TSWoW runtime для финальной публикации.", entrypoint };
    }
    const dataset = currentDataset();
    if (!dataset) {
        return { ok: false, skipped: false, summary: "Исходники аддона собраны, но в инсталляции нет датасета для финальной публикации.", entrypoint };
    }
    // В штатной инсталляции используем её pinned Node. В dev/test-install без
    // bin/node оставляем разрешение через PATH: process.execPath на Windows
    // иногда содержит 8.3-путь, который недоступен дочернему процессу.
    const node = existsSync(paths.node) ? paths.node : "node";
    const processResult = await runProcess(node, [entrypoint, "build", "addon", dataset.id, moduleName], { cwd: paths.root, timeout: ADDON_FINALIZE_TIMEOUT });
    const output = `${processResult.stdout}${processResult.stderr}`.trim().slice(0, 4000);
    if (processResult.timedOut) {
        return {
            ok: false,
            skipped: false,
            summary: "TSWoW build addon превысил лимит ожидания (10 минут).",
            entrypoint,
            dataset: dataset.id,
            code: processResult.code,
            output,
        };
    }
    if (processResult.code !== 0) {
        return {
            ok: false,
            skipped: false,
            summary: `TSWoW build addon завершился с кодом ${processResult.code}.`,
            entrypoint,
            dataset: dataset.id,
            code: processResult.code,
            output,
        };
    }
    const final = inspectAddonFinalization(moduleName);
    return { ...final, entrypoint, code: processResult.code, output };
}

/** Source generation + TSWoW finalization for the HTTP route. */
export async function buildAddonAndFinalize(moduleName, { faults = {} } = {}) {
    const source = buildAddonUnlocked(moduleName, { faults });
    const packaging = await finalizeAddon(moduleName);
    if (!packaging.ok && !packaging.skipped) {
        const error = new Error(packaging.summary);
        error.status = 422;
        error.code = "ADDON_FINALIZATION_FAILED";
        error.details = { finalization: packaging, source };
        throw error;
    }
    return { ...source, packaging };
}

function buildAddonLocked(moduleName, root, generated, { faults }) {
    recoverAddonGeneratedSnapshotUnlocked(generated);
    // Запись без идентификатора собрать некуда: раньше из такой получался файл
    // логики «undefined.logic.ts», который потом ломал сборку аддона.
    const entities = listEntities(moduleName, "addon").filter((entity) => !entity.broken && entity.enabled !== false && entity.id);
    mkdirSync(root, { recursive: true });
    const warnings = [];
    const created = [];
    const screens = [];
    const outputs = [];
    const taken = new Set(); // имена экранов: у «x-1» и «x1» оно совпадает

    for (const entity of entities) {
        let ir;
        let result;
        try {
            ir = buildAddonIR(entity);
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
            result = ir.mode === "blizzard" ? emitBlizzardTweaks(ir, moduleName, warnings) : emitAddonScreen(ir, moduleName, warnings);
        } catch (error) {
            warnings.push(`«${entity.name?.ru || entity.id}»: ${error.message}`);
            continue;
        }
        // I/O намеренно вне catch emitter-а: ошибка staging отменяет весь snapshot,
        // а не превращается в warning с последующим удалением last-good файлов.
        outputs.push({ file: `${result.screenName}.ts`, code: result.code });
        screens.push({ entity, screenName: result.screenName, handlers: result.handlers, widgets: result.widgets ?? [], ir });
    }

    // Сводный файл generated/ui: подключает файлы логики (они импортируют экраны сами).
    // Импорты обязательно с присвоением, а файл не может называться index.ts: иначе
    // tswow не переписывает путь require при регистрации модуля.
    const logicImports = [];
    const logicNames = [];
    const logicStubs = [];
    for (const screen of screens) {
        const alias = `${variableName(screen.screenName)}Module`;
        if (screen.ir.mode === "blizzard") {
            logicImports.push(`import * as ${alias} from "./${screen.screenName}";`);
            logicNames.push({ alias, key: screen.entity.id, screenName: screen.screenName, slash: "", slashName: "" });
            continue;
        }
        const logicFile = join(root, `${screen.entity.id}.logic.ts`);
        if (!existsSync(logicFile)) {
            logicStubs.push({ file: logicFile, code: localizeCode(emitLogicStub(screen.ir, screen.screenName, screen.handlers, moduleName, screen.widgets)) });
        }
        logicImports.push(`import * as ${alias} from "../../${screen.entity.id}.logic";`);
        const slash = String(screen.ir.slash || "").replace(/^\/+/, "").replace(/[^A-Za-z0-9_-]/g, "").toLowerCase();
        const slashName = (slash || screen.screenName).toUpperCase().replace(/[^A-Z0-9_]/g, "_");
        logicNames.push({ alias, key: screen.entity.id, screenName: screen.screenName, slash, slashName });
    }

    // Существующая логика только читается: её байты сборка никогда не перезаписывает.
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

    const slashRegistrations = logicNames.flatMap((entry) => entry.slash ? [
        `if (!_G["SLASH_${entry.slashName}1"]) {`,
        `    _G["SLASH_${entry.slashName}1"] = "/${entry.slash}";`,
        `    SlashCmdList["${entry.slashName}"] = () => (_G[${JSON.stringify(`${entry.screenName}Screen`)}] as { toggle(): void }).toggle();`,
        "}",
    ] : []);

    outputs.push({
        file: SCREENS_FILE,
        code: localizeCode([
            "/**",
            " * Экраны, собранные дизайнером интерфейса студии. Файл создаётся автоматически.",
            " * Каждый экран подключается через свой файл логики addon/<id>.logic.ts —",
            " * там ваши обработчики; сами макеты лежат рядом и пересобираются студией.",
            " */",
            "",
            ...logicImports,
            "",
            ...(slashRegistrations.length ? [
                "/** Slash-команды из Designer публикуются в generated-owned aggregate.",
                " * Guard оставляет существующую ручную регистрацию без двойной подписки. */",
                ...slashRegistrations,
                "",
            ] : []),
            "/** Модули экранов. Обращение к ним обязательно: иначе tstl выбросит импорты как неиспользуемые. */",
            "export const screens = {",
            ...logicNames.map((entry) => `    ${JSON.stringify(entry.key)}: ${entry.alias},`),
            "};",
            "",
        ].join("\n")),
    });

    const entry = join(root, "addon.ts");
    const entrySnapshot = snapshotFile(entry);
    const importLines = screensImport();
    let entryAfter = entrySnapshot;
    if (!entrySnapshot.exists) {
        const text = localizeCode(["// Точка входа аддона модуля (tswow: addon/addon.ts → Lua).", "// Экраны из дизайнера студии подключаются строками ниже; свой код можно писать здесь.", ""].join("\n")) + `\n${importLines.join("\n")}\n`;
        entryAfter = { file: entry, exists: true, regular: true, bytes: Buffer.from(text, "utf8") };
    } else if (entrySnapshot.regular) {
        const before = entrySnapshot.bytes.toString("utf8");
        let after = before;
        const legacy = /(?:^[ \t]*\/\/[^\n]*(?:дизайнер|designer)[^\n]*\r?\n)?^[ \t]*import\s+"\.\/generated\/ui(?:\/index)?";[ \t]*\r?\n?/gm;
        if (legacy.test(before)) after = `${before.replace(legacy, "").trimEnd()}\n\n${importLines.join("\n")}\n`;
        else if (!before.includes(`./generated/ui/${SCREENS_MODULE}`)) after = `${before.trimEnd()}\n\n${importLines.join("\n")}\n`;
        entryAfter = { file: entry, exists: true, regular: true, bytes: Buffer.from(after, "utf8") };
    }
    const tsconfig = join(root, "tsconfig.json");
    const needsTsconfig = !existsSync(tsconfig);
    const tsconfigBytes = needsTsconfig ? Buffer.from(`${JSON.stringify(defaultTsConfig(), null, 4)}\n`, "utf8") : null;
    const globalTypes = join(installPaths().root, "bin", "include-addon", "global.d.ts");
    const globalTarget = join(root, "global.d.ts");
    const needsGlobalTypes = !existsSync(globalTarget) && existsSync(globalTypes);
    const globalTypesBytes = needsGlobalTypes ? readFileSync(globalTypes) : null;
    const supportCreated = logicStubs.map((stub) => ({ file: stub.file, bytes: Buffer.from(stub.code, "utf8") }));
    if (needsTsconfig) supportCreated.push({ file: tsconfig, bytes: tsconfigBytes });
    if (needsGlobalTypes) supportCreated.push({ file: globalTarget, bytes: globalTypesBytes });
    const files = publishAddonGeneratedSnapshotUnlocked(generated, outputs, {
        beforeSwap: faults.beforeSwap,
        support: { entry: { before: entrySnapshot, after: entryAfter }, created: supportCreated },
        afterSwap: () => {
            for (const stub of logicStubs) {
                writeFileAtomic(stub.file, stub.code, { encoding: "utf8" });
                created.push(stub.file);
            }

            if (!entrySnapshot.exists) {
                writeFileAtomic(entry, entryAfter.bytes);
                created.push(entry);
            } else if (entrySnapshot.regular) {
                if (!entryAfter.bytes.equals(entrySnapshot.bytes)) writeFileAtomic(entry, entryAfter.bytes);
            } else {
                // Сохраняем прежнюю семантику: directory на месте addon.ts — ошибка,
                // но теперь она откатывает уже swapped generated.
                readFileSync(entry, "utf8");
            }

            if (needsTsconfig) writeFileAtomic(tsconfig, tsconfigBytes);
            if (needsGlobalTypes) writeFileAtomic(globalTarget, globalTypesBytes);
            faults.afterSupport?.({ generated, entry });
        },
    });

    return { files, warnings, created, directory: generated, screens: screens.map((screen) => ({ id: screen.entity.id, screenName: screen.screenName, variable: variableName(screen.screenName) })) };
}

const ERROR_LINE = /^(.+?)\((\d+),(\d+)\):\s*error\s+(TS\d+):\s*(.+)$/;

/** Компилирует аддон модуля без записи файлов (как tswow, только --noEmit). */
export async function typecheckAddon(moduleName) {
    const root = addonDir(moduleName);
    const generated = join(root, "generated", "ui");
    if (!existsSync(join(root, "tsconfig.json"))) return { ok: false, skipped: true, summary: "В модуле ещё нет папки addon — сначала соберите аддон.", errors: [] };
    return withAddonGeneratedLock(generated, async () => {
        recoverAddonGeneratedSnapshotUnlocked(generated);
        const paths = installPaths();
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
    }, "validate-addon");
}
