import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
const setup = readFileSync(new URL("../../../backend/src/SchoolPlatform.Api/Endpoints/AssessmentSetupEndpoints.cs", import.meta.url), "utf8");
test("teacher assessment setup uses current assigned pairs without the custom-offering intersection", () => {
  const assignmentQuery = setup.slice(setup.indexOf("var teacherAssignments"), setup.indexOf("var allowedClassIds"));
  assert.match(assignmentQuery, /staff.UserId == currentUser.UserId/);
  assert.match(assignmentQuery, /assignment.AcademicSessionId == currentSession.Id/);
  assert.match(assignmentQuery, /assignment.IsActive/);
  assert.doesNotMatch(assignmentQuery, /UsesCustomSubjectOffering/);
  const visible = setup.slice(setup.indexOf("var visiblePairs"), setup.indexOf("var visibleSubjectIds"));
  assert.match(visible, /: teacherAssignments\s*\.Distinct\(\)/);
  assert.doesNotMatch(visible, /offeredPairs.Any/);
});
