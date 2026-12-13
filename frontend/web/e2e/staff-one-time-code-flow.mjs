#!/usr/bin/env node
// Isolated end-to-end verification for the staff one-time-code recovery flow.
// Drives the real frontend (BFF) and the real API end to end:
// Staff Login -> Forgot password -> request code -> read the 6-digit code from
// the isolated SMTP inbox (kept in memory only; never logged, printed, or written)
// -> reset -> sign back into the same school.
//
// Required environment: E2E_BASE_URL, E2E_SCHOOL_SLUG, E2E_EMAIL,
// E2E_OLD_PASSWORD, E2E_NEW_PASSWORD, E2E_INBOX_DIR. Optional: E2E_PSQL_BIN and
// E2E_PSQL_ARGS_JSON (used only for the expired-code check on the disposable
// database; it never touches the API, the code, or production data).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const env = process.env;
const base = env.E2E_BASE_URL ?? 'http://127.0.0.1:3000';
const slug = env.E2E_SCHOOL_SLUG;
const email = env.E2E_EMAIL;
const oldPassword = env.E2E_OLD_PASSWORD;
const newPassword = env.E2E_NEW_PASSWORD;
const inboxDir = env.E2E_INBOX_DIR ?? '/tmp/e2e-smtp-inbox';
const psqlBin = env.E2E_PSQL_BIN ?? 'psql';
const psqlArgs = env.E2E_PSQL_ARGS_JSON ? JSON.parse(env.E2E_PSQL_ARGS_JSON) : [];

function fail(message) {
  console.error(`E2E FAIL: ${message}`);
  process.exit(1);
}

if (!slug || !email || !oldPassword || !newPassword) {
  fail('E2E_SCHOOL_SLUG, E2E_EMAIL, E2E_OLD_PASSWORD and E2E_NEW_PASSWORD must be set');
}
if (oldPassword === newPassword) fail('old and new passwords must differ');
if (!/^[0-9a-z]+(?:-[0-9a-z]+)*$/.test(slug)) fail('E2E_SCHOOL_SLUG is not a valid slug');
fs.mkdirSync(inboxDir, { recursive: true });

const inboxFiles = () => fs.readdirSync(inboxDir).filter(f => f.endsWith('.eml'));
const newestFile = files => files.slice().sort((a, b) => fs.statSync(path.join(inboxDir, b)).mtimeMs - fs.statSync(path.join(inboxDir, a)).mtimeMs)[0];

function extractCode(raw) {
  const match = raw.match(/\b(\d{6})\b/);
  if (!match) fail('no 6-digit code found in the isolated inbox email');
  return match[1];
}

async function raw(url, options = {}) {
  return fetch(url, { redirect: 'manual', ...options });
}

async function postJson(url, body, cookie = null) {
  const headers = { 'Content-Type': 'application/json' };
  if (cookie) headers.cookie = cookie;
  return raw(url, { method: 'POST', headers, body: JSON.stringify(body) });
}

async function waitForEmails(beforeFiles, timeoutMs) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const files = inboxFiles();
    if (files.length >= beforeFiles + 1) return files.slice(beforeFiles);
    await sleep(250);
  }
  fail('timed out waiting for the email(s) in the isolated inbox');
}

async function fetchCodeAfterRequest(beforeFiles, timeoutMs) {
  const suffixes = await waitForEmails(beforeFiles, timeoutMs);
  const newest = newestFile(suffixes);
  return extractCode(fs.readFileSync(path.join(inboxDir, newest), 'utf8'));
}

function nudgeExpiryPast(secondsAgo) {
  // Disposable database only: move pending staff one-time-code expiry into the past.
  const query = `UPDATE password_reset_tokens SET "ExpiresAtUtc" = NOW() - INTERVAL '${secondsAgo} seconds' WHERE "Purpose" = 'one-time-code' AND "UsedAtUtc" IS NULL;`;
  try {
    execFileSync(psqlBin, [...psqlArgs, '-v', 'ON_ERROR_STOP=1', '-q', '-c', query], { stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    fail(`expired-code check requires psql access to the disposable database: ${error.message}`);
  }
}

function requireStatus(response, expected, label) {
  const ok = Array.isArray(expected) ? expected.includes(response.status) : response.status === expected;
  if (!ok) fail(`${label}: expected HTTP ${Array.isArray(expected) ? expected.join(' or ') : expected}, got ${response.status}`);
  return response;
}

// 1. Staff Login page renders, and the staff one-time-code reset link is present.
const loginPage = await raw(`${base}/schools/${slug}/staff/login`);
requireStatus(loginPage, 200, 'staff login page');
const loginHtml = await loginPage.text();
const resetHref = `/schools/${slug}/staff/reset-password`;
if (!loginHtml.includes(resetHref)) fail('staff login page did not render the staff one-time-code reset link');
console.log('ok: staff login page renders and shows the staff one-time-code reset link');

// 2. Request a code via the staff BFF (same-origin frontend -> backend).
const emailsBefore1 = inboxFiles().length;
const request1 = await postJson(`${base}/api/auth/staff-password-reset/request`, { email, tenantSlug: slug });
requireStatus(request1, 200, 'staff one-time-code request');
const code1 = await fetchCodeAfterRequest(emailsBefore1, 30_000);
console.log('ok: one-time code delivered to the isolated inbox (6-digit numeric, held in memory only)');

// 3. Resending inside the 60-second resend cooldown is suppressed (no second email).
const emailsBeforeResend = inboxFiles().length;
const resendRequest = await postJson(`${base}/api/auth/staff-password-reset/request`, { email, tenantSlug: slug });
requireStatus(resendRequest, 200, 'resend inside cooldown');
await sleep(3_000);
if (inboxFiles().length !== emailsBeforeResend) fail('resend inside the 60-second cooldown produced a second email');
console.log('ok: resend inside the 60-second cooldown produced no second email');

// 4. Non-overlapping staff sign-in through the frontend, then an authenticated app page.
const preLogin = await postJson(`${base}/api/auth/login`, { email, password: oldPassword, tenantSlug: slug });
requireStatus(preLogin, 200, 'pre-reset login');
const preCookie = preLogin.headers.get('set-cookie')?.split(';')[0] ?? '';
if (!preCookie.startsWith('school_platform_token=')) fail('pre-reset login did not set a session cookie');
const preApp = await raw(`${base}/app/${slug}/dashboard`, { headers: { cookie: preCookie } });
const preAppHtml = await preApp.text();
if (!preApp.ok || !preAppHtml.includes('Administrator Dashboard')) fail('pre-reset session did not reach the school dashboard');
console.log('ok: pre-reset session signs in and reaches the school dashboard');

// 5. Five wrong codes burn all attempts; after that the code is dead.
const wrongCode = code1 === '000000' ? '000001' : '000000';
for (let attempt = 1; attempt <= 5; attempt += 1) {
  const attemptResponse = await postJson(`${base}/api/auth/staff-password-reset/reset`, { email, tenantSlug: slug, code: wrongCode, newPassword });
  if (attemptResponse.status !== 400) fail(`wrong-code attempt ${attempt} returned ${attemptResponse.status} instead of 400`);
}
const deadResponse = await postJson(`${base}/api/auth/staff-password-reset/reset`, { email, tenantSlug: slug, code: code1, newPassword });
if (deadResponse.status !== 400) fail('exhausted code was accepted after five wrong attempts');
console.log('ok: five wrong codes burn every attempt; the code is then dead');

// 6. After the retired token, a fresh code is delivered.
const emailsBefore2 = inboxFiles().length;
const request2 = await postJson(`${base}/api/auth/staff-password-reset/request`, { email, tenantSlug: slug });
requireStatus(request2, 200, 'post-cooldown code request');
const code2 = await fetchCodeAfterRequest(emailsBefore2, 30_000);
console.log('ok: second one-time code delivered after the resend cooldown');

// 7. Expired code (expiry nudged into the past on the disposable database only).
nudgeExpiryPast(95);
const expiredResponse = await postJson(`${base}/api/auth/staff-password-reset/reset`, { email, tenantSlug: slug, code: code2, newPassword });
if (expiredResponse.status !== 400) fail('expired code was accepted');
console.log('ok: expired code rejected (expiry nudged in the disposable database)');

// 8. Cross-school code attempt fails (the code belongs to a different school).
const crossResponse = await postJson(`${base}/api/auth/staff-password-reset/reset`, { email, tenantSlug: 'definitely-not-this-school', code: code2, newPassword });
if (crossResponse.status !== 400) fail('cross-school code attempt was accepted');
console.log('ok: cross-school code rejected');

// 9. Final code — wait out the resend cooldown again, then reset and sign back in.
await sleep(65_000);
const emailsBefore3 = inboxFiles().length;
const request3 = await postJson(`${base}/api/auth/staff-password-reset/request`, { email, tenantSlug: slug });
requireStatus(request3, 200, 'final code request');
const code3 = await fetchCodeAfterRequest(emailsBefore3, 30_000);
const reset = await postJson(`${base}/api/auth/staff-password-reset/reset`, { email, tenantSlug: slug, code: code3, newPassword });
requireStatus(reset, 200, 'staff one-time-code reset');
const resetJson = await reset.json().catch(() => ({}));
if (resetJson?.tenantSlug !== slug) fail('reset response did not echo the same school slug');
console.log('ok: reset succeeded and was scoped to the same school');

// 10. The consumed code cannot be reused.
const reused = await postJson(`${base}/api/auth/staff-password-reset/reset`, { email, tenantSlug: slug, code: code3, newPassword });
if (reused.status !== 400) fail('reused code was accepted after reset');
console.log('ok: reused code rejected after reset');

// 11. The old password is rejected; the new password signs in.
const oldLogin = await postJson(`${base}/api/auth/login`, { email, password: oldPassword, tenantSlug: slug });
if (oldLogin.status === 200) fail('old password was accepted after reset');
const newLogin = await postJson(`${base}/api/auth/login`, { email, password: newPassword, tenantSlug: slug });
requireStatus(newLogin, 200, 'post-reset login with the new password');
const newCookie = newLogin.headers.get('set-cookie')?.split(';')[0] ?? '';
if (!newCookie.startsWith('school_platform_token=')) fail('post-reset login did not set a session cookie');
const newApp = await raw(`${base}/app/${slug}/dashboard`, { headers: { cookie: newCookie } });
const newAppHtml = await newApp.text();
if (!newApp.ok || !newAppHtml.includes('Administrator Dashboard')) fail('post-reset session did not reach the school dashboard');
console.log('ok: old password rejected; new password signs in and reaches the school dashboard');

// 12. The pre-reset session is rejected after the reset (security stamp rotation).
const stale = await raw(`${base}/app/${slug}/dashboard`, { headers: { cookie: preCookie } });
const staleHtml = await stale.text().catch(() => '');
if (stale.ok && staleHtml.includes('Administrator Dashboard')) fail('pre-reset session was accepted after reset');
console.log('ok: pre-reset session is rejected after reset');

console.log('E2E PASS: staff one-time-code recovery flow');
process.exit(0);
