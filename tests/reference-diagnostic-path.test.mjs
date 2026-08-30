import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";

const root = mkdtempSync(join(tmpdir(), "studio-reference-path-"));
const install = join(root, "install");
mkdirSync(join(install, "modules"), { recursive: true });
mkdirSync(join(install, "bin", "scripts", "wow", "wotlk", "std"), { recursive: true });
const configPath = join(root, "studio.json");
writeFileSync(configPath, JSON.stringify({ installPath: install, dataset: "", openBrowser: false }), "utf8");
process.env.STUDIO_CONFIG = configPath;

const { collectReferences } = await import("../server/lookup.mjs");

after(() => rmSync(root, { recursive: true, force: true }));

describe("пути внешних reference diagnostics", () => {
    it("восстанавливает однозначные JSON Pointer из исходных params", () => {
        const entity = {
            kind: "item",
            id: "reference-probe",
            name: { ru: "Проверка ссылок" },
            params: { parent: 987654, spells: [{ spell: 876543, charges: 3 }] },
        };
        const refs = collectReferences(entity, { parent: 987654, spells: [{ spell: 876543 }] });

        assert.equal(refs.find((ref) => ref.id === 987654)?.path, "/params/parent");
        assert.equal(refs.find((ref) => ref.id === 876543)?.path, "/params/spells/0/spell");
    });

    it("не угадывает поле, если одинаковый номер встречается несколько раз", () => {
        const entity = {
            kind: "item",
            id: "ambiguous-reference",
            name: { ru: "Неоднозначная ссылка" },
            params: { parent: 777777, spells: [{ spell: 777777 }] },
        };
        const refs = collectReferences(entity, { parent: 777777, spells: [{ spell: 777777 }] });

        assert.ok(refs.length >= 2);
        assert.ok(refs.every((ref) => ref.path === ""));
    });
});
