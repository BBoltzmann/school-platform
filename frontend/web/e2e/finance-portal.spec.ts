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
  students: {
    ada: { id: string; name: string; admissionNumber: string };
    ayo: { id: string; name: string; admissionNumber: string };
  };
};

const fixture = JSON.parse(readFileSync(join(process.cwd(), "e2e", "finance-fixture.json"), "utf8")) as Fixture;
const baseURL = process.env.E2E_BASE_URL ?? "http://127.0.0.1:3000";
const slug = fixture.tenant;

async function signIn(page: import("@playwright/test").Page, email: string, password: string, portal: "admin" | "staff") {
  await page.goto(`/schools/${slug}/${portal}/login`);
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: /sign in/i }).click();
  try {
    await page.waitForURL(url => url.pathname.includes(`/app/${slug}/`), { timeout: 60_000 });
  } catch {
    const body = await page.locator("body").innerText();
    const errors = await page.locator("[role=alert]").allInnerTexts().catch(() => []);
    throw new Error(`Sign-in did not reach the portal. URL=${page.url()} body=${JSON.stringify(body.slice(0, 600))} errors=${JSON.stringify(errors.slice(0, 400))}`);
  }
}

test("finance sidebar entry and direct URL land on Fees Management", async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, fixture.adminEmail, fixture.password, "admin");
  await page.goto(`/app/${slug}/dashboard`);
  await page.getByRole("link", { name: "Finance", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/app/${slug}/fees-management`));

  await page.goto(`/app/${slug}/finance`);
  await expect(page).toHaveURL(new RegExp(`/app/${slug}/fees-management`));
  await expect(page.getByRole("heading", { name: "Fees Management" })).toBeVisible();
  await context.close();
});

test("users without finance access cannot open Finance or Fees Management", async ({ browser }) => {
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
  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, fixture.adminEmail, fixture.password, "admin");

  await page.goto(`/app/${slug}/fees-management/discounts`);
  await expect(page.getByRole("heading", { name: "Add discount" })).toBeVisible();

  await page.getByPlaceholder("Name").fill("Browser Discount");
  await page.getByPlaceholder("Fixed amount").fill("15000");
  await page.getByRole("button", { name: "Create discount" }).click();
  await expect(page.getByText("Discount definition created.")).toBeVisible();

  const discountSelect = page.locator("select").filter({ has: page.locator("option", { hasText: "Choose discount" }) });
  await expect(discountSelect.locator("option", { hasText: "Browser Discount" })).toBeAttached();
  await discountSelect.selectOption({ label: "Browser Discount" });
  await expect(page.getByText(/Configured fixed amount/)).toBeVisible();

  const picker = page.getByRole("combobox");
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
  const accountPicker = page.getByRole("combobox");
  await accountPicker.click();
  await accountPicker.fill("Ada");
  await page.getByRole("option", { name: /Ada Lovelace/ }).first().click();
  await page.getByRole("button", { name: "View Account" }).click();
  await expect(page.getByText("Browser Discount —")).toBeVisible();

  await page.goto(`/app/${slug}/fees-management/student-accounts`);
  const secondPicker = page.getByRole("combobox");
  await secondPicker.click();
  await secondPicker.fill("Ayo");
  await page.getByRole("option", { name: /Ayo Obi/ }).first().click();
  await page.getByRole("button", { name: "View Account" }).click();
  await expect(page.getByText(/Ayo Obi/)).toBeVisible();
  await expect(page.getByText("Browser Discount")).toHaveCount(0);

  await context.close();
});
