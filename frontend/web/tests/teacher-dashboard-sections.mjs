import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
const source = readFileSync(new URL("../src/components/teacher/teacher-portal-view.tsx", import.meta.url), "utf8");
test("dashboard has one Classes / Subjects section while Subjects remains separately navigable", () => {
  assert.match(source, /section === "dashboard" \? "Classes \/ Subjects" : "My Classes"/);
  assert.match(source, /section === "subjects" && <section/);
  assert.doesNotMatch(source, /section === "dashboard" \|\| section === "subjects"/);
  assert.match(source, /You teach: \{item.subjects.join/);
});
