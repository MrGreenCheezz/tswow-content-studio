// Регрессии навигации: отмена перехода не должна менять выбранный модуль или draft.
//
// app.mjs строит DOM прямо в браузере и при импорте сразу запускает boot(), поэтому
// чистый coordinator извлекается для поведенческой проверки, а переходы проверяются
// узкими контрактами исходника без браузерных зависимостей.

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

describe("навигация с несохранённым черновиком", () => {
    it("coordinator при cancel вызывает rerender, а при разрешении пропускает переход", async () => {
        const start = source.indexOf("async function guardDraftNavigation");
        const end = source.indexOf("\n}\n\n/**", start) + 2;
        assert.ok(start >= 0 && end > start, "единый navigation coordinator должен существовать");
        const guardDraftNavigation = vm.runInNewContext(`(${source.slice(start, end)})`);
        let rerenders = 0;

        assert.equal(await guardDraftNavigation(async () => false, () => rerenders++), false);
        assert.equal(rerenders, 1, "cancel обязан восстановить DOM/select");
        assert.equal(await guardDraftNavigation(async () => true, () => rerenders++), true);
        assert.equal(rerenders, 1, "разрешённый переход не должен перерисовывать лишний раз");
    });

    it("все переходы и действия-замены используют coordinator, а не прямой leaveDraft", () => {
        assert.equal((source.match(/await leaveDraft\(\)/g) ?? []).length, 0, "переходы не должны обходить coordinator");
        assert.match(source, /async function guardDraftNavigation\(leave = leaveDraft, rerender = render\)/);

        for (const marker of [
            "async function selectModule",
            "async function showAllModules",
            "async function startNew",
            "async function openEntity",
            "async function openHistory",
            "async function switchLanguage",
        ]) {
            const start = source.indexOf(marker);
            const next = source.indexOf("\nasync function ", start + marker.length);
            const section = source.slice(start, next < 0 ? source.length : next);
            assert.match(section, /guardDraftNavigation\(\)/, `${marker} должен пройти через coordinator`);
        }

        const topbar = sourceSection("function topbar()", "/**\n * Полоса");
        assert.match(topbar, /onClick:\s*showAllModules/);
        assert.doesNotMatch(topbar, /state\.module\s*=\s*""/);
    });

    it("cancel в picker/history не требует save/drop и не очищает pending draft", () => {
        const importGame = sourceSection("async function importFromGame", "/**\n * Подпись записи");
        assert.ok(importGame.indexOf("if (!picked) return;") < importGame.indexOf("guardDraftNavigation"));

        const restore = sourceSection("function restoreBanner", "async function openEntity");
        assert.ok(restore.indexOf("guardDraftNavigation") < restore.indexOf("state.pendingDraft = null"));

        const history = sourceSection("async function openHistory", "// ── Памятка");
        assert.ok(history.indexOf("if (!picked) return;") < history.indexOf("guardDraftNavigation"));
    });

    it("drop очищает draft только после подтверждённого решения", () => {
        const leaveDraft = sourceSection("async function leaveDraft", "async function guardDraftNavigation");
        assert.ok(leaveDraft.indexOf("answer === \"cancel\"") < leaveDraft.indexOf("state.draft = null"));
        assert.ok(leaveDraft.indexOf("clearLocal(state.module)") < leaveDraft.indexOf("state.draft = null"));
        assert.match(leaveDraft, /state\.draft = null;[\s\S]*state\.preview = \{ code: "", warnings: \[\] \};[\s\S]*render\(\);/);
        assert.doesNotMatch(sourceSection("async function duplicateDraft", "function dependentRow"), /guardDraftNavigation\(\)/);
    });

    it("импорт модуля guard-ится непосредственно перед записью", () => {
        const kits = sourceSection("async function openKits", "/** Взять запись игры");
        assert.doesNotMatch(kits, /guardDraftNavigation\(\)/, "kit не заменяет открытый draft");

        const importModule = sourceSection("async function exportImportMenu", "async function copyToModule");
        assert.ok(importModule.indexOf("const payload = JSON.parse") < importModule.indexOf("guardDraftNavigation"));
        assert.ok(importModule.indexOf("guardDraftNavigation") < importModule.indexOf("api.importModule"));
        assert.match(importModule, /const transferModule = state\.module/);
        assert.match(importModule, /state\.module !== transferModule/);
        assert.match(importModule, /invalidateValidation\(\)/);
    });

    it("асинхронные import/history не применяют ответ к изменившемуся контексту", () => {
        const importGame = sourceSection("async function importFromGame", "/**\n * Подпись записи");
        assert.match(importGame, /const importStartRevision = state\.draftRevision/);
        assert.match(importGame, /state\.module !== importModule \|\| state\.draftRevision !== importStartRevision/);
        assert.match(importGame, /api\.importEntity\([\s\S]*if \(!draftContextIsCurrent\(importModule, importRevision\)\) return;/);

        const history = sourceSection("async function openHistory", "// ── Памятка");
        assert.match(history, /const historyRevision = state\.draftRevision/);
        assert.match(history, /draftContextIsCurrent\(historyModule, historyRevision, historyKind, historyId\)/);
        assert.match(history, /api\.historyVersion\([\s\S]*if \(!draftContextIsCurrent\(historyModule, applyRevision\)\) return;/);
        assert.match(history, /state\.draft = \{ \.\.\.entity, id: historyId \}/);
        assert.match(history, /invalidateValidation\(\)/);
    });

    it("kit/delete/copy меняют module validation revision, а generation проверяет reload после await", () => {
        const kits = sourceSection("async function openKits", "/** Взять запись игры");
        assert.match(kits, /invalidateValidation\(\)/);
        const deletion = sourceSection("async function removeEntity", "async function deleteDraft");
        assert.match(deletion, /invalidateValidation\(\)/);
        assert.match(deletion, /state\.preview = \{ code: "", warnings: \[\] \}/);
        const copy = sourceSection("async function copyToModule", "function copySourceId");
        assert.match(copy, /targetModule === state\.module[\s\S]*invalidateValidation\(\)/);
        const generation = sourceSection("async function generateAll", "async function validateModule");
        assert.match(generation, /await reloadEntities\(generationModule, generationRevision\)/);
        assert.match(generation, /draftContextIsCurrent\(generationModule, generationRevision\)/);
        assert.match(generation, /await showNextSteps\(result, generationModule, generationRevision\)/);
    });

    it("долгие actions блокируют повторный запуск и навигацию", () => {
        assert.match(source, /function beginOperation\(\)[\s\S]*operationLock\.begin\(\)[\s\S]*state\.busy = true/);
        const topbar = sourceSection("function topbar()", "/**\n * Полоса");
        assert.match(topbar, /class: "topbar-module",\s*disabled: state\.busy/);
        assert.match(topbar, /topbar-all", disabled: state\.busy/);
        assert.match(topbar, /topbar-transfer", disabled: state\.busy/);
    });

    it("удаление использует собственное подтверждение, Settings guard-ится перед reload", () => {
        const deletion = sourceSection("async function deleteDraft", "// ── Предпросмотр");
        assert.doesNotMatch(deletion, /guardDraftNavigation\(\)/);
        assert.match(deletion, /if \(!ok\) return;/);
        assert.match(deletion, /if \(answer !== "force"\) return;/);

        const settings = sourceSection("async function openSettings", "// Горячие клавиши");
        assert.match(settings, /const installPathChanged =/);
        assert.match(settings, /const reloadRequired = installPathChanged \|\| languageChanged \|\| localesChanged;/);
        assert.match(settings, /reloadRequired && !\(await guardDraftNavigation\(\)\)/);
        assert.match(settings, /if \(reloadRequired\) \{\s*location\.reload\(\);/);
        assert.ok(settings.indexOf("saved !== true") < settings.indexOf("guardDraftNavigation"));
    });
});
