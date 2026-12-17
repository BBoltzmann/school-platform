import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// Run only against the repository's disposable fictional fixture, never production.
const fixture = JSON.parse(readFileSync(join(process.cwd(), "e2e/fixture.json"), "utf8"));
const api = process.env.E2E_API_URL ?? "http://127.0.0.1:5221";

test("legacy score entry, empty-state explanation, reviewed choices and export", async ({ browser, request }) => {
  test.setTimeout(120_000);
  expect(new URL(api).hostname).toMatch(/^(127\.0\.0\.1|localhost)$/);
  const login = await request.post(`${api}/api/auth/login`, { data: { email: fixture.adminEmail, password: fixture.adminPassword, tenantSlug: fixture.tenant } });
  expect(login.ok()).toBeTruthy();
  const headers = { Authorization: `Bearer ${(await login.json()).accessToken}` };
  async function get(path: string) { const r = await request.get(`${api}${path}`, { headers }); expect(r.ok(), await r.text()).toBeTruthy(); return r.json(); }
  async function post(path: string, data: unknown) { const r = await request.post(`${api}${path}`, { headers, data }); expect(r.ok(), await r.text()).toBeTruthy(); return r.json(); }
  async function put(path: string, data: unknown) { const r = await request.put(`${api}${path}`, { headers, data }); expect(r.ok(), await r.text()).toBeTruthy(); return r.json(); }
  const setup = await get('/api/assessments/setup');
  const academic = await get('/api/academics/setup');
  const suffix = Date.now().toString();
  const staff = (await get('/api/staff')).find((s: { email: string }) => s.email === fixture.eligible);
  const first = await post('/api/academics/classes', { campusId: academic.campuses[0].id, academicLevelId: academic.levels[0].id, name: `SS1 ${suffix}` });
  const originalClass = await post('/api/academics/classes', { campusId: academic.campuses[0].id, academicLevelId: academic.levels[0].id, name: `SS2 ${suffix}` });
  const class1 = first.id, class2 = originalClass.id;
  for (const classGroupId of [class1, class2]) {
    await post('/api/teaching-assignments', { staffMemberId: staff.id, academicSessionId: setup.currentSession.id, classGroupId, subjectId: fixture.subject });
    await post('/api/students', { admissionNumber: `SCORED-${classGroupId}`, firstName: 'Scored', lastName: 'Pupil', dateOfBirth: '2010-01-01', gender: 'Female', admissionDate: '2025-01-01', academicSessionId: setup.currentSession.id, academicLevelId: originalClass.academicLevelId, classGroupId });
  }
  // Add a pupil without evidence; no choice will be manufactured for them.
  await post('/api/students', { admissionNumber: `UNRESOLVED-${suffix}`, firstName: 'Unresolved', lastName: 'Pupil', dateOfBirth: '2010-01-01', gender: 'Female', admissionDate: '2025-01-01', academicSessionId: setup.currentSession.id, academicLevelId: originalClass.academicLevelId, classGroupId: class2 });
  const alternative = await post('/api/academics/subjects', { name: `Alternative ${suffix}`, code: `ALT-${suffix}`, category: 'Elective' });
  const assessment = await post('/api/assessments', { academicTermId: fixture.term, classGroupId: class2, subjectId: fixture.subject, type: 'Test', title: `Legacy entry ${suffix}`, maximumScore: 20, weightPercentage: 20 });
  const before = await get(`/api/assessments/${assessment.id}/scores`);
  const scoredPupil = before.students.find((s: { studentName: string }) => !s.studentName.includes('Unresolved'));
  await put(`/api/assessments/${assessment.id}/scores`, { expectedRevision: before.revision, scores: [{ studentId: scoredPupil.studentId, rawScore: 12 }] });
  const offered = await put(`/api/academics/classes/${class2}/subjects`, { subjectIds: [fixture.subject, alternative.id] });
  await put(`/api/timetable/classes/${class2}/requirements`, { requirements: [{ subjectId: fixture.subject, periodsPerWeek: 3 }, { subjectId: alternative.id, periodsPerWeek: 3 }] });
  const group = await post(`/api/academics/classes/${class2}/parallel-subject-groups`, { academicSessionId: setup.currentSession.id, displayName: `Review options ${suffix}`, classSubjectIds: offered.subjects.map((s: { id: string }) => s.id) });
  expect(group.isDraft).toBe(true);
  const sheet = await get(`/api/assessments/${assessment.id}/scores`);
  expect(sheet.students).toHaveLength(1);
  expect(sheet.students[0].studentId).toBe(scoredPupil.studentId);
  expect(sheet.readiness.reasons).toContain('missing_parallel_choices');

  const teacher = await browser.newContext(); const page = await teacher.newPage();
  const signed = await page.request.post('/api/auth/login', { data: { email: fixture.eligible, password: fixture.password, tenantSlug: fixture.tenant } });
  expect(signed.ok()).toBeTruthy();
  await page.goto(`/app/${fixture.tenant}/teacher/assessments?classGroupId=${class2}&subjectId=${fixture.subject}`);
  const assessmentCard = page.locator('div.p-5').filter({ has: page.getByText(assessment.title, { exact: true }) }).filter({ has: page.getByRole('button', { name: 'Enter Scores' }) });
  await assessmentCard.getByRole('button', { name: 'Enter Scores' }).click();
  await expect(page.locator('input[id^="mobile-score-"]')).toHaveCount(1);
  await expect(page.locator('input[id^="mobile-score-"]')).toHaveValue('12');
  await page.locator('input[id^="mobile-score-"]').fill('14');
  await page.getByRole('button', { name: 'Save Scores' }).first().click();
  await expect(page.getByText('Scores saved.')).toBeVisible();
  await expect(page.getByText(/student choice\(s\) need administrator review/)).toBeVisible();
  await page.goto(`/app/${fixture.tenant}/teacher/assessments?classGroupId=${class1}&subjectId=${fixture.subject}`);
  await expect(page.locator('select').nth(1)).toHaveValue(class1);
  await page.goto(`/app/${fixture.tenant}/teacher/assessments?classGroupId=${class2}&subjectId=${fixture.subject}`);
  await expect(page.locator('select').nth(1)).toHaveValue(class2);
  await expect(page.getByText(assessment.title, { exact: true }).first()).toBeVisible();

  const admin = await browser.newContext(); const adminPage = await admin.newPage();
  expect((await adminPage.request.post('/api/auth/login', { data: { email: fixture.adminEmail, password: fixture.adminPassword, tenantSlug: fixture.tenant } })).ok()).toBeTruthy();
  await adminPage.goto(`/app/${fixture.tenant}/assessments/readiness`);
  await expect(adminPage.getByRole('heading', { name: 'Assessment readiness', exact: true })).toBeVisible();
  const groupCard = adminPage.locator('section.rounded-xl').filter({ has: adminPage.getByText(`SS2 ${suffix} · Review options ${suffix} · Draft`, { exact: true }) });
  await expect(groupCard.getByText(/Suggested from existing scores/)).toBeVisible();
  const pupil = groupCard.locator('fieldset').filter({ has: adminPage.getByText(scoredPupil.studentName, { exact: true }) });
  await expect(pupil.getByRole('checkbox', { name: 'Confirm this student’s choice' })).not.toBeChecked();
  await pupil.getByRole('checkbox', { name: 'Confirm this student’s choice' }).check();
  await adminPage.getByRole('button', { name: 'Save confirmed choices' }).click();
  await expect(adminPage.getByText('Reviewed choices saved. Existing scores were preserved.')).toBeVisible();
  const after = await get(`/api/assessments/${assessment.id}/scores`);
  expect(after.students[0].rawScore).toBe(14);
  expect(after.students).toHaveLength(1);
  const report = await get(`/api/assessments/readiness/report?academicTermId=${fixture.term}`);
  expect(report.groups.find((g: { groupId: string }) => g.groupId === group.id).unresolvedStudents).toBeGreaterThan(0);
  const exported = await page.request.get(`/api/assessments/gradebook/export?academicTermId=${fixture.term}&classGroupId=${class2}&subjectId=${fixture.subject}`);
  expect(exported.ok()).toBeTruthy();
  expect(exported.headers()['content-type']).toContain('spreadsheetml');
  expect((await exported.body()).subarray(0, 2).toString()).toBe('PK');
  await teacher.close(); await admin.close();
});
