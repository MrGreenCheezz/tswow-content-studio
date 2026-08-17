// Разбивка ключей перевода на порции для переводчиков и сборка словаря обратно.
//
//   node tools/i18n-batches.mjs split [chars=6500]  → shared/i18n/work/batchNN.json ({ru: ""} по файлам-источникам)
//   node tools/i18n-batches.mjs merge               → shared/i18n/en.json из всех work/batchNN.json (+ проверка)
//
// Порции группируются по файлу-источнику, чтобы у переводчика был контекст одного экрана.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const KEYS = join(ROOT, "shared", "i18n", "keys.json");
const WORK = join(ROOT, "shared", "i18n", "work");
const OUTPUT = join(ROOT, "shared", "i18n", "en.json");
const CYRILLIC = /[А-Яа-яЁё]/;
const placeholders = (text) => [...String(text).matchAll(/\{(\d+)\}/g)].map((m) => m[1]).sort().join(",");

const command = process.argv[2] ?? "split";

if (command === "split") {
    const maxChars = Number(process.argv[3] ?? 6500);
    const list = JSON.parse(readFileSync(KEYS, "utf8"));
    // Уже переведённое не раздаём заново
    const existing = existsSync(OUTPUT) ? JSON.parse(readFileSync(OUTPUT, "utf8")) : {};
    const pending = list.filter((entry) => existing[entry.key] === undefined);
    pending.sort((a, b) => (a.files[0] ?? "").localeCompare(b.files[0] ?? "") || a.key.localeCompare(b.key, "ru"));
    mkdirSync(WORK, { recursive: true });
    for (const name of readdirSync(WORK)) if (/^batch\d+\.json$/.test(name)) writeFileSync(join(WORK, name), "{}\n");
    const batches = [];
    let current = { keys: {}, chars: 0, files: new Set() };
    for (const entry of pending) {
        if (current.chars + entry.key.length > maxChars && Object.keys(current.keys).length > 0) {
            batches.push(current);
            current = { keys: {}, chars: 0, files: new Set() };
        }
        current.keys[entry.key] = "";
        current.chars += entry.key.length;
        for (const file of entry.files) current.files.add(file);
    }
    if (Object.keys(current.keys).length > 0) batches.push(current);
    batches.forEach((batch, index) => {
        const name = `batch${String(index + 1).padStart(2, "0")}.json`;
        writeFileSync(join(WORK, name), `${JSON.stringify(batch.keys, null, 1)}\n`, "utf8");
        console.log(`${name}: ${Object.keys(batch.keys).length} строк, ${batch.chars} символов — ${[...batch.files].slice(0, 4).join(", ")}${batch.files.size > 4 ? "…" : ""}`);
    });
    console.log(`Порций: ${batches.length}; уже переведено: ${list.length - pending.length}`);
} else if (command === "merge") {
    const merged = existsSync(OUTPUT) ? JSON.parse(readFileSync(OUTPUT, "utf8")) : {};
    let added = 0;
    const problems = [];
    for (const name of readdirSync(WORK).sort()) {
        if (!/^batch\d+\.json$/.test(name)) continue;
        let batch;
        try {
            batch = JSON.parse(readFileSync(join(WORK, name), "utf8"));
        } catch (error) {
            problems.push(`${name}: не JSON (${error.message})`);
            continue;
        }
        for (const [key, value] of Object.entries(batch)) {
            if (typeof value !== "string" || !value.trim()) continue;
            if (CYRILLIC.test(value)) {
                problems.push(`${name}: кириллица в переводе ${JSON.stringify(key)} → ${JSON.stringify(value)}`);
                continue;
            }
            if (placeholders(key) !== placeholders(value)) {
                problems.push(`${name}: подстановки не совпадают ${JSON.stringify(key)} → ${JSON.stringify(value)}`);
                continue;
            }
            if (merged[key] === undefined) added++;
            merged[key] = value;
        }
    }
    const ordered = Object.fromEntries(Object.entries(merged).sort(([a], [b]) => a.localeCompare(b, "ru")));
    writeFileSync(OUTPUT, `${JSON.stringify(ordered, null, 1)}\n`, "utf8");
    console.log(`Словарь: ${Object.keys(ordered).length} записей (+${added}); проблем: ${problems.length}`);
    for (const problem of problems.slice(0, 40)) console.log("  ", problem);
    if (problems.length > 40) console.log(`   … и ещё ${problems.length - 40}`);
} else {
    console.log("Использование: node tools/i18n-batches.mjs split [chars] | merge");
}
