// Единый сериализуемый формат проблем Studio. Модуль не зависит от DOM и Node,
// поэтому один и тот же контракт используют сервер и интерфейс.

const SEVERITY = new Map([
    ["blocker", "blocker"],
    ["error", "blocker"],
    ["fatal", "blocker"],
    ["warning", "warning"],
    ["warn", "warning"],
    ["info", "info"],
]);

function severityOf(value, fallback = "info") {
    return SEVERITY.get(String(value ?? "").trim().toLowerCase()) ?? SEVERITY.get(String(fallback ?? "").trim().toLowerCase()) ?? "info";
}

function textOf(value, fallback = "") {
    if (value === undefined || value === null) return String(fallback ?? "");
    return String(value);
}

function pointerSegment(value) {
    return String(value).replace(/~/g, "~0").replace(/\//g, "~1");
}

function pathOf(value, fallback = "") {
    const path = value === undefined || value === null ? fallback : value;
    if (Array.isArray(path)) return path.length ? `/${path.map(pointerSegment).join("/")}` : "";
    return textOf(path);
}

function entityOf(input, defaults) {
    const hasDiagnosticEntity = input && Object.hasOwn(input, "diagnosticEntity");
    const hasSourceEntity = input && Object.hasOwn(input, "sourceEntity");
    const hasEntity = input && Object.hasOwn(input, "entity");
    const explicit = hasDiagnosticEntity ? input.diagnosticEntity : hasSourceEntity ? input.sourceEntity : undefined;
    const value = hasDiagnosticEntity || hasSourceEntity ? explicit : hasEntity ? input.entity : defaults?.entity ?? null;
    if (value === null) return null;

    // Старые preflight-ошибки держали kind/id рядом, а в entity — только подпись.
    // References, наоборот, держат kind/id цели, поэтому для них приоритетны
    // отдельные sourceEntityKind/sourceEntityId.
    const kind = textOf(input?.sourceEntityKind ?? (typeof value === "object" ? value.kind : undefined) ?? input?.kind ?? defaults?.kind);
    const id = textOf(input?.sourceEntityId ?? (typeof value === "object" ? value.id : undefined) ?? input?.id ?? defaults?.id);
    const label = textOf(
        input?.sourceEntityLabel ??
            (typeof value === "object" ? value.label : value) ??
            (typeof defaults?.entity === "object" ? defaults.entity.label : defaults?.label),
    );
    if (!kind && !id && !label) return null;
    return { kind, id, label };
}

/** Привести одну строку/старый объект к canonical Diagnostic. */
export function normalizeDiagnostic(value, defaults = {}) {
    const input = value && typeof value === "object" && !Array.isArray(value) ? value : { message: value };
    return {
        severity: severityOf(input.severity, defaults.severity),
        code: textOf(input.code, defaults.code || "UNKNOWN"),
        message: textOf(input.message, defaults.message),
        entity: entityOf(input, defaults),
        path: pathOf(input.path, defaults.path),
        hint: textOf(input.hint, defaults.hint),
        source: textOf(input.source, defaults.source),
    };
}

/** Привести список к canonical Diagnostic[], отбрасывая только null/undefined. */
export function normalizeDiagnostics(values, defaults = {}) {
    const list = Array.isArray(values) ? values : values === undefined || values === null ? [] : [values];
    return list.filter((value) => value !== undefined && value !== null).map((value) => normalizeDiagnostic(value, defaults));
}

/**
 * Мост для старых ответов `{errors, warnings, references}`. Если producer уже
 * прислал `diagnostics`, они имеют приоритет: legacy-поля не дублируются.
 */
export function diagnosticsFromLegacy(legacy, defaults = {}) {
    if (legacy === undefined || legacy === null) return [];
    if (typeof legacy === "string" || Array.isArray(legacy)) return normalizeDiagnostics(legacy, defaults);
    if (typeof legacy !== "object") return normalizeDiagnostics(legacy, defaults);
    if (Array.isArray(legacy.diagnostics)) return normalizeDiagnostics(legacy.diagnostics, defaults);

    const isEnvelope = Object.hasOwn(legacy, "errors") || Object.hasOwn(legacy, "warnings") || Object.hasOwn(legacy, "references") || Object.hasOwn(legacy, "infos");
    if (!isEnvelope) return [normalizeDiagnostic(legacy, defaults)];

    const diagnostics = [
        ...normalizeDiagnostics(legacy.errors, { ...defaults, severity: "blocker", code: defaults.errorCode || defaults.code || "ERROR" }),
        ...normalizeDiagnostics(legacy.warnings, { ...defaults, severity: "warning", code: defaults.warningCode || defaults.code || "WARNING" }),
        ...normalizeDiagnostics(legacy.infos, { ...defaults, severity: "info", code: defaults.infoCode || defaults.code || "INFO" }),
    ];
    const references = legacy.references;
    if (references && typeof references === "object") {
        if (Array.isArray(references.diagnostics)) diagnostics.push(...normalizeDiagnostics(references.diagnostics, { ...defaults, source: "references" }));
        else {
            diagnostics.push(
                ...normalizeDiagnostics(references.problems, {
                    ...defaults,
                    severity: "warning",
                    code: "REFERENCE_NOT_FOUND",
                    source: "references",
                }),
            );
        }
    }
    return diagnostics;
}

/** Счётчики для постоянной кнопки Problems Center. */
export function diagnosticCounts(values) {
    const counts = { blocker: 0, warning: 0, info: 0, total: 0 };
    const diagnostics = values && typeof values === "object" && !Array.isArray(values) ? diagnosticsFromLegacy(values) : normalizeDiagnostics(values);
    for (const diagnostic of diagnostics) {
        counts[diagnostic.severity] += 1;
        counts.total += 1;
    }
    return counts;
}
