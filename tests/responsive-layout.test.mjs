import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const css = readFileSync(new URL("../web/style.css", import.meta.url), "utf8");

describe("responsive addon designer layout", () => {
    it("stacks the properties panel below palette and canvas at the 1024px breakpoint", () => {
        const breakpoint = css.slice(css.indexOf("@media (max-width: 1100px)"));
        assert.match(breakpoint, /\.designer-body\s*\{[^}]*grid-template-columns:\s*minmax\(180px,\s*0\.7fr\)\s+minmax\(300px,\s*1\.3fr\)/);
        assert.match(breakpoint, /\.designer-body\s*>\s*\.designer-props\s*\{[^}]*grid-column:\s*1\s*\/\s*-1/);
    });
});
