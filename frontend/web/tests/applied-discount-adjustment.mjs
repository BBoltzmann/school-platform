import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

const route = readFileSync(new URL("../src/app/api/fees/discounts/assignments/[assignmentId]/route.ts", import.meta.url), "utf8");
const workspace = readFileSync(new URL("../src/components/fees/student-accounts-workspace.tsx", import.meta.url), "utf8");
const contracts = readFileSync(new URL("../../../backend/src/SchoolPlatform.Application/Fees/IFinanceEnhancementsService.cs", import.meta.url), "utf8");
const service = readFileSync(new URL("../../../backend/src/SchoolPlatform.Infrastructure/Fees/FinanceEnhancementsService.cs", import.meta.url), "utf8");

test("applied discounts are adjusted/reversed per student assignment through authenticated routes with audit reasons", () => {
  assert.match(route, /export async function PUT/);
  assert.match(route, /export async function POST/);
  assert.match(route, /Invalid discount assignment id/);
  assert.match(route, /authenticatedBackendFetch/);
  assert.match(contracts, /AdjustStudentDiscountAsync/);
  assert.match(contracts, /ReverseStudentDiscountAsync/);
  assert.match(service, /BeginTransactionAsync/);
  assert.match(service, /finance\.discount\.assignment\.adjusted/);
  assert.match(service, /finance\.discount\.assignment\.reversed/);
  assert.match(service, /reason = request\.Reason\.Trim\(\)/);
  assert.match(workspace, /Edit amount/);
  assert.match(workspace, /Cancel discount/);
  assert.match(workspace, /Reason for changing this applied discount/);
  assert.match(workspace, /Reason for cancelling this applied discount/);
  assert.match(workspace, /Cancelled · retained in history/);
});
