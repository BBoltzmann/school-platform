import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const require = createRequire(import.meta.url);

const source = readFileSync(new URL("../src/components/fees/discounts-workspace.tsx", import.meta.url), "utf8");
const js = ts.transpileModule(source, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;

const compiled = { exports: {} };
const load = name => {
    if (name === "@/components/ui/button") {
        return { __esModule: true, Button: ({ children, ...props }) => React.createElement("button", props, children) };
    }
    if (name === "lucide-react") {
        const stub = () => React.createElement("svg");
        return { ChevronDown: stub, LoaderCircle: stub, Search: stub, X: stub };
    }
    return require(name);
};
new Function("require", "module", "exports", js)(load, compiled, compiled.exports);

const students = [
    { id: "s1", name: "Ada Lovelace", admissionNumber: "ARC 2024/001", className: "JSS 1" },
    { id: "s2", name: "Ada Lovelace", admissionNumber: "ARC 2024/777", className: "JSS 2" },
    { id: "s3", name: "Brian Otieno", admissionNumber: "ARC 2024/002", className: "JSS 2" },
];
const setup = {
    currentSession: { id: "session-1", name: "2026/2027" },
    terms: [{ id: "term-1", name: "First Term" }],
    levels: [{ id: "level-1", name: "Primary" }],
    classes: [{ id: "class-1", name: "JSS 1" }, { id: "class-2", name: "JSS 2" }],
    students,
    structures: [{ id: "structure-1", name: "Standard" }],
};

test("student audience renders eligible students with class-aware admission numbers", () => {
    const { DiscountsWorkspace } = compiled.exports;
    const html = renderToStaticMarkup(React.createElement(DiscountsWorkspace, { setup, canConfigure: true }));
    assert.match(html, /Eligible students \(3\)/);
    assert.match(html, /Search by name or admission number/);
    assert.match(html, /role="combobox"/);
    assert.match(html, /Choose discount/);
    assert.match(html, /Override amount \(optional\)/);
    for (const audience of ["Student", "Class", "FeeStructure", "School", "Level"]) {
        assert.match(html, new RegExp(audience));
    }
});

test("unauthorised users do not see the fixed-amount override control", () => {
    const { DiscountsWorkspace } = compiled.exports;
    const html = renderToStaticMarkup(React.createElement(DiscountsWorkspace, { setup, canConfigure: false }));
    assert.doesNotMatch(html, /Override amount \(optional\)/);
    assert.match(html, /Eligible students \(3\)/);
});

test("picker is wired to the authenticated preview route and reuses one stored apply body", () => {
    assert.match(source, /fetch\("\/api\/fees\/discounts\/preview", \{ method: "POST"/);
    assert.match(source, /body: JSON\.stringify\(previewBody\)/);
    assert.match(source, /No students found/);
    assert.match(source, /Clear selection/);
    assert.match(source, /formatStudent/);
    assert.match(source, /displayAdmissionNumber/);
});
