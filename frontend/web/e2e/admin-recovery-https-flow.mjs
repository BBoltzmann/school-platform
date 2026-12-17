#!/usr/bin/env node
// Isolated admin-triggered verification for the HTTPS sender path.
// Drives the real frontend (BFF) and the real API end to end:
// admin signs in through the real login route -> finds the eligible staff
// member through the staff list -> calls the SAME BFF route the admin card
// uses -> the six-digit code reaches the isolated HTTPS inbox (kept in memory
// only; never logged, printed, or written anywhere besides the inbox).
//
// Required environment: E2E_BASE_URL, E2E_SCHOOL_SLUG, E2E_EMAIL,
// E2E_ADMIN_PASSWORD, E2E_TEACHER_EMAIL, E2E_INBOX_DIR.
import fs from 'node:fs';
import path from 'node:path';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const env = process.env;
const base = env.E2E_BASE_URL ?? 'http://127.0.0.1:3000';
const slug = env.E2E_SCHOOL_SLUG;
const email = env.E2E_EMAIL;
const adminPassword = env.E2E_ADMIN_PASSWORD;
const teacherEmail = env.E2E_TEACHER_EMAIL;
const inboxDir = env.E2E_INBOX_DIR ?? '/tmp/e2e-https-inbox';

function fail(message) {
  console.error(`E2E FAIL: ${message}`);
  process.exit(1);
}

if (!slug || !email || !adminPassword || !teacherEmail) {
  fail('E2E_SCHOOL_SLUG, E2E_EMAIL, E2E_ADMIN_PASSWORD and E2E_TEACHER_EMAIL must be set');
}
if (!/^[0-9a-z]+(?:-[0-9a-z]+)*$/.test(slug)) fail('E2E_SCHOOL_SLUG is not a valid slug');
fs.mkdirSync(inboxDir, { recursive: true });

const inboxFiles = () => fs.readdirSync(inboxDir).filter(f => f.endsWith('.eml'));
const newestFile = files => files.slice().sort((a, b) =>
  fs.statSync(path.join(inboxDir, b)).mtimeMs - fs.statSync(path.join(inboxDir, a)).mtimeMs)[0];

async function raw(url, options = {}) {
  return fetch(url, { redirect: 'manual', ...options });
}

async function postJson(url, body, cookie = null) {
  const headers = { 'Content-Type': 'application/json' };
  if (cookie) headers.cookie = cookie;
  return raw(url, { method: 'POST', headers, body: JSON.stringify(body) });
}

async function waitForInboxFile(beforeFiles, timeoutMs) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const files = inboxFiles();
    if (files.length >= beforeFiles + 1) return newestFile(files);
    await sleep(250);
  }
  fail('timed out waiting for the email in the isolated HTTPS inbox');
}

// 1. Admin signs in through the real frontend (BFF) login route.
let login;
try {
  login = await postJson(`${base}/api/auth/login`, { email, password: adminPassword, tenantSlug: slug });
} catch (error) {
  fail(`admin sign-in request failed: ${error.message}`);
}
if (login.status !== 200) fail(`admin sign-in returned HTTP ${login.status}`);
const setCookie = login.headers.get('set-cookie');
const cookie = setCookie?.split(';')[0] ?? '';
if (!cookie.startsWith('school_platform_token=')) fail('admin sign-in did not set a session cookie');
console.log('ok: admin signed in through the real login route');

// 2. Find the eligible staff member through the real staff list BFF route.
let staffResponse;
try {
  staffResponse = await raw(`${base}/api/staff`, { headers: { cookie } });
} catch (error) {
  fail(`staff list request failed: ${error.message}`);
}
if (!staffResponse.ok) fail(`staff list returned HTTP ${staffResponse.status}`);
const staff = await staffResponse.json();
const target = Array.isArray(staff) ? staff.find(member => member.email === teacherEmail) : null;
if (!target) fail('no staff record matched the expected recovery email');
console.log('ok: eligible staff member found through the staff list');

// 3. Admin triggers the SAME BFF route the staff profile card uses. The admin
//    page must never render the code — the BFF response carries status/message
//    only.
const beforeCount = inboxFiles().length;
const beforeFiles = beforeCount;
let recovery;
try {
  recovery = await raw(`${base}/api/staff/${target.id}/password-recovery`, {
    method: 'POST',
    headers: { cookie },
  });
} catch (error) {
  fail(`admin-triggered recovery request failed: ${error.message}`);
}
const recoveryBody = await recovery.json().catch(() => null);
if (recovery.status !== 200) fail(`admin-triggered recovery returned HTTP ${recovery.status}`);
if (!recoveryBody || recoveryBody.status !== 'sent') fail('admin-triggered recovery did not report sent');
const body = JSON.stringify(recoveryBody);
const code = await (async () => {
  const file = await waitForInboxFile(beforeFiles, 30_000);
  const raw = fs.readFileSync(path.join(inboxDir, file), 'utf8');
  const match = raw.match(/\b(\d{6})\b/);
  if (!match) fail('no 6-digit code found in the delivered inbox email');
  return match[1];
})();
if (body.includes(code)) fail('admin recovery response leaked the delivered code');
console.log('ok: admin recovery reported sent; the real delivery reached the isolated HTTPS inbox');

console.log('E2E PASS: admin-triggered recovery through the HTTPS sender');
process.exit(0);
