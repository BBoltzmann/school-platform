import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

type Fixture = { session: string; art: string; adminEmail: string; adminPassword: string; tenant: string; password: string; eligible: string; ineligible: string; past: string; class1: string; class2: string; pastClass: string; subject: string; term: string };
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
  page.on("pageerror", error => console.info("[staff-e2e]", error.message));
  page.on("response", r => { if (r.url().includes("/api/assessments")) console.info("[staff-e2e]", r.status(), r.url()); });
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
  await expect(page.getByRole("combobox", { name: "Class", exact: true })).toHaveValue(fixture.class1);
  await expect(page.getByRole("combobox", { name: "Subject", exact: true })).toHaveValue(fixture.subject);
  const addAssessment = page.getByRole("button", { name: "Add Assessment" });

  const selectDiagnostics = await page.locator("select").evaluateAll(nodes => nodes.map(node => ({ value: (node as HTMLSelectElement).value, options: Array.from((node as HTMLSelectElement).options).map(option => option.value) })));
  console.info(`[staff-e2e] assessment controls ready; selects=${JSON.stringify(selectDiagnostics)} buttonCount=${await addAssessment.count()} disabled=${await addAssessment.isDisabled()} alerts=${JSON.stringify(await page.locator('[role="alert"]').allInnerTexts())}`);

  await expect(addAssessment).toBeEnabled({ timeout: 30000 });
  await addAssessment.click();
  await page.locator("select").filter({ has: page.locator('option[value="Exam"]') }).selectOption("Exam");
  await page.getByPlaceholder("e.g. Test 1").fill("Browser Persistence Test");
  await page.getByLabel("Maximum Score").fill("20");
  await page.getByLabel("Weight (%)").fill("20");
  await page.getByRole("button", { name: "Create Score Sheet" }).click();
  await expect(page.getByText("Browser Persistence Test", { exact: true }).first()).toBeVisible();
  const query = new URLSearchParams({ academicTermId: fixture.term, classGroupId: fixture.class1, subjectId: fixture.subject });
  const gradebook = `/api/assessments/gradebook?${query}`;
  const ordinary = await (await page.request.get(gradebook)).json();
  expect(ordinary.students).toHaveLength(2);
  const exam = ordinary.assessments[0];
  expect(exam.type).toBe("Exam");
  const sheet = `/api/assessments/${exam.assessmentId}/scores`;
  const [prior, other] = ordinary.students;
  const earlier = await page.request.post("/api/assessments", { data: {
    academicTermId: fixture.term, classGroupId: fixture.class1, subjectId: fixture.subject,
    type: "Test", title: "Earlier test", maximumScore: 10, weightPercentage: 10,
  } });
  expect(earlier.ok()).toBeTruthy();
  const earlierSheet = `/api/assessments/${(await earlier.json()).id}/scores`;
  const earlierSave = await page.request.put(earlierSheet, { data: {
    scores: [{ studentId: prior.studentId, rawScore: 7.5 }],
  } });
  expect(earlierSave.ok()).toBeTruthy();
  const examCard = `assessment-${exam.assessmentId}`;
  // Transition the very same ordinary offering to a legacy timetable group.
  const group = randomUUID();
  console.info("Exam trace", fixture.session, query.toString(), exam.assessmentId, group, ordinary.students.map((s: { studentId: string }) => s.studentId).join(","));
  console.info(execFileSync("psql", ["-h", "127.0.0.1", "-U", "e2e_user", "-d", "school_e2e", "-v", "ON_ERROR_STOP=1"], {
    env: { ...process.env, PGPASSWORD: "e2e_disposable_only" }, encoding: "utf8",
    input: `BEGIN;
      SELECT "Id" AS assignment FROM teaching_assignments WHERE "ClassGroupId"='${fixture.class1}' AND "SubjectId"='${fixture.subject}' AND "IsActive";
      INSERT INTO class_subjects ("Id","TenantId","ClassGroupId","SubjectId","CreatedAtUtc","IsActive")
      SELECT gen_random_uuid(),"TenantId",'${fixture.class1}',"Id",now(),true FROM subjects WHERE "Id" IN ('${fixture.subject}','${fixture.art}') ON CONFLICT DO NOTHING;
      INSERT INTO parallel_subject_groups ("Id","TenantId","ClassGroupId","AcademicSessionId","CreatedAtUtc","IsActive")
      SELECT '${group}',"TenantId",'${fixture.class1}','${fixture.session}',now(),true FROM subjects WHERE "Id"='${fixture.subject}';
      INSERT INTO parallel_subject_group_members ("Id","TenantId","ParallelSubjectGroupId","ClassSubjectId","CreatedAtUtc")
      SELECT gen_random_uuid(),"TenantId",'${group}',"Id",now() FROM class_subjects WHERE "ClassGroupId"='${fixture.class1}' RETURNING "ClassSubjectId";
      COMMIT;`,
  }));
  await page.reload();
  await page.getByTestId(examCard).getByRole("button", { name: "Enter Scores" }).click();
  await expect(page.getByTestId(examCard)).toContainText("0 of 1 students scored · 1 pending");
  await expect(page.locator("input[id^='mobile-score-']")).toHaveCount(1);
  await expect(page.locator(`#mobile-score-${prior.studentId}`)).toBeEditable();
  expect((await page.request.put(sheet, { data: {
    scores: [{ studentId: other.studentId, rawScore: 9 }],
  } })).status()).toBe(400);
  const score = page.locator("input[id^='mobile-score-']").first();
  await score.fill("17");
  await page.getByRole("button", { name: "Save Scores" }).first().click();
  await expect(page.getByText("Scores saved.")).toBeVisible();
  await page.reload();
  await page.getByTestId(examCard).getByRole("button", { name: "Enter Scores" }).click();
  await expect(page.getByText("Browser Persistence Test", { exact: true }).first()).toBeVisible();
  await expect(page.locator("input[id^='mobile-score-']").first()).toHaveValue("17");

  const admin = await browser.newPage();
  expect((await admin.request.post("/api/auth/login", { data: {
    email: fixture.adminEmail, password: fixture.adminPassword, tenantSlug: fixture.tenant,
  } })).ok()).toBeTruthy();
  expect((await (await admin.request.get(gradebook)).json()).students).toHaveLength(1);
  await admin.goto(`/app/${fixture.tenant}/assessments`);
  await admin.getByRole("combobox", { name: "Academic Term", exact: true }).selectOption(fixture.term);
  await admin.getByRole("combobox", { name: "Class", exact: true }).selectOption(fixture.class1);
  await admin.getByRole("combobox", { name: "Subject", exact: true }).selectOption(fixture.subject);
  await admin.getByTestId(examCard).getByRole("button", { name: "Enter Scores" }).click();
  await expect(admin.locator(`#mobile-score-${prior.studentId}`)).toHaveValue("17");
  for (const [index, subjectId] of [fixture.art, fixture.subject].entries()) {
    const choice = await admin.request.put(`/api/students/${ordinary.students[index].studentId}/parallel-subject-choice`, {
      data: { academicSessionId: fixture.session, classGroupId: fixture.class1, parallelSubjectGroupId: group, subjectId },
    });
    expect(choice.ok(), await choice.text()).toBeTruthy();
    if (index === 0) {
      await page.reload();
      await page.getByTestId(examCard).getByRole("button", { name: "Enter Scores" }).click();
      await expect(page.getByText(/No eligible students/)).toBeVisible();
      await expect(page.getByTestId(examCard)).toContainText("0 of 0 students scored · 0 pending");
    }
  }
  for (const viewer of [admin, page]) {
    const result = await (await viewer.request.get(sheet)).json();
    expect(result.students.map((s: { studentId: string }) => s.studentId)).toEqual([other.studentId]);
    const book = await (await viewer.request.get(gradebook)).json();
    expect(book.students).toMatchObject([
      { studentId: prior.studentId, isEligibleForEntry: false },
      { studentId: other.studentId, isEligibleForEntry: true },
    ]);
    expect(book.students[0].scores).toEqual(expect.arrayContaining([
      expect.objectContaining({ rawScore: 7.5 }),
      expect.objectContaining({ assessmentId: exam.assessmentId, rawScore: 17 }),
    ]));
  }
  expect((await page.request.put(sheet, { data: {
    scores: [{ studentId: prior.studentId, rawScore: 8 }],
  } })).status()).toBe(400);
  await admin.close();
  await page.reload();
  await page.getByTestId(examCard).getByRole("button", { name: "Enter Scores" }).click();
  await expect(page.locator("input[id^='mobile-score-']")).toHaveCount(1);
  await expect(page.locator(`#mobile-score-${other.studentId}`)).toBeEditable();
  await expect(page.getByTestId(examCard)).toContainText("0 of 1 students scored · 1 pending");

  for (const section of ["dashboard", "students"]) {
    await page.goto(`/app/${fixture.tenant}/teacher/${section}`);
    await expect(page.getByRole("heading", { name: "My Students", level: 2 })).toBeVisible();
    await expect(page.getByText("E2E-J1", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("E2E-J2", { exact: true }).first()).toBeVisible();
    await expect(page.locator("select").first()).toBeVisible();
  }
  await page.goto(`/app/${fixture.tenant}/teacher/timetable`);
  await expect(page.getByRole("heading", { name: "My Timetable", level: 2 })).toBeVisible();
  const timetableGroups = page.locator("section").filter({ has: page.getByRole("heading", { name: "My Timetable", level: 2 }) }).locator("h3");
  await expect(timetableGroups).toHaveCount(2);
  await expect(timetableGroups.nth(0)).toHaveText("JSS 1");
  await expect(timetableGroups.nth(1)).toHaveText("JSS 2");
  await expect(page.getByText(/No lessons scheduled for you in this class/)).toHaveCount(2);
  await context.close();

  const denied = await browser.newContext();
  const deniedPage = await denied.newPage();
  await signIn(deniedPage, fixture.ineligible);
  expect((await deniedPage.request.get(sheet)).status()).toBe(403);
  expect((await deniedPage.request.get(gradebook)).status()).toBe(403);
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
