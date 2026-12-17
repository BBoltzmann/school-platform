import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import ts from "typescript";
import React, { act } from "react";

test("assessment workspace requests and renders the selected Mathematics class roster", async () => {
  const dom = new JSDOM("<!doctype html><div id='root'></div>", { url: "http://localhost/" });
  const previous = { window: globalThis.window, document: globalThis.document, navigator: globalThis.navigator, fetch: globalThis.fetch };
  globalThis.window = dom.window; globalThis.document = dom.window.document;
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: dom.window.navigator });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const require = createRequire(import.meta.url);
  const { createRoot } = require("react-dom/client");
  const source = readFileSync(new URL("../src/components/assessments/assessment-workspace.tsx", import.meta.url), "utf8");
  const js = ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const compiled = { exports: {} };
  const load = name => {
    if (name === "lucide-react") return new Proxy({}, { get: () => () => null });
    if (name === "@/components/ui/button") return { Button: ({ children, onClick, disabled }) => React.createElement("button", { onClick, disabled }, children) };
    if (name === "@/components/academics/term-schedule-notice") return { TermScheduleNotice: () => null };
    return require(name);
  };
  new Function("require", "module", "exports", js)(load, compiled, compiled.exports);
  const requested = [];
  globalThis.fetch = async address => {
    const url = new URL(address, "http://localhost");
    const id = url.searchParams.get("classGroupId");
    requested.push([url.pathname, id, url.searchParams.get("subjectId")]);
    const data = url.pathname === "/api/assessments" ? [{ id: "assessment", title: "Quiz", type: "Test", maximumScore: 20, weightPercentage: 10 }]
      : { classGroupName: id === "jss1" ? "JSS 1" : "JSS 2", subjectName: "Mathematics", classGroupId: id, subjectId: "math", academicTermId: "term", isComplete: false, configuredWeightTotal: 10, assessments: [{ assessmentId:"assessment", type:"Test", title:"Quiz", maximumScore:20, weightPercentage:10 }], students: [{ studentId: id, studentName: id === "jss1" ? "Ada One" : "Bola Two", admissionNumber: id, scores: [], totalWeightedScore: 0 }] };
    return { ok: true, status: 200, json: async () => data };
  };
  const setup = { terms: [{ id: "term", name: "Term" }], classes: [{ id: "jss1", name: "JSS 1", academicLevelName: "Junior" }, { id: "jss2", name: "JSS 2", academicLevelName: "Junior" }], subjects: [{ id: "math", name: "Mathematics" }] };
  const pairs = [{ classGroupId: "jss1", subjectId: "math" }, { classGroupId: "jss2", subjectId: "math" }];
  const root = createRoot(document.getElementById("root"));
  try {
    for (const [id, expected, absent] of [["jss1", "Ada One", "Bola Two"], ["jss2", "Bola Two", "Ada One"]]) {
      await act(async () => { root.render(React.createElement(compiled.exports.AssessmentWorkspace, { key: id, setup, allowedPairs: pairs, initialSelection: { classGroupId: id, subjectId: "math" }, allowDelete: false })); });
      assert.match(document.body.textContent, new RegExp(expected));
      assert.doesNotMatch(document.body.textContent, new RegExp(absent));
      assert.match(document.body.textContent, /No active Exam component is configured/);
      assert.match(document.body.textContent, /Weighted subtotal/);
      assert.ok(requested.some(([path, classId, subjectId]) => path === "/api/assessments/gradebook" && classId === id && subjectId === "math"));
    }
  } finally {
    await act(async () => root.unmount()); dom.window.close();
    globalThis.window = previous.window; globalThis.document = previous.document; globalThis.fetch = previous.fetch;
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: previous.navigator });
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  }
});
