import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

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
  students: {
    ada: { id: string; name: string; admissionNumber: string };
    ayo: { id: string; name: string; admissionNumber: string };
  };
};

const fixture = JSON.parse(readFileSync(join(process.cwd(), "e2e", "finance-fixture.json"), "utf8")) as Fixture;
const baseURL = process.env.E2E_BASE_URL ?? "http://localhost:3000";
const slug = fixture.tenant;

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
  await expect(page.getByText(/Fee-type collections are allocated payments/)).toBeVisible();
  await expect(page.getByRole("figure", { name: /Collections by fee type breakdown/ })).toBeVisible();
  await expect(page.getByRole("figure", { name: /Outstanding balance by fee type/ }).first()).toBeVisible();
  await expect(page.getByText(/260,000\.25/).first()).toBeVisible();
  await expect(page.getByText(/230,000\.10/).first()).toBeVisible();
  await expect(page.getByText(/60,000\.15/).first()).toBeVisible();
  await expect(page.getByText("Unallocated cash").first()).toBeVisible();
  await expect(page.getByText(/40,000\.00/).first()).toBeVisible();
  const tuitionRow = page.getByRole("row").filter({ hasText: "Tuition" });
  await expect(tuitionRow).toContainText("220,000.25");
  await expect(tuitionRow).toContainText("190,000.10");
  await expect(tuitionRow).toContainText("30,000.15");
  await expect(page.getByText(/Account-level discounts, adjustments and credits/)).toBeVisible();
  await expect(page.getByText(/10,000\.00/).first()).toBeVisible();

  // Term 2 carries its own fictional payment. Term 1's cash and credit figures must not include it.
  const termFilter = page.getByLabel("Academic Term");
  await termFilter.selectOption({ label: fixture.termTwoName });
  await expect(page.getByText(/12\.34/).first()).toBeVisible();
  await expect(page.getByText(/40,000\.00/)).toHaveCount(0);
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
  await expect(page.getByText(/15,000 each/)).toBeVisible();
  await page.getByRole("button", { name: "Confirm and apply" }).click();
  await expect(page.getByText("Discount applied to 1 student")).toBeVisible();

  await page.goto(`/app/${slug}/fees-management/student-accounts`);
  const accountPicker = page.getByPlaceholder("Search students by name, class or number", { exact: true });
  await accountPicker.click();
  await accountPicker.fill("Ada");
  await page.getByRole("option", { name: /Ada Lovelace/ }).first().click();
  await page.getByRole("button", { name: "View Account" }).click();
  await expect(page.getByText("Browser Discount —")).toBeVisible();

  await page.goto(`/app/${slug}/fees-management/student-accounts`);
  const secondPicker = page.getByPlaceholder("Search students by name, class or number", { exact: true });
  await secondPicker.click();
  await secondPicker.fill("Ayo");
  await page.getByRole("option", { name: /Ayo Obi/ }).first().click();
  await page.getByRole("button", { name: "View Account" }).click();
  await expect(page.getByText(/Ayo Obi/)).toBeVisible();
  await expect(page.getByText("Browser Discount")).toHaveCount(0);

  await context.close();
});
