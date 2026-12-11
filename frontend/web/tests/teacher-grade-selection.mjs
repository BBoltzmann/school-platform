import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";
const source = readFileSync(new URL("../src/lib/teacher-assessment-selection.ts", import.meta.url), "utf8");
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const compiled = { exports: {} };
new Function("require", "module", "exports", js)(createRequire(import.meta.url), compiled, compiled.exports);
const resolve = compiled.exports.resolveTeacherAssessmentSelection;
const setup = { classes: [{ id: "jss1" }, { id: "jss2" }], subjects: [{ id: "math" }] };
const allowed = [{ classGroupId: "jss1", subjectId: "math" }, { classGroupId: "jss2", subjectId: "math" }];
test("Mathematics selects the exact JSS 1 or JSS 2 class-subject pair", () => {
  for (const pair of allowed) assert.deepEqual(resolve(pair, allowed, setup), { kind: "selected", pair });
});
test("unassigned, incomplete and repeated query parameters never select a fallback roster", () => {
  assert.equal(resolve({ classGroupId: "jss3", subjectId: "math" }, allowed, setup).kind, "invalid");
  assert.equal(resolve({ classGroupId: "jss1" }, allowed, setup).kind, "invalid");
  assert.equal(resolve({ classGroupId: ["jss1", "jss2"], subjectId: "math" }, allowed, setup).kind, "invalid");
  assert.equal(resolve({}, allowed, setup).kind, "default");
});
test("subject cards pass both identifiers and the page passes the selected pair into the workspace", () => {
  const view = readFileSync(new URL("../src/components/teacher/teacher-portal-view.tsx", import.meta.url), "utf8");
  const page = readFileSync(new URL("../src/app/app/[tenantSlug]/(portal)/teacher/[section]/page.tsx", import.meta.url), "utf8");
  assert.match(view, /new URLSearchParams\(\{ classGroupId: item.classGroupId, subjectId: item.subjectId \}\)/);
  assert.match(page, /const assigned = portal\.subjects\.map/);
  assert.match(page, /setup\.subjects\.push\(\{ id: subject\.subjectId, name: subject\.subjectName \}\)/);
  assert.match(page, /resolveTeacherAssessmentSelection\(await searchParams, assigned, setup\)/);
  assert.match(page, /initialSelection=\{initialSelection\}/);
});
