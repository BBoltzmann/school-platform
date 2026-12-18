import { test, expect } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

type ExpectedOverview = {
  session: string;
  term: string;
  billed: number;
  cash: number;
  allocated: number;
  unallocated: number;
  outstanding: number;
  collectionRate: number;
  studentsOwing: number;
  fullyPaidStudents: number;
  studentAccountCount: number;
  accounting?: {
    grossCharges: number;
    discounts: number;
    debitAdjustments: number;
    creditAdjustments: number;
    netCharges: number;
    allocatedPayments: number;
    unallocatedPayments: number;
    preAdjustmentOutstanding: number;
    studentCreditSurplus: number;
    portfolioNetPosition: number;
  };
  tuition?: { billed: number; allocated: number; outstanding: number };
  sports?: { billed: number; allocated: number; outstanding: number };
};

type Fixture = {
  tenant: string;
  password: string;
  adminEmail: string;
  teacherEmail: string;
  teacherPassword: string;
  sessionId: string;
  termId: string;
  termName: string;
  termTwoId: string;
  termTwoName: string;
  pastSessionId: string;
  pastSessionName: string;
  pastTermId: string;
  pastTermName: string;
  foreignSessionId: string;
  foreignTermId: string;
  expected: {
    current: ExpectedOverview;
    previous: ExpectedOverview;
    termTwo: ExpectedOverview;
  };
  students: {
    ada: { id: string; name: string; admissionNumber: string };
    ayo: { id: string; name: string; admissionNumber: string };
  };
};

const fixture = JSON.parse(readFileSync(join(process.cwd(), "e2e", "finance-fixture.json"), "utf8")) as Fixture;
const baseURL = process.env.E2E_BASE_URL ?? "http://localhost:3000";
const slug = fixture.tenant;

async function fetchOverview(page: import("@playwright/test").Page, sessionId: string, termId: string) {
  return page.evaluate(async ({ sessionId, termId }) => {
    const response = await fetch(`/api/fees/overview?academicSessionId=${sessionId}&academicTermId=${termId}`);
    return { status: response.status, body: await response.json() };
  }, { sessionId, termId });
}

function checkIndependentTotals(actual: Record<string, unknown>, expected: ExpectedOverview) {
  const checks: Array<[string, keyof ExpectedOverview, string]> = [
    ["billed", "billed", "totalBilled"],
    ["cash", "cash", "totalCollected"],
    ["allocated", "allocated", "collectionsByFeeItem"],
    ["unallocated", "unallocated", "creditBalance"],
    ["outstanding", "outstanding", "totalOutstanding"],
    ["collectionRate", "collectionRate", "collectionRate"],
    ["studentsOwing", "studentsOwing", "studentsOwing"],
    ["fullyPaidStudents", "fullyPaidStudents", "fullyPaidStudents"],
    ["studentAccountCount", "studentAccountCount", "studentAccountCount"],
  ];
  for (const [label, expectedKey, actualKey] of checks) {
    const actualValue = actual[actualKey];
    if (label === "allocated") {
      const collections = actual.collectionsByFeeItem as Array<{ totalCollected: number }> | undefined;
      const calculated = collections?.reduce((sum, item) => sum + Number(item.totalCollected), 0) ?? 0;
      expect(calculated, `${label} for ${expected.session}/${expected.term}`).toBeCloseTo(expected[expectedKey] as number, 2);
    } else {
      expect(Number(actualValue), `${label} for ${expected.session}/${expected.term}`).toBeCloseTo(expected[expectedKey] as number, 2);
    }
  }
  const collections = actual.collectionsByFeeItem as Array<{ feeItemName: string; totalBilled: number; totalCollected: number; totalOutstanding: number }> | undefined;
  for (const name of ["tuition", "sports"] as const) {
    const expectedItem = expected[name];
    if (!expectedItem) continue;
    const actualItem = collections?.find(item => item.feeItemName.toLowerCase() === name);
    expect(actualItem, `${name} breakdown`).toBeDefined();
    expect(actualItem!.totalBilled).toBeCloseTo(expectedItem.billed, 2);
    expect(actualItem!.totalCollected).toBeCloseTo(expectedItem.allocated, 2);
    expect(actualItem!.totalOutstanding).toBeCloseTo(expectedItem.outstanding, 2);
  }
}

async function signIn(page: import("@playwright/test").Page, email: string, password: string, portal: "admin" | "staff") {
  const consoleErrors: string[] = [];
  page.on("console", msg => { if (msg.type() === "error") consoleErrors.push(msg.text().slice(0, 300)); });
  page.on("pageerror", err => consoleErrors.push(`pageerror: ${String(err).slice(0, 300)}`));
  page.on("response", async response => {
    if (response.url().includes("/api/auth/login")) {
      const text = await response.text().catch(() => "(body unreadable)");
      consoleErrors.push(`login response: HTTP ${response.status()} ${text.slice(0, 400)}`);
    }
  });
  const failedRequests: string[] = [];
  page.on("requestfailed", request => failedRequests.push(`${request.method()} ${request.url()} :: ${request.failure()?.errorText ?? "unknown"}`));

  await page.goto(`/schools/${slug}/${portal}/login`);
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: /sign in/i }).click();
  try {
    await page.waitForURL(url => url.pathname.includes(`/app/${slug}/`), { timeout: 120_000 });
  } catch {
    const body = await page.locator("body").innerText().catch(() => "(body unreadable)");
    const errors = await page.locator("[role=alert], .border-red-200").allInnerTexts().catch(() => []);
    throw new Error(`Sign-in did not reach the portal. URL=${page.url()} body=${JSON.stringify(body.slice(0, 1200))} errors=${JSON.stringify(errors.slice(0, 600))} console=${JSON.stringify(consoleErrors.slice(0, 600))} failedRequests=${JSON.stringify(failedRequests.slice(0, 600))}`);
  }
}

test("Finance opens its dashboard while Fees Management remains the billing workspace", async ({ browser }) => {
  test.setTimeout(180_000);
  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, fixture.adminEmail, fixture.password, "admin");
  await page.goto(`/app/${slug}/dashboard`);
  await page.getByRole("button", { name: "Open navigation" }).click();
  await page.getByRole("link", { name: "Finance", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/app/${slug}/finance`));
  await expect(page.getByRole("heading", { name: "Finance Dashboard" })).toBeVisible();
  await expect(page.getByText(/Fee-type collections are payments allocated to charges/)).toBeVisible();
  await expect(page.getByRole("figure", { name: /Collections by fee type breakdown/ })).toBeVisible();
  await expect(page.getByRole("figure", { name: /Outstanding balance by fee type/ }).first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Net Payable Reconciliation" })).toBeVisible();
  await expect(page.getByRole("img", { name: /Net payable reconciliation/ })).toBeVisible();
  await expect(page.getByText("Allocated payments settling net charges").last()).toBeVisible();
  await expect(page.getByText("Positive outstanding receivables").last()).toBeVisible();
  await expect(page.getByRole("img", { name: /Net payable reconciliation/ })).toHaveAttribute("aria-label", /Student credits are excluded from settled charges/);
  await expect(page.getByText(/260,000\.25/).first()).toBeVisible();
  await expect(page.getByText(/230,000\.10/).first()).toBeVisible();
  const screenshotValues = await page.locator("body").innerText();
  const apiDiagnostic = await fetchOverview(page, fixture.sessionId, fixture.termId);
  console.info(`[finance-e2e] headline accounting API=${JSON.stringify({ status: apiDiagnostic.status, totalBilled: apiDiagnostic.body.totalBilled, totalCollected: apiDiagnostic.body.totalCollected, totalOutstanding: apiDiagnostic.body.totalOutstanding, creditBalance: apiDiagnostic.body.creditBalance, netPayable: apiDiagnostic.body.netPayable, settledCharges: apiDiagnostic.body.settledCharges, unallocatedCashApplied: apiDiagnostic.body.unallocatedCashApplied })} visible=${JSON.stringify(screenshotValues.split("\n").filter(line => /60,000|70,000|Outstanding|Credit/i.test(line)).slice(0, 30))}`);
  await expect(page.getByText("Unallocated cash").first()).toBeVisible();
  await expect(page.getByText(/40,000\.00/).first()).toBeVisible();
  const tuitionRow = page.getByRole("row").filter({ hasText: "Tuition" });
  await expect(tuitionRow).toContainText("220,000.25");
  await expect(tuitionRow).toContainText("190,000.10");
  await expect(tuitionRow).toContainText("30,000.15");
  await expect(page.getByText(/Reconciliation: net change from fee-level balances to positive student-account receivables/)).toBeVisible();
  await expect(page.getByText(/10,000\.00/).first()).toBeVisible();
  const currentCollectionsTable = page.getByRole("table").filter({ hasText: "Fee type" });
  await expect(currentCollectionsTable.getByRole("columnheader", { name: "Pre-adjustment outstanding" })).toBeVisible();
  const currentCollectionsTotal = currentCollectionsTable.getByRole("row").last();
  await expect(currentCollectionsTotal).toContainText(/190,000\.10/); // allocated, not cash including the ₦40k overpayment
  await expect(currentCollectionsTotal).toContainText(/60,000\.15/); // post-adjustment positive student receivables
  await expect(currentCollectionsTotal).toContainText(/73\.1%/); // allocated / gross billed, not cash / gross billed

  const sessionFilter = page.getByLabel("Academic Session");
  const termFilter = page.getByLabel("Academic Term");
  await expect(sessionFilter).toHaveValue(fixture.sessionId);
  await expect(termFilter).toHaveValue(fixture.termId);
  const currentActual = await fetchOverview(page, fixture.sessionId, fixture.termId);
  expect(currentActual.status).toBe(200);
  expect(currentActual.body.academicSessionId).toBe(fixture.sessionId);
    expect(currentActual.body.academicTermId).toBe(fixture.termId);
  checkIndependentTotals(currentActual.body as Record<string, unknown>, fixture.expected.current);
  expect(currentActual.body.netPayable).toBeCloseTo(247000.25, 2);
  expect(currentActual.body.settledCharges).toBeCloseTo(187000.10, 2);
  expect(currentActual.body.unallocatedCashApplied).toBeCloseTo(0, 2);
  expect(Number(currentActual.body.netPayable)).toBeCloseTo(Number(currentActual.body.settledCharges) + Number(currentActual.body.totalOutstanding) + Number(currentActual.body.unallocatedCashApplied), 2);
  // Old frontend callers send only academicTermId; the new BFF/API retains that current-session path.
  const legacyTermOnly = await page.evaluate(async termId => {
    const response = await fetch(`/api/fees/overview?academicTermId=${termId}`);
    return { status: response.status, body: await response.json() };
  }, fixture.termId);
  expect(legacyTermOnly.status).toBe(200);
  expect(legacyTermOnly.body.academicSessionId).toBe(fixture.sessionId);
  checkIndependentTotals(legacyTermOnly.body as Record<string, unknown>, fixture.expected.current);
  const accounting = fixture.expected.current.accounting!;
  expect(accounting.grossCharges - accounting.discounts + accounting.debitAdjustments - accounting.creditAdjustments).toBe(accounting.netCharges);
  expect(accounting.grossCharges - accounting.allocatedPayments).toBe(accounting.preAdjustmentOutstanding);
  expect(accounting.netCharges - accounting.allocatedPayments - accounting.unallocatedPayments).toBeCloseTo(accounting.portfolioNetPosition, 2);
  expect(fixture.expected.current.outstanding - accounting.studentCreditSurplus).toBeCloseTo(accounting.portfolioNetPosition, 2);
  const topOutstanding = currentActual.body.topOutstanding as Array<{ admissionNumber: string; totalCharges: number; totalPaid: number; outstandingBalance: number }>;
  expect(topOutstanding).toEqual([expect.objectContaining({ admissionNumber: fixture.students.ada.admissionNumber, totalCharges: 160000.25, totalPaid: 90000.10, outstandingBalance: 60000.15 })]);

  // The API requires the session and term to belong together and to this tenant.
  const wrongSessionStatus = await page.evaluate(async ({ sessionId, termId }) => {
    const response = await fetch(`/api/fees/overview?academicSessionId=${sessionId}&academicTermId=${termId}`);
    return response.status;
  }, { sessionId: fixture.sessionId, termId: fixture.pastTermId });
  expect(wrongSessionStatus).toBe(400);
  const foreignTermStatus = await page.evaluate(async ({ sessionId, termId }) => {
    const response = await fetch(`/api/fees/overview?academicSessionId=${sessionId}&academicTermId=${termId}`);
    return response.status;
  }, { sessionId: fixture.sessionId, termId: fixture.foreignTermId });
  expect(foreignTermStatus).toBe(400);

  // Selecting the previous session discards Term 1's selection and uses only its own terms and ledger.
  await sessionFilter.selectOption(fixture.pastSessionId);
  await expect(termFilter).toHaveValue(fixture.pastTermId);
  const configuredContext = await page.evaluate(async () => {
    const response = await fetch("/api/academics/setup");
    return response.json();
  });
  expect(configuredContext.currentSession.id).toBe(fixture.sessionId);
  const previousActual = await fetchOverview(page, fixture.pastSessionId, fixture.pastTermId);
  expect(previousActual.status).toBe(200);
  expect(previousActual.body.academicSessionId).toBe(fixture.pastSessionId);
  expect(previousActual.body.academicTermId).toBe(fixture.pastTermId);
  checkIndependentTotals(previousActual.body as Record<string, unknown>, fixture.expected.previous);
  await expect(page.getByText(/110,000\.00/).first()).toBeVisible();
  await expect(page.getByText(/60,000\.00/).first()).toBeVisible();
  await expect(page.getByText(/50,000\.00/).first()).toBeVisible();
  await expect(page.getByText(/0\.00/).first()).toBeVisible();
  const pastTuitionRow = page.getByRole("row").filter({ hasText: "Tuition" });
  await expect(pastTuitionRow).toContainText("70,000.00");
  await expect(pastTuitionRow).toContainText("20,000.00");
  await expect(pastTuitionRow).toContainText("50,000.00");
  const pastSportsRow = page.getByRole("row").filter({ hasText: "Sports" });
  await expect(pastSportsRow).toContainText("40,000.00");
  await expect(pastSportsRow).toContainText("40,000.00");
  await expect(pastSportsRow).toContainText("0.00");

  await sessionFilter.selectOption(fixture.sessionId);
  await expect(termFilter).toHaveValue(fixture.termId);
  await expect(page.getByText(/260,000\.25/).first()).toBeVisible();
  const returnedCurrent = page.getByRole("table").filter({ hasText: "Fee type" });
  await expect(returnedCurrent.getByRole("row").last()).toContainText(/60,000\.15/);

  // Term 2 carries its own fictional payment. Term 1's cash and credit figures must not include it.
  await termFilter.selectOption({ label: fixture.termTwoName });
  const termTwoActual = await fetchOverview(page, fixture.sessionId, fixture.termTwoId);
  expect(termTwoActual.status).toBe(200);
  expect(termTwoActual.body.academicSessionId).toBe(fixture.sessionId);
  expect(termTwoActual.body.academicTermId).toBe(fixture.termTwoId);
  checkIndependentTotals(termTwoActual.body as Record<string, unknown>, fixture.expected.termTwo);
  const snapshots = [
    { label: "Current session / Term 1", expected: fixture.expected.current, actual: currentActual.body },
    { label: "Previous session / Past Term", expected: fixture.expected.previous, actual: previousActual.body },
    { label: "Current session / Term 2", expected: fixture.expected.termTwo, actual: termTwoActual.body },
  ].map(row => {
    const actual = row.actual as Record<string, unknown>;
    const breakdown = actual.collectionsByFeeItem as Array<{ feeItemName: string; totalBilled: number; totalCollected: number; totalOutstanding: number }> | undefined;
    return {
      period: row.label,
      sessionId: row.expected.session,
      termId: row.expected.term,
      expected: row.expected,
      actual: {
        billed: actual.totalBilled,
        cash: actual.totalCollected,
        allocated: breakdown?.reduce((sum, item) => sum + item.totalCollected, 0) ?? 0,
        unallocated: actual.creditBalance,
        outstanding: actual.totalOutstanding,
        collectionRate: actual.collectionRate,
        studentsOwing: actual.studentsOwing,
        fullyPaidStudents: actual.fullyPaidStudents,
        studentAccountCount: actual.studentAccountCount,
        feeItems: breakdown,
      },
    };
  });
  writeFileSync(join(process.cwd(), "e2e", "finance-reconciliation.json"), JSON.stringify(snapshots, null, 2));
  await expect(page.getByText(/12\.34/).last()).toBeVisible();
  await expect(page.getByText(/40,000\.00/)).toHaveCount(0);
  await expect(page.getByText(/260,000\.25/)).toHaveCount(0);
  await expect(page.getByText(/60,000\.15/)).toHaveCount(0);
  await termFilter.selectOption({ label: fixture.termName });
  await expect(page.getByText(/230,000\.10/).first()).toBeVisible();

  await page.route("**/api/fees/overview*", async route => {
    const response = await route.fetch();
    const payload = await response.json();
    delete payload.collectionsByFeeItem;
    await route.fulfill({ response, json: payload });
  });
  await page.goto(`/app/${slug}/finance`);
  await expect(page.getByText("Fee-type breakdown unavailable.")).toBeVisible();
  await expect(page.getByText("Total Billed")).toBeVisible();
  await expect(page.getByText("Collected", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Outstanding", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Student Credit")).toBeVisible();
  await page.unrouteAll();

  await page.goto(`/app/${slug}/finance`);
  await expect(page.getByRole("heading", { name: "Finance Dashboard" })).toBeVisible();
  await context.close();
});

test("users without finance access cannot open Finance or Fees Management", async ({ browser }) => {
  test.setTimeout(180_000);
  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, fixture.teacherEmail, fixture.teacherPassword, "staff");

  await page.goto(`/app/${slug}/fees-management`);
  await expect(page).toHaveURL(new RegExp(`/app/${slug}/dashboard`));

  await page.goto(`/app/${slug}/finance`);
  await expect(page).toHaveURL(new RegExp(`/app/${slug}/dashboard`));
  await context.close();
});

test("signed-in admin completes the student discount flow end to end", async ({ browser }) => {
  test.setTimeout(180_000);
  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, fixture.adminEmail, fixture.password, "admin");

  await page.goto(`/app/${slug}/fees-management/discounts`);
  await expect(page.getByRole("heading", { name: "Add discount" })).toBeVisible();

  await page.getByPlaceholder("Name", { exact: true }).fill("Browser Discount");
  await page.getByPlaceholder("Fixed amount", { exact: true }).fill("15000");
  await page.getByRole("button", { name: "Create discount" }).click();
  await expect(page.getByText("Discount definition created.")).toBeVisible();
  const definitionRow = page.locator("div.border-b.py-3").filter({ hasText: "Browser Discount" });
  const editResponses: string[] = [];
  page.on("response", response => { if (response.url().includes("/api/fees/discounts/")) editResponses.push(`${response.status()} ${response.url()}`); });
  console.info("[finance-e2e] opening discount editor");
  await definitionRow.getByRole("button", { name: "Edit" }).click();
  await page.getByLabel("Edit fixed amount").fill("20000");
  console.info("[finance-e2e] submitting discount definition update");

  // Editing switches the definition row into a form; scope the action to the
  // accessible control rather than a presentation-class selector that can stop
  // matching after React replaces the row contents.
  const saveButton = page.getByRole("button", { name: "Save changes" });
  await expect(saveButton).toBeVisible();
  await expect(saveButton).toBeEnabled();
  await saveButton.click({ timeout: 10_000 });

  await expect(page.getByRole("alert").filter({ hasText: "Confirm updating Browser Discount to 20,000" })).toBeVisible();
  await page.getByRole("button", { name: "Confirm discount update" }).click();
  console.info(`[finance-e2e] update click returned; responses=${JSON.stringify(editResponses)}`);
  await expect(page.getByText("Discount definition updated. Previously applied amounts are unchanged.")).toBeVisible();
  await expect(definitionRow).toContainText("20,000");

  const discountSelect = page.locator("select").filter({ has: page.locator("option", { hasText: "Choose discount" }) });
  await expect(discountSelect.locator("option", { hasText: "Browser Discount" })).toBeAttached();
  await discountSelect.selectOption({ label: "Browser Discount" });
  await expect(page.getByText(/Configured fixed amount/)).toBeVisible();

  const picker = page.getByPlaceholder("Search by name or admission number", { exact: true });
  await picker.click();
  await picker.fill("Ada");
  const option = page.getByRole("option", { name: /Ada Lovelace/ }).first();
  await expect(option).toBeVisible();
  await option.click();

  await expect(page.getByText(/Configured fixed amount/)).toBeVisible();
  await page.getByRole("button", { name: "Preview" }).click();
  await expect(page.getByText(/1 students/)).toBeVisible();
  await expect(page.getByText(/20,000 each/)).toBeVisible();
  const applyResponsePromise = page.waitForResponse(response => response.url().includes("/api/fees/discounts/apply") && response.request().method() === "POST");
  await page.getByRole("button", { name: "Confirm and apply" }).click();
  const applyResponse = await applyResponsePromise;
  expect(applyResponse.request().postDataJSON().idempotencyKey).toMatch(/^[0-9a-f-]{36}$/i);
  const applyResponseBody = await applyResponse.text();
  console.info(`[finance-e2e] apply response status=${applyResponse.status()} body=${applyResponseBody.slice(0, 500)}`);
  expect(applyResponse.status(), `Discount apply BFF response: ${applyResponseBody}`).toBe(200);
  await expect(page.getByText(/Discount applied to 1 student/)).toBeVisible();

  await page.goto(`/app/${slug}/fees-management/student-accounts`);
  const accountPicker = page.getByPlaceholder("Search students by name, class or number", { exact: true });
  await accountPicker.click();
  await accountPicker.fill("Ada");
  await page.getByRole("option", { name: /Ada Lovelace/ }).first().click();
  await page.getByRole("button", { name: "View Account" }).click();
  const rows = page.getByTestId("applied-discount").filter({ hasText: "Browser Discount —" });
  const active = rows.filter({ hasText: "Active" });
  await expect(active).toContainText("₦20,000");
  const outstandingValue = async () => Number((await page.getByTestId("metric-outstanding").innerText()).replace(/[^0-9]/g, ""));
  const paidValue = await page.getByTestId("metric-paid").innerText();
  const originalBalanceWithAppliedDiscount = await outstandingValue();
  const editAnswers = ["25000", "Approved increase for browser verification"];
  const editDialog = async (dialog: import("@playwright/test").Dialog) => { await dialog.accept(editAnswers.shift() ?? ""); };
  page.on("dialog", editDialog);
  await active.getByRole("button", { name: "Edit amount" }).click();
  await page.off("dialog", editDialog);
  await expect(active).toContainText("₦25,000");
  await expect.poll(outstandingValue).toBe(originalBalanceWithAppliedDiscount - 5_000);
  await expect(page.getByTestId("metric-paid")).toHaveText(paidValue, { useInnerText: true });
  const cancelDialog = async (dialog: import("@playwright/test").Dialog) => { await dialog.accept("Approved cancellation for browser verification"); };
  page.on("dialog", cancelDialog);
  await active.getByRole("button", { name: "Cancel discount" }).click();
  await page.off("dialog", cancelDialog);
  await expect(rows.filter({ hasText: "Cancelled · retained in history" })).toHaveCount(2);
  await expect(active).toHaveCount(0);
  await expect.poll(outstandingValue).toBe(originalBalanceWithAppliedDiscount + 20_000);
  await expect(page.getByTestId("metric-paid")).toHaveText(paidValue, { useInnerText: true });

  const reapplyDialog = async (dialog: import("@playwright/test").Dialog) => {
    if (dialog.message().startsWith("Enter the discount id")) {
      const match = dialog.message().match(/([0-9a-f-]{36}) — Browser Discount/i);
      await dialog.accept(match?.[1] ?? "");
    } else await dialog.accept("20000");
  };
  page.on("dialog", reapplyDialog);
  await page.getByRole("button", { name: "Add discount" }).click();
  await page.off("dialog", reapplyDialog);
  await expect(active).toContainText("₦20,000");
  await expect.poll(outstandingValue).toBe(originalBalanceWithAppliedDiscount);
  await expect(page.getByTestId("metric-paid")).toHaveText(paidValue, { useInnerText: true });

  await page.goto(`/app/${slug}/fees-management/student-accounts`);
  const secondPicker = page.getByPlaceholder("Search students by name, class or number", { exact: true });
  await secondPicker.click();
  await secondPicker.fill("Ayo");
  await page.getByRole("option", { name: /Ayo Obi/ }).first().click();
  await page.getByRole("button", { name: "View Account" }).click();
  await expect(page.getByRole("heading", { name: /Ayo Obi/ })).toBeVisible();
  await expect(page.getByText("Browser Discount")).toHaveCount(0);

  await context.close();
});

test("cash statement combines fee receipts and non-fee income with expenses and audited voids", async ({ page }) => {
  await signIn(page, fixture.adminEmail, fixture.password, "admin");
  await page.goto(`/app/${slug}/finance`);
  await expect(page.getByRole("heading", { name: "Income & Expenditure" })).toBeVisible();
  const today = await page.getByLabel("To (UTC)").inputValue();
  const path = `/api/finance/cash?from=${today}&to=${today}`;
  const baselineResponse = await page.request.get(path);
  expect(baselineResponse.ok()).toBeTruthy();
  const baseline = await baselineResponse.json();
  const income = { requestId: crypto.randomUUID(), date: today, direction: "Income", category: "Bank interest", description: "Synthetic test interest", amount: 75.25 };
  const expense = { ...income, requestId: crypto.randomUUID(), direction: "Expense", category: "Utilities", description: "Synthetic test utilities", amount: 40.50 };
  const first = await page.request.post("/api/finance/cash", { data: income });
  expect(first.ok()).toBeTruthy();
  const retries = await Promise.all([page.request.post("/api/finance/cash", { data: expense }), page.request.post("/api/finance/cash", { data: expense })]);
  expect(retries.every(response => response.ok())).toBeTruthy();
  const [entry, replay] = await Promise.all(retries.map(response => response.json()));
  expect(replay.id).toBe(entry.id);
  expect((await page.request.post("/api/finance/cash", { data: { ...expense, amount: 41 } })).status()).toBe(409);
  await page.getByRole("button", { name: "View cash statement" }).click();
  await expect(page.getByText("Synthetic test utilities")).toBeVisible();
  const statement = await (await page.request.get(path)).json();
  expect(statement.feeIncome).toBe(baseline.feeIncome);
  expect(statement.otherIncome - baseline.otherIncome).toBeCloseTo(75.25, 2);
  expect(statement.expenditure - baseline.expenditure).toBeCloseTo(40.50, 2);
  expect(statement.netCash - baseline.netCash).toBeCloseTo(34.75, 2);
  expect((await page.request.post(`/api/finance/cash/${entry.id}/void`, { data: { reason: "" } })).status()).toBe(400);
  expect((await page.request.post(`/api/finance/cash/${entry.id}/void`, { data: { reason: "Incorrect synthetic voucher" } })).ok()).toBeTruthy();
  const corrected = await (await page.request.get(path)).json();
  expect(corrected.expenditure).toBe(baseline.expenditure);
  expect(corrected.netCash - baseline.netCash).toBeCloseTo(75.25, 2);
  expect(corrected.entries.find((row: { id: string }) => row.id === entry.id)?.voidedAtUtc).toBeTruthy();
});

test("next-session billing previews a class rate and repeat generation leaves charges unchanged", async ({ page }) => {
  await signIn(page, fixture.adminEmail, fixture.password, "admin");
  await page.goto(`/app/${slug}/fees-management/next-session`);
  await page.getByRole("button", { name: "Open navigation" }).click();
  await expect(page.getByRole("navigation", { name: "School portal" }).getByRole("link", { name: "Next Session Billing" })).toHaveAttribute("aria-current", "page");
  await page.getByRole("button", { name: "Close navigation" }).click();
  await page.getByLabel("Destination session").selectOption(fixture.sessionId);
  await page.getByLabel("Destination term").selectOption(fixture.termTwoId);
  const classSelect = page.getByLabel("Class", { exact: true });
  const financeClass = await classSelect.locator("option").filter({ hasText: "Finance JSS 1" }).getAttribute("value");
  await classSelect.selectOption(financeClass!);
  await page.getByLabel("Tuition fee item").selectOption({ label: "Tuition" });
  await page.getByLabel("Tuition per student").fill("5000");
  const preview = page.waitForResponse(response => response.url().endsWith("/api/fees/class-tuition"));
  await page.getByRole("button", { name: "Preview class tuition" }).click();
  const plan = await (await preview).json();
  expect(plan.newCharges).toBeGreaterThan(0);
  expect(plan.newTuition).toBe(plan.newCharges * 5000);
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", { name: "Save rate and generate charges" }).click();
  await expect(page.getByRole("status")).toContainText("Class tuition saved");
  await page.getByRole("button", { name: "Preview class tuition" }).click();
  await expect(page.getByText(/\b0 new charges/)).toBeVisible();
  await page.getByLabel("Source term").selectOption(fixture.termId);
  const before = await fetchOverview(page, fixture.sessionId, fixture.termTwoId);
  const carryPreview = page.waitForResponse(response => response.url().endsWith("/api/fees/carry-forward/preview"));
  await page.getByRole("button", { name: "Preview carry-forward" }).click();
  const balances = await (await carryPreview).json();
  expect(balances.debitAmount).toBeGreaterThan(0);
  expect(balances.creditAmount).toBeGreaterThan(0);
  const carriedStudent = balances.students.find((student: { isDebit: boolean }) => student.isDebit);
  const creditStudent = balances.students.find((student: { isDebit: boolean }) => !student.isDebit);
  expect(carriedStudent).toBeDefined();
  expect(creditStudent).toBeDefined();
  const billPath = `/api/fees/students/${carriedStudent.studentId}/bills?academicTermId=${fixture.termTwoId}`;
  const creditBillPath = `/api/fees/students/${creditStudent.studentId}/bills?academicTermId=${fixture.termTwoId}`;
  const billBefore = await (await page.request.get(billPath)).json();
  const creditBillBefore = await (await page.request.get(creditBillPath)).json();
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", { name: "Confirm carry-forward" }).click();
  await expect(page.getByRole("status")).toContainText("Carry-forward completed");
  const billAfterResponse = await page.request.get(billPath);
  expect(billAfterResponse.ok(), await billAfterResponse.text()).toBeTruthy();
  const billAfter = await billAfterResponse.json();
  const carriedLine = billAfter.bill.lines.find((line: { description: string }) => line.description.startsWith("Carry-forward debit"));
  expect(carriedLine).toBeDefined();
  expect(carriedLine.amount).toBeCloseTo(carriedStudent.balance, 2);
  expect(billAfter.bill.debitAdjustments - billBefore.bill.debitAdjustments).toBeCloseTo(carriedStudent.balance, 2);
  expect(billAfter.bill.outstandingBalance - billBefore.bill.outstandingBalance).toBeCloseTo(carriedStudent.balance, 2);
  const creditBillAfterResponse = await page.request.get(creditBillPath);
  expect(creditBillAfterResponse.ok(), await creditBillAfterResponse.text()).toBeTruthy();
  const creditBillAfter = await creditBillAfterResponse.json();
  const carriedCreditLine = creditBillAfter.bill.lines.find((line: { description: string }) => line.description.startsWith("Carry-forward credit"));
  expect(carriedCreditLine).toBeDefined();
  expect(carriedCreditLine.amount).toBeCloseTo(Math.abs(creditStudent.balance), 2);
  const carriedCredit = Math.abs(creditStudent.balance);
  // The carried credit first offsets destination-term charges; only the remainder is a credit balance.
  expect(creditBillAfter.bill.creditAdjustments - creditBillBefore.bill.creditAdjustments).toBeCloseTo(carriedCredit, 2);
  expect(creditBillAfter.bill.outstandingBalance).toBeCloseTo(Math.max(0, creditBillBefore.bill.outstandingBalance - carriedCredit), 2);
  expect(creditBillAfter.bill.creditBalance).toBeCloseTo(Math.max(0, creditBillBefore.bill.creditBalance + carriedCredit - creditBillBefore.bill.outstandingBalance), 2);
  const after = await fetchOverview(page, fixture.sessionId, fixture.termTwoId);
  expect(after.body.totalBilled).toBe(before.body.totalBilled);
  expect(after.body.debitAdjustments - before.body.debitAdjustments).toBeCloseTo(balances.debitAmount, 2);

});

test("student subject overrides are isolated, revision checked, and protected", async ({ browser, page }) => {
  await signIn(page, fixture.adminEmail, fixture.password, "admin");
  const created = await page.request.post("/api/academics/subjects", { data: { name: "Individual Music", code: "IND-MUSIC", category: "Elective" } });
  expect(created.ok()).toBeTruthy();
  const subject = await created.json();
  const path = `/api/students/${fixture.students.ada.id}/subject-offerings`;
  await page.goto(`/app/${slug}/students/${fixture.students.ada.id}`);
  await page.getByRole("button", { name: "Load subject offerings" }).click();
  const row = page.getByRole("listitem").filter({ hasText: "Individual Music" });
  await expect(row.getByText("Not offered", { exact: true })).toBeVisible();
  page.once("dialog", dialog => dialog.accept("Fictional individual elective"));
  await row.getByRole("button", { name: "Add", exact: true }).click();
  await expect(row.getByText("Individual addition", { exact: true })).toBeVisible();

  const result = await (await page.request.get(path)).json();
  const revision = result.subjects.find((item: { id: string }) => item.id === subject.id).revision;
  const other = await (await page.request.get(`/api/students/${fixture.students.ayo.id}/subject-offerings`)).json();
  expect(other.subjects.find((item: { id: string }) => item.id === subject.id).offered).toBe(false);
  const change = { enrollmentId: result.enrollmentId, academicTermId: result.termId, subjectId: subject.id,
    selection: "Exclude", expectedRevision: revision, reason: "Fictional withdrawal from elective" };
  expect((await page.request.post(`/api/students/${fixture.students.ayo.id}/subject-offerings`, { data: change })).status()).toBe(404);
  expect((await page.request.post(path, { data: { ...change, subjectId: crypto.randomUUID() } })).status()).toBe(400);
  const writes = await Promise.all([page.request.post(path, { data: change }), page.request.post(path, { data: change })]);
  const statuses = writes.map(response => response.status()).sort();
  expect(statuses, (await Promise.all(writes.map(response => response.text()))).join(" | ")).toEqual([200, 409]);
  const updated = await (await page.request.get(path)).json();
  expect(updated.history.filter((item: { subjectId: string }) => item.subjectId === subject.id)).toHaveLength(2);
  const anotherTerm = await (await page.request.get(`${path}?termId=${fixture.termTwoId}`)).json();
  expect(anotherTerm.subjects.find((item: { id: string }) => item.id === subject.id).selection).toBe("Inherit");
  const teacherContext = await browser.newContext();
  try {
    const teacher = await teacherContext.newPage();
    await signIn(teacher, fixture.teacherEmail, fixture.teacherPassword, "staff");
    expect((await teacher.request.get(path)).status()).toBe(403);
    expect((await teacher.request.post(path, { data: change })).status()).toBe(403);
  } finally { await teacherContext.close(); }
});

test("report cards persist scoped comments and serve individual and class A4 PDFs", async ({ page, browser }) => {
  const { PDFDocument, PageSizes } = await import("pdf-lib");
  await signIn(page, fixture.adminEmail, fixture.password, "admin");
  const id = fixture.students.ada.id;
  const term = fixture.termId;
  const preview = `/api/students/${id}/report-preview?academicTermId=${term}`;
  const note = "Synthetic report comment: demonstrates steady progress.";
  const initiallyLoaded = await (await page.request.get(preview)).json();
  const initialEdit = { comment: note, checkRevision: true, expectedTeacherRevision: initiallyLoaded.teacherRevision,
    expectedDetailsRevision: initiallyLoaded.detailsRevision, details:{schoolOpened:100,present:98,absent:2,ratings:{Neatness:5,"Verbal fluency":2}} };
  expect((await page.request.put(preview, { data: {...initialEdit, details:{...initialEdit.details, ratings:{Neatness:6}}} })).status()).toBe(400);
  expect((await page.request.put(preview, { data: initialEdit })).status()).toBe(204);
  expect((await page.request.put(preview, { data: {...initialEdit, comment:"Stale teacher form", details:{schoolOpened:90,present:1,absent:0,ratings:{Neatness:1}}} })).status()).toBe(409);
  expect((await page.request.put(preview, { data: { comment:"Old client without revision" } })).status()).toBe(409);
  const principalNote = "Synthetic principal observation: Keep up the good work.";
  const principalEdit = { principalComment: principalNote, checkRevision: true, expectedPrincipalRevision: initiallyLoaded.principalRevision };
  expect((await page.request.put(preview, { data: principalEdit })).status()).toBe(204);
  expect((await page.request.put(preview, { data: {...principalEdit, principalComment:"Stale principal form"} })).status()).toBe(409);
  const reportResponse = await page.request.get(preview);
  expect(reportResponse.ok()).toBeTruthy();
  const report = await reportResponse.json();
  expect(report.teacherComment).toBe(note);
  expect(report.principalComment).toBe(principalNote);
  expect(report.present).toBe(98);
  expect(report.ratings.Neatness).toBe(5);
  expect(report.ratings["Verbal fluency"]).toBe(2);
  const concurrent = { checkRevision:true, expectedTeacherRevision:report.teacherRevision, expectedDetailsRevision:report.detailsRevision,
    details:{schoolOpened:100,present:98,absent:2,ratings:report.ratings} };
  const competing = await Promise.all([
    page.request.put(preview, {data:{...concurrent, comment:"First concurrent fictional observation"}}),
    page.request.put(preview, {data:{...concurrent, comment:"Second concurrent fictional observation"}}),
  ]);
  expect(competing.map(response=>response.status()).sort()).toEqual([204,409]);
  const reloaded = await (await page.request.get(preview)).json();
  expect(["First concurrent fictional observation", "Second concurrent fictional observation"]).toContain(reloaded.teacherComment);
  expect(reloaded.principalComment).toBe(principalNote);
  expect(reloaded.ratings.Neatness).toBe(5);
  expect(reloaded.ratings["Verbal fluency"]).toBe(2);
  const scale = `/api/reports/terms/${term}/grade-scale`;
  const scaleRevision = reloaded.gradeRevision;
  expect((await page.request.put(scale,{data:{checkRevision:true,expectedRevision:scaleRevision,bands:[{minimum:50,grade:"A",description:"Invalid gap"}]}})).status()).toBe(400);
  const bands = [{minimum:75,grade:"A",description:"Excellent"},{minimum:0,grade:"B",description:"Developing"}];
  expect((await page.request.put(scale,{data:{checkRevision:true,expectedRevision:scaleRevision,bands}})).status()).toBe(204);
  const savedScale = await (await page.request.get(preview)).json();
  expect(savedScale.gradeBands).toEqual(bands);
  expect((await page.request.put(scale,{data:{checkRevision:true,expectedRevision:scaleRevision,bands}})).status()).toBe(409);
  expect((await page.request.put(scale,{data:{bands}})).status()).toBe(409);
  const revisedBands = [{minimum:70,grade:"A1",description:"Fictional test"},{minimum:0,grade:"F",description:"Fictional test"}];
  const competitors = await Promise.all([
    page.request.put(scale,{data:{checkRevision:true,expectedRevision:savedScale.gradeRevision,bands:revisedBands}}),
    page.request.put(scale,{data:{checkRevision:true,expectedRevision:savedScale.gradeRevision,bands}}),
  ]);
  expect(competitors.map(response=>response.status()).sort()).toEqual([204,409]);
  const winningScale = await (await page.request.get(preview)).json();
  expect([JSON.stringify(bands),JSON.stringify(revisedBands)]).toContain(JSON.stringify(winningScale.gradeBands));
  const datePath = `/api/reports/terms/${term}/closing-date`;
  const dateUpdate = {date:winningScale.termEnds, checkRevision:true, expectedRevision:winningScale.closingDateRevision};
  expect((await page.request.put(datePath,{data:dateUpdate})).status()).toBe(204);
  expect((await page.request.put(datePath,{data:dateUpdate})).status()).toBe(409);
  const dated = await (await page.request.get(preview)).json();
  expect(dated.termEnds).toBe(winningScale.termEnds);
  expect(dated.closingDateRevision).toBeTruthy();
  const other = await page.request.get(`/api/students/${fixture.students.ayo.id}/report-preview?academicTermId=${term}`);
  expect(other.ok()).toBeTruthy();
  const otherReport = await other.json();
  expect(otherReport.teacherComment).toBeNull();
  expect(otherReport.termEnds).toBe(dated.termEnds);
  expect(otherReport.gradeBands).toEqual(winningScale.gradeBands);
  const url = `/api/reports/report-card?studentId=${id}&academicTermId=${term}`;
  for (const [route, disposition, count] of [[url,"inline",1], [`${url}&download`,"attachment",1],
    [`/api/reports/report-card?classId=${report.classGroupId}&academicTermId=${term}`,"inline",2]] as const) {
    const reply = await page.request.get(route);
    expect(reply.ok(), await reply.text()).toBeTruthy();
    expect(reply.headers()["content-type"]).toBe("application/pdf");
    expect(reply.headers()["content-disposition"]).toContain(disposition);
    const pdf = await PDFDocument.load(await reply.body());
    expect(pdf.getPageCount()).toBe(count);
    for (const p of pdf.getPages()) expect([p.getWidth(),p.getHeight()]).toEqual(PageSizes.A4);
  }
  const anonymous = await browser.newContext();
  expect((await anonymous.request.get(`${baseURL}${url}`)).status()).toBe(401);
  await anonymous.close();
  const teacher = await browser.newContext();
  const teacherPage = await teacher.newPage();
  await signIn(teacherPage, fixture.teacherEmail, fixture.teacherPassword, "staff");
  expect((await teacherPage.request.put(preview, { data: { comment:"Unauthorized edit" } })).status()).toBe(403);
  expect((await teacherPage.request.put(datePath, { data: {...dateUpdate, expectedRevision:dated.closingDateRevision} })).status()).toBe(403);
  await teacher.close();
});

test("student bill confirms one durable reference under concurrent requests and downloads a PDF", async ({page})=>{
  await signIn(page,fixture.adminEmail,fixture.password,"admin");
  const id=fixture.students.ada.id, term=fixture.termId;
  const url=`/api/fees/students/${id}/bills`;
  const preview=await page.request.get(`${url}?academicTermId=${term}`);
  expect(preview.ok(),await preview.text()).toBeTruthy();
  const {revision,bill}=await preview.json();
  expect(bill.studentName).toBe(fixture.students.ada.name);
  expect(bill.totalCharges).toBeGreaterThan(0);
  expect((await page.request.post(url,{data:{academicTermId:term,revision:"stale"}})).status()).toBe(409);
  const [a,b]=await Promise.all([1,2].map(()=>page.request.post(url,{data:{academicTermId:term,revision}})));
  expect(a.ok(),await a.text()).toBeTruthy();
  expect(b.ok(),await b.text()).toBeTruthy();
  const confirmed=await a.json();
  expect(await b.json()).toEqual(confirmed);
  expect(confirmed.reference).toMatch(/^BILL-[A-F0-9]{32}$/);
  const reply=await page.request.get(`${url}?billId=${confirmed.billId}&download`);
  expect(reply.ok()).toBeTruthy();
  expect(reply.headers()["content-disposition"]).toContain("attachment");
  const {PDFDocument}=await import("pdf-lib");
  expect((await PDFDocument.load(await reply.body())).getPageCount()).toBeGreaterThan(0);
  expect((await page.request.get(`/api/fees/students/${fixture.students.ayo.id}/bills?billId=${confirmed.billId}`)).status()).toBe(404);
});

test("student profile billing fits desktop tablet and mobile and preserves debt across effective changes", async ({page})=>{
  await signIn(page,fixture.adminEmail,fixture.password,"admin");
  const id=fixture.students.ayo.id, term=fixture.termId;
  const account=`/api/fees/students/${id}/account?academicTermId=${term}`;
  const before=await (await page.request.get(account)).json();
  expect(before.charges.length).toBeGreaterThan(0);
  const feeItemId=before.charges[0].feeItemId;
  await page.goto(`/app/${slug}/students/${id}`);
  const widget=page.getByRole("region",{name:"Billing withdrawal and reinstatement"});
  await widget.getByRole("button",{name:"Load billing eligibility history"}).click();
  for(const width of [1440,768,390]) {
    await page.setViewportSize({width,height:900});
    const date=widget.getByLabel("Effective date");
    await expect(date).toBeVisible();
    await date.fill("2026-06-01");
    await expect(date).toHaveValue("2026-06-01");
    const box=await widget.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x+box!.width).toBeLessThanOrEqual(width+1);
  }
  await widget.getByLabel("Effective date").fill("2026-01-02");
  await widget.getByLabel("Reason").fill("Synthetic withdrawal correction");
  page.once("dialog",dialog=>dialog.accept());
  await widget.getByRole("button",{name:"Record withdrawal"}).click();
  await expect(widget.getByText(/Withdrawn from billing/)).toBeVisible();
  const charge={academicTermId:term,feeItemId,description:"Synthetic resumed charge",amount:25};
  const chargeUrl=`/api/fees/students/${id}/charges`;
  expect((await page.request.post(chargeUrl,{data:charge})).status()).toBe(400);
  const withdrawn=await (await page.request.get(account)).json();
  expect(withdrawn.outstandingBalance).toBe(before.outstandingBalance);
  expect(withdrawn.payments).toEqual(before.payments);
  expect(withdrawn.charges).toEqual(before.charges);
  await widget.getByLabel("Effective date").fill("2026-02-02");
  await widget.getByLabel("Reason").fill("Synthetic reinstatement correction");
  page.once("dialog",dialog=>dialog.accept());
  await widget.getByRole("button",{name:"Reinstate billing"}).click();
  await expect(widget.getByText(/Billing reinstated/)).toBeVisible();
  expect((await page.request.post(chargeUrl,{data:charge})).ok()).toBeTruthy();
  const resumed=await (await page.request.get(account)).json();
  expect(resumed.totalCharges).toBeCloseTo(before.totalCharges+25,2);
  expect(resumed.payments).toEqual(before.payments);
});

test("concurrent billing, admissions conversion, historical transfer and inventory distribution",async ({page}, testInfo)=>{
  test.setTimeout(300_000);
  await signIn(page,fixture.adminEmail,fixture.password,"admin");
  const id=fixture.students.ayo.id, term=fixture.termId;
  const root=`/api/fees/students/${id}`;
  const bills=`${root}/bills`;
  const before=await (await page.request.get(`${root}/account?academicTermId=${term}`)).json();
  const preview=await (await page.request.get(`${bills}?academicTermId=${term}`)).json();
  const key=crypto.randomUUID();
  const payment={academicTermId:term,amount:5,paymentMethod:"Cash",idempotencyKey:key};
  const [issue,posted]=await Promise.all([page.request.post(bills,{data:{academicTermId:term,revision:preview.revision}}),page.request.post(`${root}/payments`,{data:payment})]);
  expect(posted.ok(),await posted.text()).toBeTruthy();
  expect([200,409]).toContain(issue.status());
  const receipt=await posted.json();
  const replay=await page.request.post(`${root}/payments`,{data:payment});
  expect((await replay.json()).id).toBe(receipt.id);
  expect((await page.request.post(bills,{data:{academicTermId:term,revision:preview.revision}})).status()).toBe(409);
  const after=await (await page.request.get(`${root}/account?academicTermId=${term}`)).json();
  expect(after.charges).toHaveLength(before.charges.length);
  expect(after.payments).toHaveLength(before.payments.length+1);
  expect(after.totalCharges).toBe(before.totalCharges);
  expect(after.outstandingBalance).toBeCloseTo(Math.max(0,before.outstandingBalance-5),2);

  let convertedStudentId="";
  await test.step("create, review and convert an applicant using the admissions UI", async()=>{
    await page.goto(`/app/${slug}/admissions`);
    await page.getByRole("button",{name:"New Application"}).click();
    const form=page.getByRole("dialog");
    await form.getByLabel("First Name").fill("Synthetic");
    await form.getByLabel("Last Name").fill("ReleaseApplicant");
    await form.getByLabel("Date of Birth").fill("2013-01-01");
    await form.getByLabel("Religion").fill("Christianity");
    await form.getByLabel("Class Admission Sought").selectOption({label:"Junior Secondary"});
    await form.getByLabel("Name of Guardian").fill("Synthetic Parent");
    await form.getByLabel("Telephone Number",{exact:false}).first().fill("08000000077");
    await form.getByLabel("Occupation").fill("Synthetic occupation");
    await form.getByLabel("Home Address").fill("Synthetic address");
    const created=page.waitForResponse(r=>r.url().endsWith("/api/admissions") && r.request().method()==="POST");
    await form.getByRole("button",{name:"Submit Application"}).click();
    const creation=await created;
    expect(creation.ok(),await creation.text()).toBeTruthy();
    const applicant=await creation.json();
    await page.getByRole("link",{name:"Synthetic ReleaseApplicant"}).click();
    await page.getByRole("button",{name:"Review",exact:true}).click();
    await expect(page.getByText("Under Review",{exact:true}).first()).toBeVisible();
    await page.getByRole("button",{name:"Approve",exact:true}).click();
    const approval=page.getByRole("dialog");
    await approval.getByRole("textbox",{name:"Admission Number"}).fill("SYN-RELEASE-001");
    await approval.getByRole("combobox",{name:"Class"}).selectOption({label:"Finance JSS 1"});
    await approval.getByLabel("Enrolment Date").fill("2026-04-02");
    const converted=page.waitForResponse(r=>r.url().endsWith(`/api/admissions/${applicant.id}/approve`) && r.request().method()==="POST");
    await approval.getByRole("button",{name:"Approve & Create Student"}).click();
    const reply=await converted;
    expect(reply.ok(),await reply.text()).toBeTruthy();
    const result=await reply.json();
    expect(result.approvedStudentId).toBeTruthy();
    convertedStudentId=result.approvedStudentId;
    const profile=await page.request.get(`/api/students/${result.approvedStudentId}`);
    expect(profile.ok(),await profile.text()).toBeTruthy();
    const student=await profile.json();
    expect(student.admissionNumber).toBe("SYN-RELEASE-001");
    expect(student.enrollments).toHaveLength(1);
    expect(student.enrollments[0].classGroupName).toBe("Finance JSS 1");
    expect((await page.request.post(`/api/admissions/${applicant.id}/approve`,{data:{
      admissionNumber:"SYN-RELEASE-DUPLICATE",classGroupId:student.enrollments[0].classGroupId,enrollmentDate:"2026-04-02",
    }})).status()).toBe(400);
  });

  await test.step("transfer a converted student and retain the earlier reporting placement", async()=>{
    const student=await (await page.request.get(`/api/students/${convertedStudentId}`)).json();
    const enrollment=student.enrollments[0];
    const setup=await (await page.request.get("/api/academics/setup")).json();
    const created=await page.request.post("/api/academics/classes",{data:{ campusId:setup.campuses[0].id,
      academicLevelId:enrollment.academicLevelId,name:"Synthetic transfer destination" }});
    expect(created.ok(),await created.text()).toBeTruthy();
    const destination=await created.json();
    const placement=`/api/students/${convertedStudentId}/placement`;
    expect((await page.request.patch(placement,{data:{academicLevelId:enrollment.academicLevelId,classGroupId:destination.id,enrollmentDate:"2026-04-02"}})).status()).toBe(400);
    await page.goto(`/app/${slug}/students/${convertedStudentId}`);
    await page.getByRole("button",{name:"Change Placement",exact:true}).click();
    const dialog=page.getByRole("dialog");
    await dialog.getByLabel("Class",{exact:true}).selectOption(destination.id);
    await dialog.getByLabel("Effective placement date").fill("2028-01-02");
    const updated=page.waitForResponse(r=>r.url().endsWith(placement) && r.request().method()==="PATCH");
    await dialog.getByRole("button",{name:"Update Placement"}).click();
    const result=await updated;
    expect(result.ok(),await result.text()).toBeTruthy();
    const previous=await page.request.get(`/api/students/${convertedStudentId}/report-preview?academicTermId=${fixture.termId}`);
    const subsequent=await page.request.get(`/api/students/${convertedStudentId}/report-preview?academicTermId=${fixture.termTwoId}`);
    expect(previous.ok(),await previous.text()).toBeTruthy();
    expect(subsequent.ok(),await subsequent.text()).toBeTruthy();
    expect((await previous.json()).classGroupId).toBe(enrollment.classGroupId);
    expect((await subsequent.json()).classGroupId).toBe(destination.id);
  });

  await test.step("receive and distribute synthetic inventory using the stock UI", async()=>{
    async function create(path:string,data:object) {
      const response=await page.request.post(`/api/inventory/${path}`,{data});
      expect(response.ok(),await response.text()).toBeTruthy();
      return response.json();
    }
    const category=await create("categories",{name:"Synthetic workbooks"});
    const location=await create("locations",{name:"Synthetic store"});
    await create("items",{categoryId:category.id,name:"Synthetic handbook",unit:"each",trackVariants:false,defaultVariantName:"Standard",reorderLevel:2});
    await page.goto(`/app/${slug}/inventory`);
    await page.getByRole("button",{name:"Stock Movement",exact:true}).click();
    const movement=page.locator("section").filter({has:page.getByRole("button",{name:"Save Movement"})});
    const submit=async()=>{
      const response=page.waitForResponse(r=>r.url().endsWith("/api/inventory/movements") && r.request().method()==="POST");
      await movement.getByRole("button",{name:"Save Movement"}).click();
      return response;
    };
    await movement.getByLabel("Movement Type").selectOption("StockIn");
    await movement.getByLabel("To Location").selectOption(location.id);
    await movement.getByLabel("Quantity").fill("10");
    const stockReload=page.waitForEvent("load");
    const received=await submit();
    expect(received.ok(), `Stock receipt returned ${received.status()}`).toBeTruthy();
    await stockReload;
    await page.getByRole("button",{name:"Stock Movement",exact:true}).click();
    await movement.getByLabel("Movement Type").selectOption("Issue");
    await movement.getByLabel("From Location").selectOption(location.id);
    await movement.getByLabel("Recipient",{exact:true}).selectOption(fixture.students.ada.id);
    await movement.getByLabel("Quantity").fill("7");
    const issueReload=page.waitForEvent("load");
    const issued=await submit();
    expect(issued.ok(), `Stock issue returned ${issued.status()}`).toBeTruthy();
    await issueReload;
    await page.getByRole("button",{name:"Stock Movement",exact:true}).click();
    await movement.getByLabel("Movement Type").selectOption("Issue");
    await movement.getByLabel("From Location").selectOption(location.id);
    await movement.getByLabel("Recipient",{exact:true}).selectOption(fixture.students.ada.id);
    await movement.getByLabel("Quantity").fill("4");
    expect((await submit()).status()).toBe(400);
    await movement.getByLabel("Movement Type").selectOption("AdjustmentOut");
    await movement.getByLabel("From Location").selectOption(location.id);
    await movement.getByLabel("Quantity").fill("1");
    const adjustmentReload = page.waitForEvent("load");
    const adjusted = await submit();
    expect(adjusted.ok(), `Stock adjustment returned ${adjusted.status()}`).toBeTruthy();
    await adjustmentReload;
    const stored=await (await page.request.get("/api/inventory/setup")).json();
    expect(stored.recentTransactions).toHaveLength(3);
    expect(stored.recentTransactions).toContainEqual(expect.objectContaining({type:"AdjustmentOut", quantity:1, fromLocationName:"Synthetic store"}));
    await page.getByRole("button",{name:"History",exact:true}).click();
    await expect(page.getByText("Inventory History",{exact:true})).toBeVisible();
    const item=stored.items.find((x:{name:string})=>x.name==="Synthetic handbook");
    expect(item.variants[0].totalQuantity).toBe(2);
  });

  await test.step("create and edit a teacher and assign a class subject in the staff portal",async()=>{
    const subject=await page.request.post("/api/academics/subjects",{data:{name:"Synthetic geometry",code:"SYN-GEOM",category:"Core"}});
    expect(subject.ok(),await subject.text()).toBeTruthy();
    await page.goto(`/app/${slug}/staff`);
    await page.getByRole("button",{name:"Add Staff",exact:true}).click();
    const dialog=page.getByRole("dialog");
    await dialog.getByLabel("Staff Number").fill("SYN-STF-001");
    await dialog.getByLabel("First Name").fill("Synthetic");
    await dialog.getByLabel("Last Name").fill("GeometryTeacher");
    await dialog.getByLabel("Telephone").fill("08000000078");
    await dialog.getByLabel("Employment Date").fill("2026-01-02");
    await dialog.getByLabel("Job Title").fill("Geometry Teacher");
    await dialog.getByRole("checkbox",{name:/Teaching Staff/}).check();
    const creation=page.waitForResponse(r=>r.url().endsWith("/api/staff") && r.request().method()==="POST");
    await dialog.getByRole("button",{name:"Add Staff Member",exact:true}).click();
    const created=await creation;
    expect(created.ok(),await created.text()).toBeTruthy();
    const staff=await created.json();
    await page.goto(`/app/${slug}/staff/${staff.id}`);
    await page.getByRole("button",{name:"Edit Staff",exact:true}).click();
    await dialog.getByLabel("Job Title").fill("Senior Geometry Teacher");
    const update=page.waitForResponse(r=>r.url().endsWith(`/api/staff/${staff.id}`) && r.request().method()==="PATCH");
    await dialog.getByRole("button",{name:"Save Changes",exact:true}).click();
    const updated=await update;
    expect(updated.ok(),await updated.text()).toBeTruthy();
    await page.reload();
    await expect(page.getByText("Senior Geometry Teacher",{exact:true}).first()).toBeVisible();
    await page.getByRole("button",{name:"Add Assignment",exact:true}).click();
    const classSelect = dialog.getByLabel("Class", { exact: true });
    await classSelect.selectOption({ label: "Junior Secondary — Finance JSS 1" });
    const classGroupId = await classSelect.inputValue();
    const subjectSelect = dialog.getByLabel("Subject", { exact: true });
    await subjectSelect.selectOption({ label: "Synthetic geometry" });
    const subjectId = (await subject.json()).id;
    await expect(subjectSelect).toHaveValue(subjectId);
    const assign = page.waitForResponse(r => r.url().endsWith("/api/teaching-assignments") && r.request().method() === "POST");
    await dialog.getByRole("button", { name: "Add Assignment", exact: true }).click();
    const assigned = await assign;
    expect(assigned.ok(), await assigned.text()).toBeTruthy();
    expect(await assigned.json()).toMatchObject({
      staffMemberId: staff.id, staffName: "Synthetic GeometryTeacher", classGroupId,
      classGroupName: "Finance JSS 1", subjectId, subjectName: "Synthetic geometry", isActive: true,
    });
    await page.reload();
    await expect(page.getByText("Senior Geometry Teacher", { exact: true }).first()).toBeVisible();
    const assignment = page.getByRole("row").filter({
      has: page.getByRole("cell", { name: "Synthetic geometry", exact: true }),
    });
    await expect(assignment).toHaveCount(1);
    await expect(assignment.getByRole("cell", { name: "Finance JSS 1", exact: true })).toBeVisible();
  });
  await test.step("produce a full fictional report through the authenticated A4 export", async () => {
    await verifyFullFictionalReport(page, testInfo);
  });
});

async function verifyFullFictionalReport(page: import("@playwright/test").Page, testInfo: import("@playwright/test").TestInfo) {
  const { PDFDocument, PageSizes } = await import("pdf-lib");
  const { inflateSync } = await import("node:zlib");
  async function post(path: string, data: unknown) {
    const response = await page.request.post(path, { data });
    expect(response.ok(), `${path}: ${await response.text()}`).toBeTruthy();
    return response.json();
  }
  async function put(path: string, data: unknown) {
    const response = await page.request.put(path, { data });
    expect(response.ok(), `${path}: ${await response.text()}`).toBeTruthy();
    return response;
  }
  const academic = await (await page.request.get("/api/academics/setup")).json();
  const suffix = Date.now().toString();
  const classroom = await post("/api/academics/classes", {
    campusId: academic.campuses[0].id, academicLevelId: academic.levels[0].id, name: `Fictional report ${suffix}`,
  });
  const subjects: { id: string; name: string }[] = [];
  for (let n = 1; n <= 11; n++) {
    const name = `Fictional Subject ${String(n).padStart(2, "0")}`;
    subjects.push(await post("/api/academics/subjects", { name, code: `R${suffix}-${n}`, category: "Core" }));
  }
  await put(`/api/academics/classes/${classroom.id}/subjects`, { subjectIds: subjects.map(s => s.id) });
  const pupil = await post("/api/students", {
    admissionNumber: `REPORT-${suffix}`, firstName: "Fictional", lastName: "Report Pupil",
    dateOfBirth: "2010-01-01", gender: "Female", admissionDate: "2025-01-01", academicSessionId: fixture.sessionId,
    academicLevelId: academic.levels[0].id, classGroupId: classroom.id,
  });
  // Current count includes only active pupils; ranking also includes suspended
  // pupils. Historical export records for all statuses remain available.
  const inactivePupils: string[] = [];
  for (const [i, status] of ["Active", "Inactive", "Graduated", "Withdrawn", "Suspended"].entries()) {
    const peer = await post("/api/students", {
      admissionNumber:`PEER-${suffix}-${i}`, firstName:"Fictional", lastName:`Peer${i}`,
      dateOfBirth:"2010-01-01", gender:"Female", admissionDate:"2025-01-01", academicSessionId:fixture.sessionId,
      academicLevelId:academic.levels[0].id, classGroupId:classroom.id,
    });
    if (status !== "Active") {
      const response = await page.request.patch(`/api/students/${peer.id}`, {data:{
        firstName:"Fictional", middleName:null, lastName:`Peer${i}`, dateOfBirth:"2010-01-01",
        gender:"Female", email:null, phone:null, status,
      }});
      expect(response.ok(),await response.text()).toBeTruthy();
      inactivePupils.push(peer.id);
    }
  }
  for (const subject of subjects) {
    for (const component of [
      { type: "Test", title: "Fictional CA", maximumScore: 40, weightPercentage: 40, rawScore: 34 },
      { type: "Exam", title: "Fictional exam", maximumScore: 60, weightPercentage: 60, rawScore: 45 },
    ]) {
      const assessment = await post("/api/assessments", { academicTermId: fixture.termId, classGroupId: classroom.id, subjectId: subject.id,
        type: component.type, title: component.title, maximumScore: component.maximumScore, weightPercentage: component.weightPercentage });
      const sheetResponse = await page.request.get(`/api/assessments/${assessment.id}/scores`);
      expect(sheetResponse.ok(), await sheetResponse.text()).toBeTruthy();
      const sheet = await sheetResponse.json();
      expect(sheet.students.some((s: { studentId: string }) => s.studentId === pupil.id)).toBeTruthy();
      if (!(subject.id === subjects[0].id && component.type === "Exam"))
        await put(`/api/assessments/${assessment.id}/scores`, { expectedRevision: sheet.revision,
          scores: [{ studentId: pupil.id, rawScore: component.rawScore }] });
    }
  }
  const preview = `/api/students/${pupil.id}/report-preview?academicTermId=${fixture.termId}`;
  const initial = await (await page.request.get(preview)).json();
  // Fictional term key only; exercise save, reload and actual exported grade.
  const testBands = [{minimum:75,grade:"A1",description:"Fictional"},
    {minimum:70,grade:"B2",description:"Fictional"},{minimum:0,grade:"F9",description:"Fictional"}];
  await put(`/api/reports/terms/${fixture.termId}/grade-scale`, {checkRevision:true, expectedRevision:initial.gradeRevision, bands:testBands});
  const ratings = Object.fromEntries(["Punctuality", "Neatness", "Politeness", "Honesty", "Cooperation with others", "Leadership", "Helping others",
    "Emotional stability", "Health", "Attitude to school work", "Attentiveness", "Perseverance", "Speaking/writing", "Relationship with teachers",
    "Handling tools", "Games", "Sports", "Drawing & painting", "Musical skills"].map((key, i) => [key, i % 5 + 1]));
  await put(preview, { checkRevision:true, expectedTeacherRevision:initial.teacherRevision, expectedDetailsRevision:initial.detailsRevision,
    comment:"Fictional teacher observation: steady progress and thoughtful participation.", details:{schoolOpened:100,present:98,absent:2,ratings} });
  await put(preview, { checkRevision:true, expectedPrincipalRevision:initial.principalRevision,
    principalComment:"Fictional principal observation: keep practising and remain curious." });
  const complete = await (await page.request.get(preview)).json();
  for (const subject of subjects) {
    const found = complete.subjects.find((s: { subjectId:string }) => s.subjectId === subject.id);
    expect(found?.assessments).toHaveLength(2);
    const missing = found.assessments.filter((a: { rawScore: number | null }) => a.rawScore === null);
    expect(missing).toHaveLength(subject.id === subjects[0].id ? 1 : 0);
  }
  expect(complete.gradeBands).toEqual(testBands);
  expect(complete.ratings["Punctuality"]).toBe(1);
  expect(Object.values(complete.ratings)).toContain(5);
  const reply = await page.request.get(`/api/reports/report-card?studentId=${pupil.id}&academicTermId=${fixture.termId}`);
  expect(reply.ok(), await reply.text()).toBeTruthy();
  const bytes = await reply.body();
  const pdf = await PDFDocument.load(bytes);
  expect(pdf.getPageCount()).toBe(1);
  expect([pdf.getPages()[0].getWidth(), pdf.getPages()[0].getHeight()]).toEqual(PageSizes.A4);
  const streams = [...bytes.toString("latin1").matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)].flatMap(m => {
    try { return [inflateSync(Buffer.from(m[1], "latin1")).toString("latin1")]; } catch { return []; }
  }).join("\n");
  const text = [...streams.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)].map(m => Buffer.from(m[1], "hex").toString("latin1")).join("\n");
  console.log(`[finance-e2e] fictional report diagnostics ${JSON.stringify({historyUnconfirmed:complete.historyUnconfirmed,
    hasUnresolvedElectives:complete.hasUnresolvedElectives, unmatchedCount:complete.unmatchedRecordedSubjects?.length,
    subjectNames:complete.subjects.map((s:{subjectName:string})=>s.subjectName), printed:text.split("\n")})}`);
  for (const subject of subjects) expect(text).toContain(subject.name);
  for (const rating of Object.keys(ratings)) expect(text).toContain(rating);
  const printedValues = text.split("\n");
  // 10 complete subjects at 79, and 34 from a subject whose exam is missing:
  // 824 / 1100 = 74.91%, provisional B2. No scores are fabricated.
  for (const value of ["824", "1,100", "74.91%", "B2*", "34", "F9*", "1 out of 3*"])
    expect(printedValues).toContain(value);
  const countIndex = printedValues.indexOf("No. in class");
  expect(printedValues[countIndex + 1]).toBe("2");
  expect(text).toContain("Position includes Active and Suspended students; class count is Active only.");
  const classReply = await page.request.get(`/api/reports/report-card?classId=${classroom.id}&academicTermId=${fixture.termId}`);
  expect(classReply.ok(), await classReply.text()).toBeTruthy();
  expect((await PDFDocument.load(await classReply.body())).getPageCount()).toBe(6);
  // The non-active student's individual historical report remains accessible.
  expect((await page.request.get(`/api/students/${inactivePupils[0]}/report-preview?academicTermId=${fixture.termId}`)).ok()).toBeTruthy();
  expect(text).toContain("Provisional: based on recorded marks only");
  expect(text).not.toContain("Verbal fluency");
  expect(text).toContain("THIS TERM ENDS");
  expect(text).toContain("Fictional teacher observation");
  expect(text).toContain("Fictional principal observation");
  expect(text).not.toContain("NATIONAL POLICY ON EDUCATION CONTINUOUS ASSESSMENT");
  await testInfo.attach("fictional-full-report.pdf", { body: bytes, contentType: "application/pdf" });
}
