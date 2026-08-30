import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import {
    diagnosticCounts,
    diagnosticsFromLegacy,
    normalizeDiagnostic,
    normalizeDiagnostics,
} from "../shared/diagnostics.mjs";

const DIAGNOSTIC_KEYS = ["severity", "code", "message", "entity", "path", "hint", "source"];

function assertCanonical(diagnostic) {
    assert.deepEqual(Object.keys(diagnostic), DIAGNOSTIC_KEYS);
    assert.ok(["blocker", "warning", "info"].includes(diagnostic.severity));
    assert.equal(typeof diagnostic.code, "string");
    assert.equal(typeof diagnostic.message, "string");
    assert.equal(typeof diagnostic.path, "string");
    assert.equal(typeof diagnostic.hint, "string");
    assert.equal(typeof diagnostic.source, "string");
    assert.ok(diagnostic.entity === null || typeof diagnostic.entity === "object");
}

describe("canonical diagnostics contract", () => {
    it("возвращает ровно семь полей и нормализует scalar-значения", () => {
        const input = {
            severity: " ERROR ",
            code: 422,
            message: null,
            entity: { kind: "spell", id: 7, label: "Огненная стрела" },
            path: ["params", "spell/id", "rank~name"],
            hint: undefined,
            source: "preflight",
            internal: "не должно попасть в wire contract",
        };
        const before = structuredClone(input);

        const diagnostic = normalizeDiagnostic(input);

        assert.deepEqual(diagnostic, {
            severity: "blocker",
            code: "422",
            message: "",
            entity: { kind: "spell", id: "7", label: "Огненная стрела" },
            path: "/params/spell~1id/rank~0name",
            hint: "",
            source: "preflight",
        });
        assertCanonical(diagnostic);
        assert.deepEqual(input, before, "normalizer не должен менять producer payload");
    });

    it("сводит legacy severity к blocker/warning/info", () => {
        const cases = new Map([
            ["blocker", "blocker"],
            ["error", "blocker"],
            ["fatal", "blocker"],
            ["warning", "warning"],
            ["warn", "warning"],
            ["info", "info"],
            ["unknown", "info"],
            [null, "info"],
        ]);

        for (const [severity, expected] of cases) {
            assert.equal(normalizeDiagnostic({ severity }).severity, expected, String(severity));
        }
        assert.equal(normalizeDiagnostic({ severity: "unknown" }, { severity: "warn" }).severity, "warning");
    });

    it("оставляет explicit null entity и приводит legacy entity к kind/id/label", () => {
        assert.equal(normalizeDiagnostic({ entity: null, kind: "spell", id: "ignored" }).entity, null);
        assert.deepEqual(normalizeDiagnostic({ kind: "spell", id: 9, entity: "Подпись" }).entity, {
            kind: "spell",
            id: "9",
            label: "Подпись",
        });
        assert.deepEqual(
            normalizeDiagnostic({
                entity: "цель ссылки",
                sourceEntityKind: "quest",
                sourceEntityId: "source/one",
                sourceEntityLabel: "Источник",
            }).entity,
            { kind: "quest", id: "source/one", label: "Источник" },
        );
        assert.equal(normalizeDiagnostic({ entity: { kind: null, id: null, label: null } }).entity, null);
    });

    it("строит JSON Pointer из сегментов с RFC6901 escaping и не добавляет $", () => {
        const fromSegments = normalizeDiagnostic({ path: ["params", "a/b", "x~y", 0] });
        assert.equal(fromSegments.path, "/params/a~1b/x~0y/0");
        assert.equal(fromSegments.path.includes("$"), false);
        assert.equal(normalizeDiagnostic({ path: [] }).path, "");
        assert.equal(normalizeDiagnostic({ path: "/params/spell" }).path, "/params/spell");
    });

    it("нормализует список или одиночное значение, отбрасывая только null/undefined", () => {
        const input = ["строка", 0, false, null, undefined];
        const before = [...input];
        const diagnostics = normalizeDiagnostics(input, { code: "LEGACY", source: "preview" });

        assert.deepEqual(diagnostics.map((item) => item.message), ["строка", "0", "false"]);
        assert.ok(diagnostics.every((item) => item.code === "LEGACY" && item.source === "preview"));
        assert.deepEqual(input, before);
        assert.equal(normalizeDiagnostics({ message: "одна" }).length, 1);
        assert.deepEqual(normalizeDiagnostics(null), []);
    });
});

describe("legacy diagnostics adapter", () => {
    it("сохраняет canonical diagnostics приоритетными и не дублирует legacy поля", () => {
        const envelope = {
            diagnostics: [{ severity: "error", code: "CANONICAL", message: "одна", source: "validate" }],
            errors: [{ code: "LEGACY", message: "не должна дублироваться" }],
            warnings: ["тоже не должна дублироваться"],
        };
        const before = structuredClone(envelope);

        const diagnostics = diagnosticsFromLegacy(envelope);

        assert.equal(diagnostics.length, 1);
        assert.equal(diagnostics[0].code, "CANONICAL");
        assert.equal(diagnostics[0].severity, "blocker");
        assertCanonical(diagnostics[0]);
        assert.deepEqual(envelope, before);
    });

    it("адаптирует errors/warnings/infos/references без потери источника и пути", () => {
        const legacy = {
            errors: [{ code: "BROKEN", message: "битая запись", kind: "spell", id: "bad", entity: "Плохая", path: [] }],
            warnings: ["осторожно"],
            infos: [{ message: "справочно", hint: "подсказка" }],
            references: {
                problems: [{ message: "ссылка не найдена", entity: "цель", sourceEntityKind: "quest", sourceEntityId: "q1", sourceEntityLabel: "Задание", path: ["params", "target/id"] }],
            },
        };
        const before = structuredClone(legacy);

        const diagnostics = diagnosticsFromLegacy(legacy, { source: "preflight" });

        assert.deepEqual(diagnostics.map((item) => item.severity), ["blocker", "warning", "info", "warning"]);
        assert.deepEqual(diagnostics.map((item) => item.code), ["BROKEN", "WARNING", "INFO", "REFERENCE_NOT_FOUND"]);
        assert.equal(diagnostics[0].path, "");
        assert.equal(diagnostics[3].path, "/params/target~1id");
        assert.deepEqual(diagnostics[3].entity, { kind: "quest", id: "q1", label: "Задание" });
        assert.deepEqual(diagnostics.map((item) => item.source), ["preflight", "preflight", "preflight", "references"]);
        diagnostics.forEach(assertCanonical);
        assert.deepEqual(legacy, before);
    });
});

describe("diagnostic counters", () => {
    it("считает canonical и legacy envelope без мутации входа", () => {
        const canonical = [
            { severity: "error", message: "a" },
            { severity: "warning", message: "b" },
            { severity: "warn", message: "c" },
            { severity: "unknown", message: "d" },
        ];
        const canonicalBefore = structuredClone(canonical);
        assert.deepEqual(diagnosticCounts(canonical), { blocker: 1, warning: 2, info: 1, total: 4 });
        assert.deepEqual(canonical, canonicalBefore);

        const legacy = { errors: ["a", "b"], warnings: ["c"], infos: ["d"] };
        const legacyBefore = structuredClone(legacy);
        assert.deepEqual(diagnosticCounts(legacy), { blocker: 2, warning: 1, info: 1, total: 4 });
        assert.deepEqual(legacy, legacyBefore);
        assert.deepEqual(diagnosticCounts(null), { blocker: 0, warning: 0, info: 0, total: 0 });
    });
});
