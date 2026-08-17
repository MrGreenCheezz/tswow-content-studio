// Проверка сгенерированного кода: компилируется ли модуль.
//
// Используется компилятор TypeScript из самой инсталяции tswow, поэтому
// проверка идёт против тех же типов, с которыми потом будет собираться модуль.

import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { installPaths } from "./config.mjs";
import { modulePath } from "./project.mjs";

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

function runProcess(command, args, options) {
    return new Promise((resolve) => {
        const child = spawn(command, args, { ...options, windowsHide: true });
        let stdout = "";
        let stderr = "";
        child.stdout?.on("data", (chunk) => {
            stdout += chunk.toString();
        });
        child.stderr?.on("data", (chunk) => {
            stderr += chunk.toString();
        });
        child.on("error", (error) => resolve({ code: -1, stdout, stderr: `${stderr}${error.message}` }));
        child.on("close", (code) => resolve({ code: code ?? -1, stdout, stderr }));
    });
}

const ERROR_LINE = /^(.+?)\((\d+),(\d+)\):\s*error\s+(TS\d+):\s*(.+)$/;

/** Компилирует датаскрипты модуля без записи файлов. */
export async function typecheckModule(moduleName) {
    const paths = installPaths();
    const endpoint = join(modulePath(moduleName), "datascripts");
    if (!existsSync(join(endpoint, "tsconfig.json"))) {
        return {
            ok: false,
            skipped: true,
            summary: "В модуле нет datascripts/tsconfig.json — проверка невозможна.",
            errors: [],
        };
    }

    const compiler = join(paths.nodeModules, "typescript", "bin", "tsc");
    if (!existsSync(compiler)) {
        return {
            ok: false,
            skipped: true,
            summary: "В инсталяции tswow не найден компилятор TypeScript (node_modules/typescript).",
            errors: [],
        };
    }

    const node = existsSync(paths.node) ? paths.node : process.execPath;
    // emitDeclarationOnly в модулях tswow конфликтует с --noEmit, поэтому снимаем его.
    const result = await runProcess(node, [compiler, "--noEmit", "--emitDeclarationOnly", "false", "-p", "tsconfig.json"], {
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
    return {
        ok,
        skipped: false,
        summary: ok
            ? "Код модуля успешно компилируется."
            : `Найдено ошибок: ${errors.length || 1}. Их нужно исправить, иначе сборка модуля в tswow не пройдёт.`,
        errors,
        raw: ok ? "" : `${result.stdout}${result.stderr}`.trim().slice(0, 4000),
    };
}
