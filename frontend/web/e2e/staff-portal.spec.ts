import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

type Fixture = { tenant: string; password: string; eligible: string; ineligible: string; past: string; class1: string; class2: string; pastClass: string; subject: string; term: string };
const fixture = JSON.parse(readFileSync(join(process.cwd(), "e2e", "fixture.json"), "utf8")) as Fixture;
const baseURL = process.env.E2E_BASE_URL ?? "http://127.0.0.1:3000";

async function signIn(page: import("@playwright/test").Page, email: string) {
  // Authenticate through the existing login BFF; its httpOnly cookie is shared with this browser context.
  // This keeps the portal regression focused on authenticated behavior instead of timing-sensitive hydration.
  const response = await page.request.post(new URL("/api/auth/login", baseURL).toString(), {
    data: { email, password: fixture.password, tenantSlug: fixture.tenant },
  });
  expect(response.ok(), `login response: HTTP ${response.status()} ${(await response.text()).slice(0, 300)}`).toBeTruthy();
  const result = await response.json() as { roles?: string[] };
  expect(result.roles).toContain("Teacher");
  await page.goto(`/app/${fixture.tenant}/teacher/subjects`);
  await expect(page).toHaveURL(new RegExp(`/app/${fixture.tenant}/teacher/subjects`));
}

test("signed-in teacher roster, gradebook persistence, picker, and timetable scope", async ({ browser }) => {
  test.setTimeout(180_000);
  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, fixture.eligible);

  console.info("[staff-e2e] signed-in teacher subjects page");
  await page.goto(`/app/${fixture.tenant}/teacher/subjects`);
  await expect(page.getByRole("heading", { name: "My Subjects" }).first()).toBeVisible();
  const cards = page.locator("section[aria-label='Mathematics classes']");
  await expect(cards.getByRole("heading", { name: "JSS 1" })).toBeVisible();
  await expect(cards.getByRole("heading", { name: "JSS 2" })).toBeVisible();
  const jss1Card = cards.locator("div.rounded-lg.border.p-4").filter({ has: page.getByRole("heading", { name: "JSS 1" }) });
  const jss2Card = cards.locator("div.rounded-lg.border.p-4").filter({ has: page.getByRole("heading", { name: "JSS 2" }) });
  await expect(jss1Card).toContainText("E2E-J1");
  await expect(jss1Card).toContainText("E2E-J1B");
  await expect(jss1Card).not.toContainText("E2E-J2");
  await expect(jss2Card).toContainText("E2E-J2");
  await expect(jss2Card).not.toContainText("E2E-J1");

  console.info("[staff-e2e] opening assessments workspace");
  await page.goto(`/app/${fixture.tenant}/teacher/assessments?classGroupId=${fixture.class1}&subjectId=${fixture.subject}`, { waitUntil: "domcontentloaded", timeout: 30_000 });
  console.info(`[staff-e2e] assessment document loaded url=${page.url()}`);
  // The shared Field component currently renders adjacent text labels without htmlFor bindings.
  // Assert the visible class/subject selects by their stable ordering after term selection.
  await expect(page.locator("select").nth(1)).toHaveValue(fixture.class1);
  await expect(page.locator("select").nth(2)).toHaveValue(fixture.subject);
  const addAssessment = page.getByRole("button", { name: "Add Assessment" });

  const selectDiagnostics = await page.locator("select").evaluateAll(nodes => nodes.map(node => ({ value: (node as HTMLSelectElement).value, options: Array.from((node as HTMLSelectElement).options).map(option => option.value) })));
  console.info(`[staff-e2e] assessment controls ready; selects=${JSON.stringify(selectDiagnostics)} buttonCount=${await addAssessment.count()} disabled=${await addAssessment.isDisabled()} alerts=${JSON.stringify(await page.locator('[role="alert"]').allInnerTexts())}`);

  await expect(addAssessment).toBeEnabled();
  await addAssessment.click();
  await page.getByPlaceholder("e.g. Test 1").fill("Browser Persistence Test");
  await page.getByLabel("Maximum Score").fill("20");
  await page.getByLabel("Weight (%)").fill("20");
  await page.getByRole("button", { name: "Create Score Sheet" }).click();
  await expect(page.getByText("Browser Persistence Test")).toBeVisible();
  const score = page.locator("input[id^='mobile-score-']").first();
  await score.fill("17");
  await page.getByRole("button", { name: "Save Scores" }).first().click();
  await expect(page.getByText("Scores saved.")).toBeVisible();
  await page.reload();
  await expect(page.getByText("Browser Persistence Test")).toBeVisible();
  await expect(page.locator("input[id^='mobile-score-']").first()).toHaveValue("17");

  for (const section of ["dashboard", "students"]) {
    await page.goto(`/app/${fixture.tenant}/teacher/${section}`);
    await expect(page.getByRole("heading", { name: "My Students" })).toBeVisible();
    await expect(page.getByText("E2E-J1")).toBeVisible();
    await expect(page.getByText("E2E-J2")).toBeVisible();
    await expect(page.locator("select").first()).toBeVisible();
  }
  await page.goto(`/app/${fixture.tenant}/teacher/timetable`);
  await expect(page.getByRole("heading", { name: "My Timetable" })).toBeVisible();
  const timetableGroups = page.locator("section").filter({ has: page.getByRole("heading", { name: "My Timetable" }) }).locator("h3");
  await expect(timetableGroups).toHaveCount(2);
  await expect(timetableGroups.nth(0)).toHaveText("JSS 1");
  await expect(timetableGroups.nth(1)).toHaveText("JSS 2");
  await expect(page.getByText(/No lessons scheduled for you in this class/)).toHaveCount(2);
  await context.close();

  const denied = await browser.newContext();
  const deniedPage = await denied.newPage();
  await signIn(deniedPage, fixture.ineligible);
  await deniedPage.goto(`/app/${fixture.tenant}/teacher/assessments?classGroupId=${fixture.class1}&subjectId=${fixture.subject}`);
  await expect(deniedPage.getByText(/requested class and subject are not available/i)).toBeVisible();
  await deniedPage.goto(`/app/${fixture.tenant}/teacher`);
  const token = (await denied.cookies())[0];
  expect(token?.name).toBe("school_platform_token");
  const response = await deniedPage.request.get(`${process.env.E2E_API_URL ?? "http://127.0.0.1:5221"}/api/assessments?academicTermId=${fixture.term}&classGroupId=${fixture.class1}&subjectId=${fixture.subject}`, { headers: { Authorization: `Bearer ${token?.value}` } });
  expect(response.status()).toBe(403);
  const past = await deniedPage.request.post(`${process.env.E2E_API_URL ?? "http://127.0.0.1:5221"}/api/auth/login`, { data: { email: fixture.past, password: fixture.password, tenantSlug: fixture.tenant } });
  const pastAuth = await past.json();
  const pastTimetable = await deniedPage.request.get(`${process.env.E2E_API_URL ?? "http://127.0.0.1:5221"}/api/me/classes/${fixture.pastClass}/timetable`, { headers: { Authorization: `Bearer ${pastAuth.accessToken}` } });
  expect(pastTimetable.status()).toBe(403);
  await denied.close();
});
