import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
const source = readFileSync(new URL("../src/components/teacher/class-timetable.tsx", import.meta.url), "utf8");
const js = ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
const compiled = { exports: {} };
new Function("require", "module", "exports", js)(createRequire(import.meta.url), compiled, compiled.exports);
const lesson = (classGroupId, className, dayOfWeek, periodNumber, subjectName) => ({ classGroupId, className, dayOfWeek, periodNumber, subjectName, subjectId: subjectName, startTime: "09:00", endTime: "10:00" });
const input = [lesson("c1", "JSS 1", 2, 2, "Science"), lesson("c2", "JSS 2", "Monday", 1, "Math"), lesson("c1", "JSS 1", 1, 2, "English"), lesson("c1", "JSS 1", 1, 1, "Math"), lesson("c1", "JSS 1", 1, 1, "Math")];
test("one table per class retains all entries including duplicates in lesson order", () => {
  const groups = compiled.exports.groupLessonsByClass(input);
  assert.deepEqual(groups.map(g => g.name), ["JSS 1", "JSS 2"]);
  assert.deepEqual(groups[0].lessons.map(x => x.lesson.subjectName), ["Math", "Math", "English", "Science"]);
  assert.equal(groups.flatMap(g => g.lessons).length, input.length);
  const html = renderToStaticMarkup(React.createElement(compiled.exports.ClassTimetables, { lessons: input }));
  assert.equal((html.match(/<table/g) ?? []).length, 2);
  assert.equal((html.match(/<tbody>/g) ?? []).length, 2);
  assert.match(html, /Timetable for JSS 1/);
  assert.match(html, /Monday/);
});
test("assigned classes with no lessons stay visible without inventing a schedule", () => {
  const classes = [{ id: "c1", name: "JSS 1" }, { id: "c3", name: "JSS 3" }, { id: "c4", name: "SS 1" }];
  const groups = compiled.exports.groupLessonsByClass(input, classes);
  assert.deepEqual(groups.map(group => group.name), ["JSS 1", "JSS 2", "JSS 3", "SS 1"]);
  const html = renderToStaticMarkup(React.createElement(compiled.exports.ClassTimetables, { lessons: input, classes }));
  assert.match(html, /JSS 3/);
  assert.match(html, /SS 1/);
  assert.equal((html.match(/No lessons scheduled for you/g) ?? []).length, 2);
  assert.equal((html.match(/<table/g) ?? []).length, 2);
});

test("teacher timetable view uses the grouped tables", () => {
  const view = readFileSync(new URL("../src/components/teacher/teacher-portal-view.tsx", import.meta.url), "utf8");
  assert.match(view, /<ClassTimetables lessons=\{data.timetable\} classes=\{data.classes\} \/>/);
});
