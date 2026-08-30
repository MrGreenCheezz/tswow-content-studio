// Problems Center зависит от DOM и browser boot(), поэтому поведение чистых
// helpers исполняется через vm, а wiring формы/панели проверяется по исходнику.

import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import vm from "node:vm";

const appSource = readFileSync(new URL("../web/app.mjs", import.meta.url), "utf8");
const formsSource = readFileSync(new URL("../web/forms.mjs", import.meta.url), "utf8");
const genericSource = readFileSync(new URL("../web/generic.mjs", import.meta.url), "utf8");
const css = readFileSync(new URL("../web/style.css", import.meta.url), "utf8");

function sourceSection(source, startMarker, endMarker) {
    const start = source.indexOf(startMarker);
    const end = source.indexOf(endMarker, start);
    assert.ok(start >= 0 && end > start, `не найден участок ${startMarker}`);
    return source.slice(start, end);
}

function evaluateFunction(source, startMarker, endMarker) {
    const section = sourceSection(source, startMarker, endMarker).trim();
    return vm.runInNewContext(`(${section})`);
}

describe("постоянный Problems Center", () => {
    it("кнопка всегда присутствует в module topbar и показывает три counters", () => {
        const topbar = sourceSection(appSource, "function topbar()", "const PROBLEM_SEVERITY");
        const button = sourceSection(appSource, "function renderProblemsButton", "function renderProblemsCenter");

        assert.match(topbar, /state\.module[\s\S]*renderProblemsButton\(\)/);
        assert.match(button, /diagnosticCounts\(visibleDiagnostics\(\)\)/);
        assert.match(button, /\["blocker", "warning", "info"\]\.map/);
        assert.match(button, /class: `problem-counter \$\{severity\}`/);
        assert.doesNotMatch(button, /if\s*\(counts\.total/);
    });

    it("дедупликация различает diagnostics с разными codes", () => {
        const key = evaluateFunction(appSource, "function diagnosticKey", "/** Preview and module validation");
        const base = { severity: "warning", message: "Одинаковый текст", entity: null, path: "" };
        assert.notEqual(key({ ...base, code: "FIRST" }), key({ ...base, code: "SECOND" }));
    });

    it("панель — sibling preview, а закрытие preview не очищает список diagnostics", () => {
        const render = sourceSection(appSource, "function render()", "function topbar()");
        assert.match(
            render,
            /h\("section",\s*\{ class: "preview-pane" \},\s*renderPreview\(\)\),\s*renderProblemsCenter\(\)/s,
        );

        const preview = sourceSection(appSource, "function renderPreview", "async function generateAll");
        assert.match(preview, /state\.showPreviewOnNarrow = false;\s*render\(\);/);
        assert.doesNotMatch(preview, /state\.diagnostics\s*=/);
        assert.doesNotMatch(preview, /renderProblemsCenter\(/);
    });

    it("открытие сохранённой записи сохраняет module diagnostics, а правка очищает их", () => {
        const invalidateSource = sourceSection(appSource, "function invalidateValidation", "/** Сохранить проверку").trim();
        const makeInvalidate = vm.runInNewContext(`(state) => { ${invalidateSource}; return invalidateValidation; }`);
        const state = {
            draftRevision: 4,
            validation: { ok: false },
            validatedRevision: 4,
            preview: { diagnostics: [{ code: "PREVIEW" }] },
            diagnostics: [{ code: "MODULE" }],
        };
        const invalidateValidation = makeInvalidate(state);

        invalidateValidation({ clearDiagnostics: false });
        assert.deepEqual(state.diagnostics, [{ code: "MODULE" }]);
        assert.equal(state.preview.diagnostics.length, 0);
        assert.equal(state.validation, null);
        assert.equal(state.validatedRevision, null);

        state.diagnostics = [{ code: "MODULE" }];
        invalidateValidation();
        assert.equal(state.diagnostics.length, 0);

        const open = sourceSection(appSource, "async function openEntity", "/** JSON Pointer");
        assert.match(open, /function activateEntity\(entity\)[\s\S]*invalidateValidation\(\{ clearDiagnostics: false \}\)/);
        const edit = sourceSection(appSource, "function onDraftChange", "const scheduleAutosave");
        assert.match(edit, /invalidateValidation\(\)/);
    });
});

describe("переход к diagnostic path", () => {
    const helpersSource = sourceSection(appSource, "function diagnosticPathSegments", "function focusDiagnosticPath");
    const helpers = vm.runInNewContext(
        `(() => { ${helpersSource}; return { diagnosticPathSegments, findDiagnosticPath }; })()`,
        { document: { querySelector: () => null } },
    );

    it("декодирует RFC6901 и безопасно возвращает null для unknown/invalid path", () => {
        assert.deepEqual([...helpers.diagnosticPathSegments("/params/a~1b/x~0y")], ["params", "a/b", "x~y"]);
        assert.deepEqual([...helpers.diagnosticPathSegments("")], []);
        assert.equal(helpers.diagnosticPathSegments("$.params.spell"), null);
        assert.equal(helpers.diagnosticPathSegments(null), null);

        const exact = { dataset: { diagnosticPath: "/params/spell" } };
        const similarlyNamed = { dataset: { diagnosticPath: "/params/spellbook" } };
        const escaped = { dataset: { diagnosticPath: "/params/a~1b" } };
        const scope = { querySelectorAll: () => [exact, similarlyNamed, escaped] };

        assert.equal(helpers.findDiagnosticPath("/params/spell", scope), exact);
        assert.equal(helpers.findDiagnosticPath("/params/spell/value", scope), exact, "разрешён ближайший segment-prefix");
        assert.equal(helpers.findDiagnosticPath("/params/spellbook/value", scope), similarlyNamed, "/spell не должен совпасть с /spellbook");
        assert.equal(helpers.findDiagnosticPath("/params/a~1b/value", scope), escaped);
        assert.doesNotThrow(() => helpers.findDiagnosticPath("/params/unknown", scope));
        assert.equal(helpers.findDiagnosticPath("/params/unknown", scope), null);
        assert.equal(helpers.findDiagnosticPath("not-a-pointer", scope), null);
        assert.equal(helpers.findDiagnosticPath("/params/spell", null), null);
    });

    it("не использует текущий draft как fallback для module-level diagnostic", () => {
        const open = sourceSection(appSource, "async function openDiagnostic", "/**\n * Правка черновика");
        assert.match(open, /if \(!ref\?\.kind[^}]+нет записи, которую можно открыть/s);
        assert.doesNotMatch(open, /!target && !state\.draft/);
    });
});

describe("field markers и drawer CSS", () => {
    it("renderFields строит JSON Pointer markers с RFC6901 escaping", () => {
        const diagnosticPointer = evaluateFunction(formsSource, "function diagnosticPointer", "export function renderFields");
        assert.equal(diagnosticPointer("/params", "spell"), "/params/spell");
        assert.equal(diagnosticPointer("/params", "spell/id~rank"), "/params/spell~1id~0rank");

        const renderFields = sourceSection(formsSource, "export function renderFields", "/** Таланты списком");
        assert.match(renderFields, /node\.dataset\.diagnosticPath = diagnosticPointer\(prefix, field\.name\)/);
        assert.match(appSource, /renderFields\([\s\S]*state\.draft\.params,[\s\S]*"\/params"/);
    });

    it("generic editor сохраняет dotted key одним pointer-сегментом и размечает вложенные строки", () => {
        const diagnosticPath = evaluateFunction(genericSource, "function diagnosticPath", "/** Ключ enum-значения");
        assert.equal(diagnosticPath("values", "Spell.Name"), "/params/values/Spell.Name");
        assert.equal(diagnosticPath("lists", "Effect/A~B"), "/params/lists/Effect~1A~0B");

        assert.match(genericSource, /dataset: \{ diagnosticPath: diagnosticPath\("values", path\) \}/);
        assert.match(genericSource, /dataset: \{ diagnosticPath: diagnosticPath\("lists", path\) \}/);
        assert.match(genericSource, /diagnosticPath: `\$\{listPath\}\/\$\{index\}`/);
    });

    it("severity визуально различимы и при <=1024px панель становится bottom drawer", () => {
        for (const severity of ["blocker", "warning", "info"]) {
            assert.match(css, new RegExp(`\\.problem-counter\\.${severity}, \\.problem-row\\.${severity}\\s*\\{[^}]*--problem-color:`));
        }
        assert.match(css, /\.diagnostic-target\s*\{[^}]*box-shadow:/s);

        const breakpoint = sourceSection(css, "@media (max-width: 1024px)", "@media (prefers-reduced-motion");
        assert.match(breakpoint, /\.problems-layer\s*\{[^}]*position:\s*fixed;[^}]*pointer-events:\s*auto;/s);
        assert.match(breakpoint, /\.problems-center\s*\{[^}]*inset:\s*auto 0 0;[^}]*width:\s*100%;[^}]*min-width:\s*0;[^}]*max-height:\s*min\(72vh,\s*640px\);/s);
    });
});
