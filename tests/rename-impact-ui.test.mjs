import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import vm from "node:vm";

const appSource = readFileSync(new URL("../web/app.mjs", import.meta.url), "utf8");
const apiSource = readFileSync(new URL("../web/api.mjs", import.meta.url), "utf8");
const uiSource = readFileSync(new URL("../web/ui.mjs", import.meta.url), "utf8");
const styleSource = readFileSync(new URL("../web/style.css", import.meta.url), "utf8");

function sourceSection(startMarker, endMarker) {
    const start = appSource.indexOf(startMarker);
    const end = appSource.indexOf(endMarker, start);
    assert.ok(start >= 0 && end > start, `не найден участок ${startMarker}`);
    return appSource.slice(start, end);
}

const adapterSource = sourceSection("function referencePointer", "function referenceValueId");
const adapters = vm.runInNewContext(`(() => { ${adapterSource}; return { normalizeImpactReference, normalizeWhereUsed, normalizeRenameImpact }; })()`);

describe("Where Used и подтверждение rename в UI", () => {
    it("API использует отдельные read-only preview/where-used и token commit с полным draft", () => {
        assert.match(apiSource, /whereUsed:[\s\S]*request\("GET",[\s\S]*\/where-used`\)/);
        assert.match(apiSource, /previewEntityRename:[\s\S]*\{ newId, entity \}[\s\S]*\/rename\/preview`[\s\S]*\{ newId, entity \}/);
        assert.match(apiSource, /renameEntity:[\s\S]*\{ newId, token, entity \}[\s\S]*\/rename`[\s\S]*\{ newId, token, entity \}/);
    });

    it("адаптер принимает canonical source/pointer/path/before/after и legacy entity alias", () => {
        const canonical = adapters.normalizeImpactReference({
            op: "rewrite-ref",
            source: { kind: "spell", id: "caster", label: "Caster" },
            target: { kind: "spell", id: "old-id" },
            path: ["params", "linked/spell"],
            pointer: "/params/linked~1spell",
            before: { local: true, id: "old-id" },
            after: { local: true, id: "new-id" },
        });
        assert.equal(canonical.source.id, "caster");
        assert.equal(canonical.pointer, "/params/linked~1spell");
        assert.deepEqual([...canonical.path], ["params", "linked/spell"]);
        assert.equal(canonical.before.id, "old-id");
        assert.equal(canonical.after.id, "new-id");

        const legacy = adapters.normalizeWhereUsed({
            target: { kind: "spell", id: "old-id", label: "Old" },
            references: [{ entity: { kind: "item", id: "source", label: "Source" }, path: ["params", "spell"] }],
            totals: { references: 1, entities: 1 },
        });
        assert.equal(legacy.references[0].source.id, "source");
        assert.equal(legacy.references[0].pointer, "/params/spell");
        assert.equal(legacy.totals.references, 1);
    });

    it("rename parser сохраняет opaque token, addon impact и canonical rows", () => {
        const impact = adapters.normalizeRenameImpact({
            token: "opaque-plan-token",
            from: { kind: "addon", id: "old" },
            to: { kind: "addon", id: "new" },
            references: [{ source: { kind: "spell", id: "source" }, pointer: "/params/addon" }],
            addonLogic: { from: "old.logic.ts", to: "new.logic.ts", retargeted: true },
            totals: { references: 1, entities: 1, history: 1, addonLogic: 1, files: 4 },
        });
        assert.equal(impact.token, "opaque-plan-token");
        assert.equal(impact.references[0].pointer, "/params/addon");
        assert.equal(impact.addonLogic.retargeted, true);
        assert.equal(impact.totals.files, 4);
        assert.equal(adapters.normalizeRenameImpact({ references: null }).references.length, 0);
    });

    it("обычный Save не отправляет previousId, а rename preview и commit используют один frozen snapshot", () => {
        const persist = sourceSection("async function persistDraft", "async function saveDraft");
        assert.match(persist, /delete draftSnapshot\.previousId/);
        assert.match(persist, /const snapshot = freezeSnapshot\(draftSnapshot\)/);
        assert.match(persist, /savedId && savedId !== snapshot\.id/);
        assert.match(persist, /previewEntityRename\([\s\S]*\{ newId: snapshot\.id, entity: snapshot \}\)/);
        assert.match(persist, /if \(!impact\) return null/);
        assert.match(persist, /renameEntity\([\s\S]*token: impact\.token,[\s\S]*entity: snapshot/);
        assert.match(persist, /else \{\s*response = await api\.saveEntity\(moduleName, snapshot\)/);
        assert.ok(persist.indexOf("previewEntityRename") < persist.indexOf("confirmRenameImpact"));
        assert.ok(persist.indexOf("if (!impact) return null") < persist.indexOf("api.renameEntity"));
        assert.doesNotMatch(persist, /api\.saveEntity\([^\n]*previousId/);
    });

    it("impact показывается Studio modal со всеми refs, addon logic и явной отменой", () => {
        const dialog = sourceSection("async function confirmRenameImpact", "/**\n * Запись черновика");
        assert.match(dialog, /await modal\(/);
        assert.doesNotMatch(dialog, /confirmDialog|window\.confirm/);
        assert.match(dialog, /impact\.references\.map\(\(reference\) => impactReferenceRow\(reference\)\)/);
        assert.match(dialog, /impact\.addonLogic/);
        assert.match(dialog, /close\("cancel"\)/);
        assert.match(dialog, /answer === "rename" \? impact : null/);
        assert.match(dialog, /Отмена не изменит ни один файл/);
    });

    it("Where Used доступен из меню и остаётся read-only", () => {
        assert.match(appSource, /label: "Где используется…", onClick: openWhereUsed/);
        const whereUsed = sourceSection("async function openWhereUsed", "/** Строка списка «кто ссылается»");
        assert.match(whereUsed, /api\.whereUsed\(moduleName, kind, savedId\)/);
        assert.match(whereUsed, /impactReferenceRow\(reference, close\)/);
        assert.match(whereUsed, /На эту запись никто не ссылается/);
        assert.doesNotMatch(whereUsed, /api\.(?:saveEntity|renameEntity|deleteEntity|copyEntity|importModule)\(/);
    });

    it("modal остаётся в viewport и управляет фокусом с клавиатуры", () => {
        assert.match(styleSource, /\.modal\s*\{[\s\S]*?max-width:\s*calc\(100vw\s*-\s*48px\)/);
        assert.match(styleSource, /\.modal footer\s*\{[^}]*flex-wrap:\s*wrap/);
        assert.match(uiSource, /role:\s*"dialog"/);
        assert.match(uiSource, /"aria-modal":\s*"true"/);
        assert.match(uiSource, /"aria-labelledby":\s*titleId/);
        assert.match(uiSource, /event\.key !== "Tab"/);
        assert.match(uiSource, /previousFocus\?\.isConnected/);
    });
});
