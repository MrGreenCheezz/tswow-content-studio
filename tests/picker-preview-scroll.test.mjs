import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const css = readFileSync(new URL("../web/style.css", import.meta.url), "utf8");

function rule(selector) {
    const match = css.match(new RegExp(`${selector.replace(/[.*+?^${}()|[\\]\\\\]/g, "\\\\$&")}\\s*\\{([^}]*)\\}`));
    assert.ok(match, `CSS rule ${selector} exists`);
    return match[1];
}

describe("picker preview scrolling", () => {
    it("keeps the model preview in the visible modal area while results scroll", () => {
        const previewSide = rule("\\.picker-preview-side");
        const modalBody = rule("\\.modal \\.body");
        const pickerLayout = rule("\\.picker-with-preview");
        const resultList = rule("\\.picker-with-preview \\.result-list");
        const canvas = rule("\\.picker-preview \\.model-canvas");

        assert.match(modalBody, /overflow-y\s*:\s*auto/);
        assert.doesNotMatch(pickerLayout, /overflow(?:-[xy])?\s*:\s*(?:hidden|clip|auto|scroll)/);
        assert.doesNotMatch(resultList, /overflow(?:-[xy])?\s*:/);
        assert.match(previewSide, /position\s*:\s*sticky/);
        assert.match(previewSide, /top\s*:\s*(?:var\(--s[1-6]\)|\d+px)/);
        assert.doesNotMatch(previewSide, /(?:max-)?height\s*:|overflow(?:-[xy])?\s*:/);
        assert.match(canvas, /height\s*:\s*190px/);
    });
});
