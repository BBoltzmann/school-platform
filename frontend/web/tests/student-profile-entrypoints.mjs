import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
const portal = "app/app/[tenantSlug]/(portal)";

test("both finance destinations require the same permission as their pages", () => {
  const navigation = read("components/navigation/admin-navigation.ts");
  for (const route of ["finance", "fees-management"]) {
    assert.match(navigation, new RegExp(`href: "${route}",\\s+permission: "finance.read"`));
  }
  assert.match(read(`${portal}/layout.tsx`), /permissions=\{session\.permissions\}/);
});

test("student profile billing uses a pinned account and rejects invalid selections", () => {
  const profile = read(`${portal}/students/[id]/page.tsx`);
  assert.match(profile, /canViewBilling &&[\s\S]*?studentId=\$\{encodeURIComponent\(student\.id\)\}/);
  const accounts = read(`${portal}/fees-management/student-accounts/page.tsx`);
  assert.match(accounts, /await requireFinanceAccess[\s\S]*?setup\.students\.some[\s\S]*?notFound\(\)/);
  assert.match(accounts, /scopedStudentId=\{studentId\}/);
  const workspace = read("components/fees/student-accounts-workspace.tsx");
  assert.match(workspace, /scopedStudentId \?\? setup\.students\[0\]/);
  assert.match(workspace, /if \(scopedStudentId\) return;/);
});

test("charge corrections have confirmation, stale-amount check, and read-only history UI", () => {
  const workspace = read("components/fees/student-accounts-workspace.tsx");
  assert.match(workspace, /window\.confirm\([\s\S]*?expectedAmount: charge\.amount/);
  assert.match(workspace, /Charge Correction History/);
  assert.match(workspace, /entry\.previousAmount[\s\S]*?entry\.effectiveAmount/);
  assert.match(workspace, /entry\.reason[\s\S]*?entry\.actorId/);
});
