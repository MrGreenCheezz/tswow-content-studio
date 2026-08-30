// Регрессии асинхронного состояния студии проверяются без запуска браузерного boot().

import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../web/app.mjs", import.meta.url), "utf8");

function sourceSection(startMarker, endMarker) {
    const start = source.indexOf(startMarker);
    const end = source.indexOf(endMarker, start);
    assert.ok(start >= 0 && end > start, `не найден участок ${startMarker}`);
    return source.slice(start, end);
}

describe("асинхронное состояние редактора", () => {
    it("operation lock не допускает второй action и не освобождается чужим token", () => {
        const start = source.indexOf("function createOperationLock");
        const end = source.indexOf("\n}\n\nconst operationLock", start) + 2;
        assert.ok(start >= 0 && end > start, "operation lock должен существовать");
        const createOperationLock = vm.runInNewContext(`(${source.slice(start, end)})`);
        const lock = createOperationLock();
        const first = lock.begin();
        assert.ok(first !== null);
        assert.equal(lock.begin(), null, "параллельный action должен быть отклонён");
        assert.equal(lock.isCurrent(first), true);
        assert.equal(lock.end(first + 1), false, "чужой token не должен освобождать lock");
        assert.equal(lock.isCurrent(first), true);
        assert.equal(lock.end(first), true);
        assert.equal(lock.begin() !== null, true, "после завершения следующий action разрешён");
    });

    it("старый preview-ответ отбрасывается по sequence и module/kind/id snapshot", () => {
        const start = source.indexOf("function previewRequestIsCurrent");
        const end = source.indexOf("\n}\n\nlet previewRequestSequence", start) + 2;
        assert.ok(start >= 0 && end > start, "preview snapshot helper должен существовать");
        const previewRequestIsCurrent = vm.runInNewContext(`(${source.slice(start, end)})`);
        const snapshot = { module: "alpha", kind: "spell", id: "fire-arrow" };

        assert.equal(previewRequestIsCurrent(4, snapshot, 4, { ...snapshot }), true);
        assert.equal(previewRequestIsCurrent(4, snapshot, 5, { ...snapshot }), false, "старый sequence не должен применяться");
        assert.equal(previewRequestIsCurrent(4, snapshot, 4, { ...snapshot, module: "beta" }), false);
        assert.equal(previewRequestIsCurrent(4, snapshot, 4, { ...snapshot, kind: "item" }), false);
        assert.equal(previewRequestIsCurrent(4, snapshot, 4, { ...snapshot, id: "ice-arrow" }), false);
    });

    it("изменение черновика инвалидирует validation и render принимает только текущую revision", () => {
        assert.match(source, /draftRevision:\s*0/);
        assert.match(source, /validatedRevision:\s*null/);
        assert.match(
            source,
            /function invalidateValidation\(\)\s*\{\s*state\.draftRevision \+= 1;\s*state\.validation = null;\s*state\.validatedRevision = null;/s,
        );
        const draftChange = sourceSection("function onDraftChange", "const scheduleAutosave");
        assert.match(draftChange, /invalidateValidation\(\)/);
        const idChange = sourceSection('idInput.addEventListener("input"', 'if (state.draft.kind === "generic")');
        assert.match(idChange, /invalidateValidation\(\)/);
        assert.match(source, /state\.validation = \{ \.\.\.result, revision \}/);
        assert.match(source, /state\.validatedRevision === state\.draftRevision/);
        assert.match(source, /const generationRevision = state\.draftRevision;[\s\S]*showGenerationFailure\(error, generationRevision\)/);
        assert.match(source, /const validationRevision = state\.draftRevision;[\s\S]*showGenerationFailure\(error, validationRevision\)/);
        assert.match(source, /const generationModule = state\.module;[\s\S]*api\.generate\(generationModule\)/);
        assert.match(source, /state\.module !== generationModule \|\| state\.draftRevision !== generationRevision/);
        assert.match(source, /const validationModule = state\.module;[\s\S]*api\.validate\(validationModule\)/);
        assert.match(source, /state\.module !== validationModule \|\| state\.draftRevision !== validationRevision/);
        const failure = sourceSection("function showGenerationFailure", "// ── Экспорт");
        assert.match(failure, /if \(!recordValidation\([\s\S]*revision\)\) return true;[\s\S]*toast\(error\.message, "bad"\)/);
    });

    it("preview проверяет последнюю sequence до записи успеха и ошибки", () => {
        const preview = sourceSection("const schedulePreviewDebounced", "function updatePreviewPane");
        assert.match(preview, /const snapshot = \{ module: state\.module, kind: state\.draft\.kind, id: state\.draft\.id \}/);
        assert.match(preview, /if \(!isCurrent\(\)\) return;/g);
        assert.match(preview, /schedulePreviewDebounced\(\+\+previewRequestSequence\)/);
    });

    it("persistDraft отправляет глубокий snapshot и не принимает устаревший ответ", () => {
        const persist = sourceSection("async function persistDraft", "async function saveDraft");
        assert.match(persist, /const moduleName = state\.module/);
        assert.match(persist, /const revision = state\.draftRevision/);
        assert.match(persist, /const draftSnapshot = JSON\.parse\(JSON\.stringify\(state\.draft\)\)/);
        assert.match(persist, /const snapshot = freezeSnapshot\(draftSnapshot\)/);
        assert.match(persist, /api\.saveEntity\(moduleName, snapshot\)/);
        assert.match(persist, /if \(!draftContextIsCurrent\(moduleName, revision\)\) return null;/g);
        assert.match(persist, /if \(!\(await reloadEntities\(moduleName, revision\)\)\) return null;/);
        assert.match(persist, /clearLocal\(moduleName\)/);
    });

    it("entity reload использует request sequence и module/revision guard", () => {
        assert.match(source, /let entityReloadSequence = 0/);
        const reload = sourceSection("async function reloadEntities", "// ── Общая отрисовка");
        assert.match(reload, /const requestSequence = \+\+entityReloadSequence/);
        assert.match(reload, /api\.entities\(moduleName\)/);
        assert.match(reload, /requestSequence !== entityReloadSequence/);
        assert.match(reload, /reloadEntities\(moduleName = state\.module, revision = state\.draftRevision\)/);
        assert.match(reload, /draftContextIsCurrent\(moduleName, revision\)/);
    });
});
