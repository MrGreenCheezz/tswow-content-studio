import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import vm from "node:vm";

const appSource = readFileSync(new URL("../web/app.mjs", import.meta.url), "utf8");
const formsSource = readFileSync(new URL("../web/forms.mjs", import.meta.url), "utf8");
const css = readFileSync(new URL("../web/style.css", import.meta.url), "utf8");

function sourceSection(source, startMarker, endMarker) {
    const start = source.indexOf(startMarker);
    const end = source.indexOf(endMarker, start);
    assert.ok(start >= 0 && end > start, `не найден участок ${startMarker}`);
    return source.slice(start, end);
}

describe("required blockers в форме", () => {
    it("показывает только canonical REQUIRED_FIELD у точного JSON Pointer", () => {
        const helper = sourceSection(formsSource, "function requiredFieldDiagnostic", "/** Связать server diagnostic");
        const requiredFieldDiagnostic = vm.runInNewContext(`(${helper.trim()})`);
        const wanted = { severity: "blocker", code: "REQUIRED_FIELD", path: "/params/spell", message: "Нужно поле" };
        const diagnostics = [
            { ...wanted, severity: "warning" },
            { ...wanted, code: "OTHER" },
            { ...wanted, path: "/params/other" },
            wanted,
        ];
        assert.equal(requiredFieldDiagnostic(diagnostics, "/params/spell"), wanted);
        assert.equal(requiredFieldDiagnostic(diagnostics, "/params/missing"), undefined);
        assert.match(helper, /diagnostic\?\.severity === "blocker"/);
        assert.match(helper, /diagnostic\?\.code === "REQUIRED_FIELD"/);
        assert.match(helper, /diagnostic\?\.path === path/);

        const renderFields = sourceSection(formsSource, "export function renderFields", "/** Таланты списком");
        assert.match(renderFields, /applyFieldDiagnostic\(node, ctx\?\.diagnostics\)/);
        assert.match(formsSource, /class: "field-diagnostic", role: "alert"/);
        assert.match(css, /\.field\.field-required-blocker\s*\{[^}]*border-left:\s*3px solid var\(--bad\)/s);
    });

    it("не теряет diagnostics из 422 preview и обновляет inline без remount формы", () => {
        const preview = sourceSection(appSource, "const schedulePreviewDebounced", "function schedulePreview()");
        assert.match(preview, /canonicalDiagnostics\(error\.payload \?\? \{\}, \{ source: "preview"/);
        assert.match(preview, /diagnostics\.length[\s\S]*PREVIEW_FAILED/);

        const update = sourceSection(appSource, "function updateProblemsUi", "function renderEditor");
        assert.match(update, /applyFieldDiagnostics\(document\.querySelector\("\.editor-pane"\), draftRequiredFieldDiagnostics\(\)\)/);
        const render = sourceSection(appSource, "function render()", "function topbar()");
        assert.match(render, /mount\([\s\S]*applyFieldDiagnostics\(document\.querySelector\("\.editor-pane"\), draftRequiredFieldDiagnostics\(\)\)/);
        const change = sourceSection(appSource, "function onDraftChange", "const scheduleAutosave");
        assert.match(change, /if \(options\.silent\)[\s\S]*applyFieldDiagnostics/);
    });

    it("build и validate останавливаются на известном blocker, но Save не блокируется им", () => {
        const guard = sourceSection(appSource, "function showFirstRequiredFieldBlocker", "const RECIPES");
        assert.match(guard, /state\.problemsOpen = true/);
        assert.match(guard, /focusDiagnosticPath\(first\.path\)/);

        const generate = sourceSection(appSource, "async function generateAll", "async function validateModule");
        const validate = sourceSection(appSource, "async function validateModule", "/** Показать структурированные blockers");
        assert.match(generate, /if \(showFirstRequiredFieldBlocker\(\)\) return;\s*const operation = beginOperation\(\)/);
        assert.match(validate, /if \(showFirstRequiredFieldBlocker\(\)\) return;\s*const operation = beginOperation\(\)/);

        const actions = sourceSection(appSource, "function editorActions", "async function buildAddon");
        assert.match(actions, /dataset: \{ role: "save" \}/);
        assert.doesNotMatch(actions, /REQUIRED_FIELD|draftRequiredFieldDiagnostics|showFirstRequiredFieldBlocker/);
    });
});
