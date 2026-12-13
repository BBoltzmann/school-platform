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
const setup = { classes: [{ id: "jss1" }, { id: "jss2" }], subjects: [{ id: "dp" }, { id: "dt" }, { id: "math" }] };
const allowed = [{ classGroupId: "jss1", subjectId: "dp" }, { classGroupId: "jss1", subjectId: "dt" }, { classGroupId: "jss2", subjectId: "math" }];
test("JSS 1 Data Processing and JSS 2 Mathematics select their exact returned pairs", () => {
  for (const pair of allowed) assert.deepEqual(resolve(pair, allowed, setup), { kind: "selected", pair });
});
test("the assessment subject dropdown filters by the exact active class-subject pair", () => {
  const workspace = readFileSync(new URL("../src/components/assessments/assessment-workspace.tsx", import.meta.url), "utf8");
  assert.match(workspace, /setup\.subjects\.filter\(\(subject\) =>[\s\S]*allowedPairs[\s\S]*pair\.classGroupId === classGroupId && pair\.subjectId === subject\.id/);
  assert.match(workspace, /allowedPairs\.some\(\(pair\) => pair\.classGroupId === classGroupId && pair\.subjectId === subjectId\)/);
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
