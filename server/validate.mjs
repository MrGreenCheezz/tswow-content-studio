// Проверка сгенерированного кода: компилируется ли модуль.
//
// Используется компилятор TypeScript из самой инсталяции tswow, поэтому
// проверка идёт против тех же типов, с которыми потом будет собираться модуль.

import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { normalizeDiagnostic, normalizeDiagnostics } from "../shared/diagnostics.mjs";
import { installPaths } from "./config.mjs";
import { runProcess } from "./proc.mjs";
import { modulePath, writeGeneratedSnapshot } from "./project.mjs";

const STAGING_PREFIX = ".studio-validate-";
const STALE_STAGING_AGE = 24 * 60 * 60 * 1000;
const GENERATED_IMPORT = 'import "./generated";';

/** Подсказки к типичным ошибкам компиляции — на понятном языке. */
const HINTS = [
    {
        match: /Property '(\w+)' does not exist on type '.*SpellEffectMechanic.*'/,
        hint: (m) => `Механика «${m[1]}» так не называется. Названия механик в tswow — причастия: STUNNED, ROOTED, SNARED, SILENCED.`,
    },
    {
        match: /Property '(\w+)' does not exist on type '(\w+)'/,
        hint: (m) => `Эффект «${m[2]}» не поддерживает поле «${m[1]}». Выберите другой эффект или уберите это поле.`,
    },
    {
        match: /Cannot find module 'wow\/wotlk'/,
        hint: () =>
            "Не найдены типы tswow. Проверьте, что модуль лежит внутри инсталяции tswow и что в ней выполнена установка (папка node_modules).",
    },
    {
        match: /Argument of type '"(.+?)"' is not assignable/,
        hint: (m) => `Значение «${m[1]}» не подходит для этого поля — выберите его из списка в конструкторе.`,
    },
];

function explain(message) {
    for (const rule of HINTS) {
        const found = rule.match.exec(message);
        if (found) return rule.hint(found);
    }
    return "";
}

/** Ищет ближайший заголовок блока выше по файлу — так понятно, к чему ошибка. */
function locateEntity(file, line) {
    try {
        const lines = readFileSync(file, "utf8").split("\n");
        for (let index = Math.min(line, lines.length) - 1; index >= 0; index--) {
            const match = /^\/\/ ── (.+?) ─+\s*$/.exec(lines[index]);
            if (match) return match[1].trim();
        }
    } catch {
        /* файл мог быть удалён между сборкой и проверкой */
    }
    return "";
}

const ERROR_LINE = /^(.+?)\((\d+),(\d+)\):\s*error\s+(TS\d+):\s*(.+)$/;

function unavailableTypecheck(code, summary) {
    return {
        ok: false,
        skipped: true,
        summary,
        errors: [],
        diagnostics: [normalizeDiagnostic(summary, { severity: "blocker", code, source: "typescript" })],
    };
}

/** Компилирует один подготовленный datascripts-каталог без записи результатов. */
async function typecheckEndpoint(moduleName, endpoint) {
    const paths = installPaths();
    if (!existsSync(join(endpoint, "tsconfig.json"))) {
        return unavailableTypecheck("TYPESCRIPT_CONFIG_MISSING", "В модуле нет datascripts/tsconfig.json — проверка невозможна.");
    }

    const compiler = join(paths.nodeModules, "typescript", "bin", "tsc");
    if (!existsSync(compiler)) {
        return unavailableTypecheck("TYPESCRIPT_COMPILER_MISSING", "В инсталяции tswow не найден компилятор TypeScript (node_modules/typescript).");
    }

    const node = existsSync(paths.node) ? paths.node : process.execPath;
    // emitDeclarationOnly в модулях tswow конфликтует с --noEmit, поэтому снимаем его.
    const result = await runProcess(node, [compiler, "--noEmit", "--emitDeclarationOnly", "false", "--incremental", "false", "-p", "tsconfig.json"], {
        cwd: endpoint,
    });

    const errors = [];
    for (const raw of `${result.stdout}\n${result.stderr}`.split(/\r?\n/)) {
        const match = ERROR_LINE.exec(raw.trim());
        if (!match) continue;
        const [, file, line, column, code, message] = match;
        const absolute = join(endpoint, file);
        errors.push({
            file,
            line: Number(line),
            column: Number(column),
            code,
            message,
            entity: locateEntity(absolute, Number(line)),
            hint: explain(message),
        });
    }

    const ok = result.code === 0 && errors.length === 0;
    const summary = ok
        ? "Код модуля успешно компилируется."
        : `Найдено ошибок: ${errors.length || 1}. Их нужно исправить, иначе сборка модуля в tswow не пройдёт.`;
    const raw = ok ? "" : `${result.stdout}${result.stderr}`.trim().slice(0, 4000);
    const diagnostics = errors.map((error) =>
        normalizeDiagnostic(error, {
            severity: "blocker",
            entity: error.entity ? { kind: "", id: "", label: error.entity } : null,
            path: "",
            source: "typescript",
        }),
    );
    if (!ok && errors.length === 0) {
        diagnostics.push(
            normalizeDiagnostic(raw || summary, {
                severity: "blocker",
                code: "TYPESCRIPT_PROCESS_FAILED",
                source: "typescript",
            }),
        );
    }
    return {
        ok,
        skipped: false,
        summary,
        errors,
        raw,
        diagnostics,
    };
}

/** Компилирует текущие датаскрипты модуля без записи файлов. */
export async function typecheckModule(moduleName) {
    return typecheckEndpoint(moduleName, join(modulePath(moduleName), "datascripts"));
}

/** Старый staging после аварийного завершения скрыт от списка модулей и удаляется позже. */
async function pruneStaleValidationStages(parent) {
    try {
        const now = Date.now();
        for (const name of readdirSync(parent)) {
            if (!name.startsWith(STAGING_PREFIX)) continue;
            const path = join(parent, name);
            if (now - statSync(path).mtimeMs < STALE_STAGING_AGE) continue;
            try {
                await rm(path, { recursive: true, force: true });
            } catch {
                // Чужая/заблокированная папка не должна ломать новую проверку.
            }
        }
    } catch {
        // Даже недоступный каталог для sweep не должен скрывать результат tsc.
    }
}

function shouldCopyToValidationStage(root, path) {
    const local = relative(root, path);
    if (!local) return true;
    const parts = local.split(/[\\/]/);
    if (parts.some((part) => part.startsWith(STAGING_PREFIX))) return false;
    if (parts[0] === "datascripts" && (parts[1] === "generated" || parts[1] === "build")) return false;
    return !local.endsWith(".tsbuildinfo");
}

/** Подключить candidate только внутри staging, не меняя пользовательский entrypoint. */
function ensureStagedEntryPoint(endpoint) {
    const entry = join(endpoint, "datascripts.ts");
    if (!existsSync(entry)) {
        writeFileSync(entry, `${GENERATED_IMPORT}\n`, "utf8");
        return;
    }
    const source = readFileSync(entry, "utf8");
    const generatedImport = /^\s*import\s+(?:(?:[^'";]+?)\s+from\s+)?["']\.\/generated(?:\/index)?["']\s*;?/m;
    if (generatedImport.test(source)) return;
    writeFileSync(entry, `${source.trimEnd()}\n\n${GENERATED_IMPORT}\n`, "utf8");
}

/**
 * Проверить кандидат generated, не подменяя рабочий каталог даже на мгновение.
 * Полный module root копируется во временный sibling настоящего модуля. Та же
 * глубина сохраняет ../shared, extends и project references, а candidate
 * подключается только к копии datascripts.ts. Рабочее дерево остаётся read-only.
 */
export async function typecheckGeneratedModule(moduleName, outputs) {
    const root = modulePath(moduleName);
    const source = join(root, "datascripts");
    if (!existsSync(join(source, "tsconfig.json"))) return typecheckModule(moduleName);

    const modulesRoot = dirname(root);
    await pruneStaleValidationStages(modulesRoot);
    const stagingRoot = await mkdtemp(join(modulesRoot, STAGING_PREFIX));
    const staging = join(stagingRoot, "datascripts");
    let result;
    try {
        // stagingRoot уже создан mkdtemp; копируем его детей по одному, чтобы
        // сам staging остался ровно на той же глубине, что и настоящий модуль.
        for (const name of readdirSync(root)) {
            const from = join(root, name);
            if (!shouldCopyToValidationStage(root, from)) continue;
            await cp(from, join(stagingRoot, name), {
                recursive: true,
                filter: (path) => shouldCopyToValidationStage(root, path),
            });
        }
        writeGeneratedSnapshot(join(staging, "generated"), outputs);
        ensureStagedEntryPoint(staging);
        result = await typecheckEndpoint(moduleName, staging);
    } finally {
        try {
            await rm(stagingRoot, { recursive: true, force: true });
        } catch (error) {
            // Результат tsc важнее ошибки уборки. Папка скрыта из listModules и
            // будет повторно удалена как stale на следующей проверке.
            if (result) {
                result.cleanupWarning = `Не удалось удалить временную папку проверки: ${error.message}`;
                result.diagnostics = normalizeDiagnostics([
                    ...(result.diagnostics ?? []),
                    normalizeDiagnostic(result.cleanupWarning, {
                        severity: "warning",
                        code: "VALIDATION_CLEANUP_FAILED",
                        source: "typescript",
                    }),
                ]);
            }
        }
    }
    return result;
}
