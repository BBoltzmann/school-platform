import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
const require = createRequire(import.meta.url);
const source = readFileSync(new URL("../src/components/teacher/student-picker.tsx", import.meta.url), "utf8");
const js = ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
const compiled = { exports: {} };
const load = name => name === "next/link" ? { __esModule: true, default: ({ href, children, ...props }) => React.createElement("a", { href, ...props }, children) } : require(name);
new Function("require", "module", "exports", js)(load, compiled, compiled.exports);
const students = [
  { id: "s2", classGroupId: "c2", className: "JSS 2", name: "Bola", admissionNumber: "002" },
  { id: "s1", classGroupId: "c1", className: "JSS 1", name: "Ada", admissionNumber: "001" },
  { id: "s3", classGroupId: "c2", className: "JSS 2", name: "Chidi", admissionNumber: "003" },
];
test("student options are grouped by class without losing any student", () => {
  const groups = compiled.exports.groupStudentsByClass(students);
  assert.deepEqual(groups.map(g => [g.name, g.students.map(s => s.id)]), [["JSS 1", ["s1"]], ["JSS 2", ["s2", "s3"]]]);
  const html = renderToStaticMarkup(React.createElement(compiled.exports.StudentPicker, { students, tenantSlug: "example" }));
  assert.match(html, /<optgroup label="JSS 1">/);
  assert.match(html, /<optgroup label="JSS 2">/);
  for (const item of students) assert.match(html, new RegExp(`value="${item.id}"`));
});
test("the shared picker is rendered for dashboard and Students section", () => {
  const view = readFileSync(new URL("../src/components/teacher/teacher-portal-view.tsx", import.meta.url), "utf8");
  assert.match(view, /section === "dashboard" \|\| section === "students"/);
  assert.match(view, /<StudentPicker students=\{data.students\}/);
});
