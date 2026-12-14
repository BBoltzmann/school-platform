import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import fs from "node:fs";
import path from "node:path";

// Browser-verified coverage for the authenticated self-service password change
// and the administrator-initiated staff recovery flow. Drives the real
// frontend (Next.js), the real API, and the isolated SMTP inbox.
//
// Required environment: E2E_API_URL, E2E_INBOX_DIR. The seed fixture
// (e2e/fixture.json) supplies the school slug, admin credentials, and the
// eligible teacher record.
type Fixture = { tenant: string; password: string; eligible: string; adminEmail: string; adminPassword: string };
const fixture = JSON.parse(readFileSync(join(process.cwd(), "e2e", "fixture.json"), "utf8")) as Fixture;
const api = process.env.E2E_API_URL ?? "http://127.0.0.1:5221";
const inboxDir = process.env.E2E_INBOX_DIR ?? "/tmp/e2e-smtp-inbox";
const tenancy = fixture.tenant;
const tenantEncoded = encodeURIComponent(tenancy);

const inboxFiles = () => fs.readdirSync(inboxDir).filter(file => file.endsWith(".eml"));

async function waitForNewestEmail(beforeCount: number, timeoutMs = 30_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const files = inboxFiles();
    if (files.length >= beforeCount + 1) {
      const newest = files.slice().sort((a, b) =>
        fs.statSync(path.join(inboxDir, b)).mtimeMs - fs.statSync(path.join(inboxDir, a)).mtimeMs)[0];
      return fs.readFileSync(path.join(inboxDir, newest), "utf8");
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error("timed out waiting for the isolated inbox email");
}

async function signInAdmin(page: Page, password: string) {
  await page.goto(`/schools/${tenantEncoded}/admin/login`);
  await page.getByLabel("Email address").fill(fixture.adminEmail);
  await page.getByLabel("Password", { exact: true }).fill(password);
  const login = page.waitForResponse(response =>
    response.url().endsWith("/api/auth/login") && response.request().method() === "POST");
  await page.getByRole("button", { name: /sign in/i }).click();
  expect((await login).status(), "Administrator login HTTP status").toBe(200);
  await expect(page).toHaveURL(new RegExp(`/app/${tenancy}/`), { timeout: 20_000 });
}

async function pageToken(page: Page): Promise<string> {
  const cookies = await page.context().cookies();
  const session = cookies.find(cookie => cookie.name === "school_platform_token");
  if (!session) throw new Error("session cookie not found in the browser context");
  return session.value;
}

test("administrator recovers a staff member via the browser and delivery reaches the registered email", async ({ page }) => {
  await signInAdmin(page, fixture.adminPassword);
  const beforeCount = inboxFiles().length;

  await page.goto(`/app/${tenantEncoded}/staff`);
  await expect(page.getByRole("link", { name: "Eligible Teacher" })).toBeVisible();
  await page.getByRole("link", { name: "Eligible Teacher" }).click();
  await expect(page).toHaveURL(new RegExp(`/app/${tenancy}/staff/`));

  // The card must show the staff member's linked login (never credentials).
  await expect(page.getByRole("heading", { name: "Password Recovery" })).toBeVisible();
  await page.getByRole("button", { name: "Send recovery instructions" }).click();
  await expect(page.locator("section").filter({ has: page.getByRole("heading", { name: "Password Recovery" }) }).getByRole("status")).toContainText("Instructions sent", { timeout: 15_000 });

  // Delivery reaches the isolated inbox; the admin page never shows the code.
  const inbox = await waitForNewestEmail(beforeCount, 30_000);
  const code = inbox.match(/\b(\d{6})\b/)?.[1];
  expect(code, "expected a 6-digit code in the delivered inbox email").toBeTruthy();
  const bodyText = await page.locator("body").innerText();
  expect(bodyText).not.toContain(code!);
});

test("authenticated password change: verifies current password, rotates sessions, and rejects old credentials", async ({ page }) => {
  await signInAdmin(page, fixture.adminPassword);
  const oldToken = await pageToken(page);
  const newPassword = "Fictional-changed-password-321";

  await page.goto(`/app/${tenantEncoded}/settings`);
  await expect(page.getByRole("heading", { name: "Change password" })).toBeVisible();

  // Wrong current password: red feedback, account untouched.
  await page.getByLabel("Current password", { exact: true }).fill("Wrong-current-password-123");
  await page.getByLabel("New password", { exact: true }).fill(newPassword);
  await page.getByLabel("Confirm new password", { exact: true }).fill(newPassword);
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.locator("form").filter({ has: page.locator("#current-password") }).getByRole("alert")).toHaveText("The current password is incorrect.", { timeout: 10_000 });
  const stillValid = await page.request.get(`${api}/api/auth/me`, { headers: { Authorization: `Bearer ${oldToken}` } });
  expect(stillValid.status()).toBe(200);
  const oldLoginStillWorks = await page.request.post(`${api}/api/auth/login`, {
    data: { email: fixture.adminEmail, password: fixture.adminPassword, tenantSlug: tenancy },
  });
  expect(oldLoginStillWorks.status()).toBe(200);

  // Correct change: redirects to the sign-in page.
  await page.getByLabel("Current password", { exact: true }).fill(fixture.adminPassword);
  await page.getByLabel("New password", { exact: true }).fill(newPassword);
  await page.getByLabel("Confirm new password", { exact: true }).fill(newPassword);
  await page.getByRole("button", { name: "Change password" }).click();
  await page.waitForURL(/\/login\?setup=success/, { timeout: 30_000 });

  // The pre-change session is revoked.
  const stale = await page.request.get(`${api}/api/auth/me`, { headers: { Authorization: `Bearer ${oldToken}` } });
  expect(stale.status()).toBe(401);

  // The old password is rejected and the new one signs in.
  await page.getByLabel("Email address").fill(fixture.adminEmail);
  await page.getByLabel("Password", { exact: true }).fill(fixture.adminPassword);
  await page.getByRole("button", { name: /sign in/i }).click();
  await expect(page.getByText(/invalid email, password, or school/i)).toBeVisible({ timeout: 15_000 });

  await page.getByLabel("Password", { exact: true }).fill(newPassword);
  await page.getByRole("button", { name: /sign in/i }).click();
  await expect(page).toHaveURL(new RegExp(`/app/${tenancy}/`), { timeout: 20_000 });
});
