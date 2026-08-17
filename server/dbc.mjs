// Универсальное чтение DBC-файлов датасета.
//
// Разметку колонок не приходится знать заранее: она берётся из скомпилированных
// определений самого tswow (bin/scripts/wow/wotlk/dbc/<Файл>.js), где у каждой
// колонки указан байтовый сдвиг. Поэтому читается любой DBC любой версии tswow.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { currentDataset, installPaths } from "./config.mjs";

/**
 * Порядок языков в строках DBC — как в DBCLocCell.langOffset у tswow
 * (data/dbc/DBCCell.js): ruRU — 8-й слот. Внимание: массив Languages в
 * data/dbc/Localization.js у tswow другой (там ruRU на 10-м месте) — он не про
 * раскладку DBC, копировать его сюда нельзя.
 */
export const LANGUAGES = [
    "enGB", "koKR", "frFR", "deDE", "enCN", "zhCN", "zhTW", "enTW",
    "ruRU", "esES", "esMX", "ptPT", "ptBR", "itIT", "Unk", "Unk2",
];

const SCALAR = /get (\w+)\(\)\s*\{\s*return new DBCCell_1\.DBC(\w+?)Cell\(this,\s*this\.buffer,\s*this\.offset \+ (\d+)\)/g;
const ARRAY = /get (\w+)\(\)\s*\{\s*return new DBCCell_1\.DBC(\w+?)ArrayCell\(this,\s*(\d+),\s*this\.buffer,\s*this\.offset \+ (\d+)\)/g;

const layouts = new Map();

/** Разметка колонок DBC-файла: имя → {type, offset, size}. */
export function loadLayout(name) {
    if (layouts.has(name)) return layouts.get(name);
    const file = join(installPaths().dbcDefs, `${name}.js`);
    if (!existsSync(file)) throw new Error(`Нет описания структуры для ${name}.dbc (${file})`);
    const text = readFileSync(file, "utf8");

    const columns = new Map();
    ARRAY.lastIndex = 0;
    let match;
    while ((match = ARRAY.exec(text)) !== null) {
        columns.set(match[1], { name: match[1], type: match[2], offset: Number(match[4]), size: Number(match[3]) });
    }
    SCALAR.lastIndex = 0;
    while ((match = SCALAR.exec(text)) !== null) {
        if (columns.has(match[1])) continue;
        columns.set(match[1], { name: match[1], type: match[2], offset: Number(match[3]), size: 1 });
    }

    const layout = { name, columns };
    layouts.set(name, layout);
    return layout;
}

const files = new Map();

/** Открывает DBC текущего датасета и возвращает читалку строк. */
export function openDbc(name) {
    if (files.has(name)) return files.get(name);

    const dataset = currentDataset();
    if (!dataset) throw new Error("Не выбран датасет — справочники игрового контента недоступны.");
    const path = join(dataset.dbc, `${name}.dbc`);
    if (!existsSync(path)) throw new Error(`Файл ${name}.dbc не найден в датасете ${dataset.id}`);

    const data = readFileSync(path);
    if (data.subarray(0, 4).toString("latin1") !== "WDBC") throw new Error(`${name}.dbc: неверная сигнатура файла`);

    const rowCount = data.readUInt32LE(4);
    const fieldCount = data.readUInt32LE(8);
    const rowSize = data.readUInt32LE(12);
    const stringsAt = 20 + rowCount * rowSize;
    const layout = loadLayout(name);

    const rowOffset = (row) => 20 + row * rowSize;

    const readString = (pointer) => {
        const start = stringsAt + pointer;
        if (pointer === 0 || start >= data.length) return "";
        const end = data.indexOf(0, start);
        return end <= start ? "" : data.subarray(start, end).toString("utf8");
    };

    const reader = {
        name,
        path,
        rowCount,
        fieldCount,
        rowSize,
        layout,
        /** Числовое значение колонки (для массива — по индексу). */
        number(row, column, index = 0) {
            const info = layout.columns.get(column);
            if (!info) return 0;
            const at = rowOffset(row) + info.offset + index * 4;
            if (at + 4 > stringsAt) return 0;
            return info.type === "Int" ? data.readInt32LE(at) : info.type === "Float" ? data.readFloatLE(at) : data.readUInt32LE(at);
        },
        /** Строковая колонка. */
        string(row, column) {
            const info = layout.columns.get(column);
            if (!info) return "";
            return readString(data.readUInt32LE(rowOffset(row) + info.offset));
        },
        /**
         * Локализованная колонка. Клиент проекта может быть любым, поэтому
         * значение ищется по списку языков: первый непустой и побеждает.
         */
        loc(row, column, preferred = ["ruRU", "enGB"], { strict = false } = {}) {
            const info = layout.columns.get(column);
            if (!info) return "";
            const base = rowOffset(row) + info.offset;
            for (const language of preferred) {
                const index = LANGUAGES.indexOf(language);
                if (index < 0) continue;
                const text = readString(data.readUInt32LE(base + index * 4));
                if (text) return text;
            }
            if (strict) return "";
            // Ни один из предпочтительных не заполнен — берём любой непустой.
            for (let index = 0; index < LANGUAGES.length; index++) {
                const text = readString(data.readUInt32LE(base + index * 4));
                if (text) return text;
            }
            return "";
        },
    };

    files.set(name, reader);
    return reader;
}

const indexes = new Map();

/** Список заклинаний датасета: id, название, иконка, ранг. */
export function spellIndex() {
    if (indexes.has("spells")) return indexes.get("spells");
    const dbc = openDbc("Spell");
    const icons = spellIconIndex();
    const rows = [];
    for (let row = 0; row < dbc.rowCount; row++) {
        const id = dbc.number(row, "ID");
        if (!id) continue;
        const name = dbc.loc(row, "Name");
        if (!name) continue;
        rows.push({
            id,
            name,
            rank: dbc.loc(row, "NameSubtext"),
            icon: icons.get(dbc.number(row, "SpellIconID")) ?? "",
            iconId: dbc.number(row, "SpellIconID"),
        });
    }
    rows.sort((left, right) => left.id - right.id);
    indexes.set("spells", rows);
    return rows;
}

/** Иконки: id → путь вида Interface\Icons\spell_fire_flamebolt */
export function spellIconIndex() {
    if (indexes.has("icons")) return indexes.get("icons");
    const dbc = openDbc("SpellIcon");
    const map = new Map();
    for (let row = 0; row < dbc.rowCount; row++) {
        const id = dbc.number(row, "ID");
        const path = dbc.string(row, "TextureFilename");
        if (id && path) map.set(id, path.replace(/\//g, "\\"));
    }
    indexes.set("icons", map);
    return map;
}

/** Короткие имена иконок для выбора: spell_fire_flamebolt */
export function iconList() {
    if (indexes.has("iconList")) return indexes.get("iconList");
    const list = [];
    for (const [id, path] of spellIconIndex()) {
        const short = path.slice(path.lastIndexOf("\\") + 1);
        list.push({ id, path, name: short });
    }
    list.sort((left, right) => left.name.localeCompare(right.name));
    indexes.set("iconList", list);
    return list;
}

/** Простой поиск по подстроке или числовому id. */
export function searchSpells(query, limit = 50) {
    const spells = spellIndex();
    const trimmed = (query ?? "").trim().toLowerCase();
    if (!trimmed) return spells.slice(0, limit);
    const asNumber = Number(trimmed);
    if (Number.isInteger(asNumber) && asNumber > 0) {
        const exact = spells.filter((spell) => spell.id === asNumber);
        const partial = spells.filter((spell) => spell.id !== asNumber && String(spell.id).startsWith(trimmed));
        return [...exact, ...partial].slice(0, limit);
    }
    const found = [];
    for (const spell of spells) {
        if (spell.name.toLowerCase().includes(trimmed)) {
            found.push(spell);
            if (found.length >= limit) break;
        }
    }
    return found;
}

/** Зоны и подзоны (AreaTable): id, имя, карта, родитель. */
export function areaIndex() {
    if (indexes.has("areas")) return indexes.get("areas");
    const dbc = openDbc("AreaTable");
    const byId = new Map();
    const rows = [];
    for (let row = 0; row < dbc.rowCount; row++) {
        const id = dbc.number(row, "ID");
        if (!id) continue;
        const entry = { id, name: dbc.loc(row, "AreaName"), map: dbc.number(row, "MapID"), parent: dbc.number(row, "ParentAreaID"), level: dbc.number(row, "ExplorationLevel") };
        byId.set(id, entry);
        rows.push(entry);
    }
    for (const entry of rows) {
        const parent = entry.parent ? byId.get(entry.parent) : undefined;
        entry.subname = parent ? `в зоне «${parent.name}» · карта ${entry.map}` : `зона · карта ${entry.map}`;
    }
    rows.sort((left, right) => left.id - right.id);
    indexes.set("areas", rows);
    return rows;
}

export function searchAreas(query, limit = 50) {
    const areas = areaIndex();
    const trimmed = (query ?? "").trim().toLowerCase();
    if (!trimmed) return areas.filter((area) => !area.parent).slice(0, limit);
    const asNumber = Number(trimmed);
    if (Number.isInteger(asNumber) && asNumber > 0) {
        return [...areas.filter((area) => area.id === asNumber), ...areas.filter((area) => area.id !== asNumber && String(area.id).startsWith(trimmed))].slice(0, limit);
    }
    const found = [];
    for (const area of areas) {
        if (area.name.toLowerCase().includes(trimmed)) {
            found.push(area);
            if (found.length >= limit) break;
        }
    }
    return found;
}

export function searchIcons(query, limit = 120) {
    const list = iconList();
    const trimmed = (query ?? "").trim().toLowerCase();
    if (!trimmed) return list.slice(0, limit);
    const found = [];
    for (const icon of list) {
        if (icon.name.toLowerCase().includes(trimmed)) {
            found.push(icon);
            if (found.length >= limit) break;
        }
    }
    return found;
}

/** Сброс кэшей (например, после смены датасета). */
export function resetDbc() {
    files.clear();
    indexes.clear();
    layouts.clear();
}
