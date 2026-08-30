import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import vm from "node:vm";

const appSource = readFileSync(new URL("../web/app.mjs", import.meta.url), "utf8");
const apiSource = readFileSync(new URL("../web/api.mjs", import.meta.url), "utf8");

function sourceFunction(name, nextName) {
    const asyncStart = appSource.indexOf(`async function ${name}`);
    const start = asyncStart >= 0 ? asyncStart : appSource.indexOf(`function ${name}`);
    const asyncEnd = appSource.indexOf(`async function ${nextName}`, start);
    const plainEnd = appSource.indexOf(`function ${nextName}`, start);
    const end = asyncEnd >= 0 && (plainEnd < 0 || asyncEnd <= plainEnd) ? asyncEnd : plainEnd;
    assert.ok(start >= 0 && end > start, `${name} должен существовать до ${nextName}`);
    return appSource.slice(start, end).trim();
}

const reportHasWrites = vm.runInNewContext(`(${sourceFunction("reportHasWrites", "batchPointLabel")})`);
const overwriteSource = sourceFunction("copyWithExplicitOverwrite", "openHistory");
const copyWithExplicitOverwrite = vm.runInNewContext(`(${overwriteSource})`);
const reportSource = sourceFunction("compactBatchReport", "showBatchReport");

describe("B05 batch UI contract", () => {
    it("считает модуль изменённым только по report.totals.written", () => {
        assert.equal(reportHasWrites(undefined), false);
        assert.equal(reportHasWrites({ totals: {} }), false);
        assert.equal(reportHasWrites({ totals: { written: 0, added: 9 } }), false);
        assert.equal(reportHasWrites({ totals: { written: 1 } }), true);
        assert.equal(reportHasWrites({ totals: { written: "2" } }), true);
    });

    it("показывает все счётчики и диагностические разделы batch report", () => {
        for (const field of ["written", "added", "replaced", "skipped"]) {
            assert.match(reportSource, new RegExp(`totals\\.${field}`), `нет totals.${field}`);
        }
        for (const field of ["invalid", "conflicts", "skipped", "warnings"]) {
            assert.match(reportSource, new RegExp(`report\\?\\.${field}`), `нет секции ${field}`);
        }
        assert.doesNotMatch(reportSource, /успеш|success/i, "нулевой report не должен называться успешным");
    });

    it("не предлагает overwrite без явного разрешения сервера", async () => {
        let confirmed = false;
        const conflict = Object.assign(new Error("occupied"), {
            status: 409,
            payload: { code: "COPY_DESTINATION_EXISTS", overwriteAllowed: false },
        });

        await assert.rejects(
            copyWithExplicitOverwrite(async () => { throw conflict; }, async () => {
                confirmed = true;
                return true;
            }),
            (error) => error === conflict,
        );
        assert.equal(confirmed, false);
    });

    it("передаёт выбранный copy mode и обновляет UI только после фактической записи", () => {
        assert.match(apiSource, /copyEntity:[\s\S]*mode = "entity"[\s\S]*\{[\s\S]*mode,/);
        assert.match(appSource, /value: "entity"/);
        assert.match(appSource, /value: "dependencies"/);
        assert.match(appSource, /const mode = dependenciesMode\.checked \? "dependencies" : "entity"/);
        assert.match(appSource, /api\.copyEntity\([\s\S]*\{ overwrite, mode \}\)/);
        assert.match(appSource, /if \(reportHasWrites\(result\.report\)\) \{[\s\S]*invalidateValidation\(\);[\s\S]*reloadEntities/);
    });
});
