// Универсальный редактор записи любого реестра — форма строится по описанию,
// которое сервер извлёк из типов tswow.

import { fieldLabel } from "/shared/field-labels.ru.mjs";
import { pickDatabaseEntry, pickSpell, refBadge } from "./pickers.mjs";
import { h } from "./ui.mjs";

const REF_KIND = { Spell: "spell", ItemTemplate: "item", CreatureTemplate: "creature", GameObjectTemplate: "gameobject", Title: "title", Faction: "faction", Achievement: "achievement", SkillLine: "skill" };
const REF_PICKERS = {
    Spell: "spell",
    ItemTemplate: "item",
    CreatureTemplate: "creature",
    GameObjectTemplate: "gameobject",
};

/** Поля generic хранят dotted key одним значением; для JSON Pointer это один сегмент. */
function diagnosticPath(bucket, key) {
    const segment = String(key ?? "").replace(/~/g, "~0").replace(/\//g, "~1");
    return `/params/${bucket}/${segment}`;
}

/** Ключ enum-значения → подпись (если справочник знает перевод). */
function enumLabel(ctx, enumName, key) {
    const values = enumName ? ctx.catalog?.enums?.[enumName]?.values : undefined;
    return values?.find((entry) => entry.key === key)?.label ?? key;
}

/** Виджет одного значения по виду поля. */
function valueWidget(field, value, setValue, ctx, options = {}) {
    const quiet = { silent: true };
    switch (field.kind) {
        case "loc": {
            // Одна и та же пара {ru,en} на оба поля: при вводе форма не перерисовывается,
            // и копия «как было на отрисовке» затирала бы соседнюю половину.
            const current = value && typeof value === "object" ? value : { ru: value ?? "", en: "" };
            const make = (key, placeholder) => {
                const node = h(options.multiline ? "textarea" : "input", { type: "text", value: current[key] ?? "", placeholder });
                node.addEventListener("input", () => {
                    current[key] = node.value;
                    setValue(current, quiet);
                });
                return node;
            };
            return h("div", { class: "field-row" }, make("ru", "По-русски"), make("en", "По-английски (не обязательно)"));
        }
        case "text": {
            const node = h("input", { type: "text", value: value ?? "" });
            node.addEventListener("input", () => setValue(node.value, quiet));
            return node;
        }
        case "bool": {
            const node = h("input", { type: "checkbox", checked: Boolean(value) });
            node.addEventListener("change", () => setValue(node.checked));
            return h("label", { class: "check" }, node, "Да");
        }
        case "enum": {
            const values = field.values ?? [];
            const node = h(
                "select",
                {},
                h("option", { value: "", selected: !value }, "— не задано —"),
                ...values.map((entry) =>
                    h("option", { value: entry.key, selected: entry.key === value }, `${enumLabel(ctx, field.enumName, entry.key)}${enumLabel(ctx, field.enumName, entry.key) !== entry.key ? ` (${entry.key})` : ""}`),
                ),
            );
            node.addEventListener("change", () => setValue(node.value || undefined));
            return node;
        }
        case "mask":
        case "bitmask": {
            const selected = new Set(Array.isArray(value) ? value : []);
            const values = field.values ?? [];
            const shown = values.filter((entry) => !/^UNK\d*$/i.test(entry.key) || selected.has(entry.key));
            return h(
                "div",
                { class: "chip-row" },
                ...shown.map((entry) =>
                    h(
                        "button",
                        {
                            class: `chip ${selected.has(entry.key) ? "active" : ""}`,
                            title: entry.key,
                            onClick: () => {
                                if (selected.has(entry.key)) selected.delete(entry.key);
                                else selected.add(entry.key);
                                setValue([...selected]);
                            },
                        },
                        enumLabel(ctx, field.enumName, entry.key),
                    ),
                ),
                shown.length === 0 ? h("span", { class: "muted small" }, "Значений нет") : null,
            );
        }
        case "ref": {
            const picker = REF_PICKERS[field.target];
            const caption = h("div", { class: "grow" }, refBadge(REF_KIND[field.target] ?? "", value, { empty: `не выбрано (${field.target})` }));
            const manual = h("input", { type: "number", value: value ?? "", placeholder: "номер", style: { width: "110px" } });
            manual.addEventListener("input", () => setValue(manual.value === "" ? undefined : Number(manual.value), quiet));
            return h(
                "div",
                { class: "picker-value" },
                caption,
                manual,
                picker
                    ? h(
                          "button",
                          {
                              class: "btn small",
                              onClick: async () => {
                                  const picked = picker === "spell" ? await pickSpell(value) : await pickDatabaseEntry(picker, value);
                                  if (picked) setValue(picked.id);
                              },
                          },
                          "Выбрать",
                      )
                    : null,
            );
        }
        case "position": {
            // Правим один объект координат: иначе ввод Y сбрасывал бы уже набранный X.
            const pos = value && typeof value === "object" ? value : { map: 0, x: 0, y: 0, z: 0, o: 0 };
            const cell = (key, label) => {
                const node = h("input", { type: "number", value: pos[key] ?? 0, step: "any" });
                node.addEventListener("input", () => {
                    pos[key] = Number(node.value) || 0;
                    setValue(pos, quiet);
                });
                return h("div", { style: { flex: "1" } }, h("div", { class: "small muted" }, label), node);
            };
            return h("div", { style: { display: "flex", gap: "6px" } }, cell("map", "Карта"), cell("x", "X"), cell("y", "Y"), cell("z", "Z"), cell("o", "Поворот"));
        }
        case "duration": {
            const node = h("input", { type: "number", value: value ?? "", min: 0 });
            node.addEventListener("input", () => setValue(node.value === "" ? undefined : Number(node.value), quiet));
            return h("div", { style: { display: "flex", gap: "8px", alignItems: "center" } }, node, h("span", { class: "muted" }, "мс"));
        }
        case "money": {
            const node = h("input", { type: "number", value: value ?? "", min: 0 });
            node.addEventListener("input", () => setValue(node.value === "" ? undefined : Number(node.value), quiet));
            return h("div", { style: { display: "flex", gap: "8px", alignItems: "center" } }, node, h("span", { class: "muted" }, "медь"));
        }
        case "percent":
        case "number":
        case "rawmask":
        default: {
            const node = h("input", { type: "number", value: value ?? "", step: "any" });
            node.addEventListener("input", () => setValue(node.value === "" ? undefined : Number(node.value), quiet));
            return field.kind === "percent"
                ? h("div", { style: { display: "flex", gap: "8px", alignItems: "center" } }, node, h("span", { class: "muted" }, "%"))
                : node;
        }
    }
}

/** Список строк с add(...)-аргументами. */
function listWidget(field, path, params, onChange, ctx) {
    params.lists = params.lists ?? {};
    const rows = Array.isArray(params.lists[path]) ? params.lists[path] : [];
    params.lists[path] = rows;

    if (!field.supported) {
        return h(
            "div",
            { class: "field", dataset: { diagnosticPath: diagnosticPath("lists", path) } },
            h("label", { class: "title" }, fieldLabel(field.name)),
            h("div", { class: "hint" }, "Этот список требует сложных аргументов и пока заполняется только в коде вручную."),
        );
    }

    const columns = field.params.filter((param) => !(param.name === "mod" && param.kind === "text"));
    const listPath = diagnosticPath("lists", path);
    return h(
        "div",
        { class: "field", dataset: { diagnosticPath: listPath } },
        h("label", { class: "title" }, fieldLabel(field.name)),
        ...rows.map((row, index) =>
            h(
                "div",
                { class: "effect-card", dataset: { diagnosticPath: `${listPath}/${index}` }, style: { padding: "8px" } },
                h(
                    "div",
                    { style: { display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "flex-end" } },
                    ...columns.map((param) =>
                        h(
                            "div",
                            {
                                dataset: { diagnosticPath: `${listPath}/${index}/${String(param.name ?? "").replace(/~/g, "~0").replace(/\//g, "~1")}` },
                                style: { flex: param.kind === "loc" || param.kind === "position" ? "1 1 100%" : "1 1 120px" },
                            },
                            h("div", { class: "small muted" }, fieldLabel(param.name[0].toUpperCase() + param.name.slice(1)), param.optional ? " (необяз.)" : ""),
                            valueWidget(param, row[param.name], (value, options) => {
                                row[param.name] = value;
                                onChange(options);
                            }, ctx),
                        ),
                    ),
                    h(
                        "button",
                        {
                            class: "btn small danger",
                            onClick: () => {
                                rows.splice(index, 1);
                                onChange();
                            },
                        },
                        "×",
                    ),
                ),
            ),
        ),
        h(
            "button",
            {
                class: "btn small",
                onClick: () => {
                    rows.push({});
                    onChange();
                },
            },
            "+ Добавить",
        ),
    );
}

/** Группа полей (верхний уровень или подструктура). */
function renderFieldGroup(fields, prefix, params, onChange, ctx, depth = 0) {
    params.values = params.values ?? {};
    const nodes = [];
    for (const field of fields) {
        const path = prefix ? `${prefix}.${field.name}` : field.name;
        if (field.kind === "struct") {
            if (!field.fields?.length) continue;
            nodes.push(
                h(
                    "details",
                    { class: "card", dataset: { diagnosticPath: diagnosticPath("values", path) }, open: depth === 0 && field.fields.length <= 4 },
                    h("summary", { style: { cursor: "pointer", fontWeight: "600" } }, fieldLabel(field.name), h("span", { class: "muted small" }, ` · ${field.name}`)),
                    h("div", { style: { marginTop: "10px" } }, ...renderFieldGroup(field.fields, path, params, onChange, ctx, depth + 1)),
                ),
            );
            continue;
        }
        if (field.kind === "list") {
            nodes.push(listWidget(field, path, params, onChange, ctx));
            continue;
        }
        const label = fieldLabel(field.name);
        nodes.push(
            h(
                "div",
                { class: "field", dataset: { diagnosticPath: diagnosticPath("values", path) } },
                h("label", { class: "title" }, label, label !== field.name ? h("span", { class: "muted small" }, ` · ${field.name}`) : null),
                valueWidget(field, params.values[path], (value, options) => {
                    params.values[path] = value;
                    onChange(options);
                }, ctx, { multiline: field.name === "Description" }),
            ),
        );
    }
    return nodes;
}

/** Полная форма записи реестра. */
export function renderGenericEditor(registry, params, onChange, ctx, { modify = false } = {}) {
    params.createExtra = params.createExtra ?? {};
    const createFields = (modify ? [] : registry.createExtra ?? []).map((param) =>
        h(
            "div",
            { class: "field", dataset: { diagnosticPath: diagnosticPath("createExtra", param.name) } },
            h("label", { class: "title" }, param.label, param.optional ? h("span", { class: "muted" }, " (необязательно)") : null),
            valueWidget(
                { kind: param.kind, values: param.enumName ? ctx.catalog?.enums?.[param.enumName]?.values?.map((entry) => ({ key: entry.key })) ?? [] : [], enumName: param.enumName },
                params.createExtra[param.name],
                (value, options) => {
                    params.createExtra[param.name] = value;
                    onChange(options);
                },
                ctx,
            ),
        ),
    );

    return [
        createFields.length > 0
            ? h("div", { class: "card" }, h("h3", {}, "Параметры создания"), ...createFields)
            : null,
        h(
            "div",
            { class: "card" },
            h("h3", {}, modify ? "Что поменять" : "Поля записи"),
            h(
                "div",
                { class: "hint", style: { marginBottom: "10px" } },
                modify
                    ? "Заполните только нужное: пустые поля у существующей записи не изменятся."
                    : "Пустые поля в код не попадают — у записи остаются значения основы или значения по умолчанию tswow.",
            ),
            ...renderFieldGroup(registry.fields, "", params, onChange, ctx),
        ),
    ];
}

/** Выбор реестра: сгруппированный список. */
export function renderRegistrySelect(registries, current, onPick) {
    const groups = new Map();
    for (const registry of registries) {
        if (!groups.has(registry.group)) groups.set(registry.group, []);
        groups.get(registry.group).push(registry);
    }
    const node = h(
        "select",
        {},
        h("option", { value: "", selected: !current }, "— выберите, что создаём —"),
        ...[...groups.entries()].map(([group, list]) =>
            h(
                "optgroup",
                { label: group },
                ...list.map((registry) => h("option", { value: registry.name, selected: registry.name === current }, registry.label)),
            ),
        ),
    );
    node.addEventListener("change", () => onPick(node.value));
    return node;
}
