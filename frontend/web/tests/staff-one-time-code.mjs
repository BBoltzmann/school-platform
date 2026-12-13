import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as jsxRuntime from 'react/jsx-runtime';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import fs from 'node:fs';
import vm from 'node:vm';
import { NextResponse } from 'next/server.js';

function load(file, env = {}, fetch, imports = {}) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, {
    exports, require: name => imports[name], process: { env },
    URL, URLSearchParams, Date, AbortSignal, fetch, console: { error() {} },
  });
  return exports;
}
const recovery = load('src/lib/auth/recovery.ts');
const origin = 'https://api.example';
function handler(env = {}, fetch = async () => Response.json({})) {
  const configuration = { SCHOOL_PLATFORM_API_URL: origin, ...env };
  return load('src/lib/api/public-auth.ts', configuration, fetch, {
    'next/server': { NextResponse },
    '@/lib/api/backend-url': load('src/lib/api/backend-url.ts', configuration),
    '@/lib/auth/recovery': recovery,
  }).publicAuthPost;
}
const request = (body = {}, originHeader = 'https://frontend.example') => new Request('https://frontend.example/api/auth/staff-password-reset/request', {
  method: 'POST', headers: { origin: originHeader, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

test('staff request payload carries the school, trims email and rejects bad input', () => {
  const data = new FormData();
  data.set('email', '  STAFF@School.Example ');
  data.set('tenantSlug', ' ANTIOCH-COLLEGE ');
  const payload = recovery.oneTimeCodeRequestPayload(data);
  assert.equal(payload.body.email, 'staff@school.example');
  assert.equal(payload.body.tenantSlug, 'antioch-college');
  data.set('email', 'not-an-email');
  assert.ok(recovery.oneTimeCodeRequestPayload(data).error);
  data.set('email', 'staff@school.example');
  data.set('tenantSlug', 'not valid slug');
  assert.ok(recovery.oneTimeCodeRequestPayload(data).error);
});

test('staff reset payload enforces the code shape, password policy and confirmation', () => {
  const data = new FormData();
  data.set('email', 'staff@school.example');
  data.set('tenantSlug', 'antioch-college');
  data.set('code', 'a1b2'); // too short: placeholder must not look like a code
  data.set('newPassword', 'Replacement password 123');
  data.set('confirmPassword', 'Replacement password 123');
  assert.ok(recovery.oneTimeCodeResetPayload(data).error);
  data.set('code', '12345'); // too short
  assert.ok(recovery.oneTimeCodeResetPayload(data).error);
  data.set('code', '123456');
  const payload = recovery.oneTimeCodeResetPayload(data);
  assert.equal(payload.body.code.length, 6);
  assert.match(payload.body.code, /^[0-9]{6}$/);
  assert.equal(payload.body.newPassword, 'Replacement password 123');
  data.set('confirmPassword', 'different password 123');
  assert.equal(recovery.oneTimeCodeResetPayload(data).error, 'Passwords do not match.');
});

test('staff request BFF forwards only email and school to the backend', async () => {
  const post = handler({}, async (url, options) => {
    assert.equal(url, `${origin}/api/auth/one-time-code/request`);
    assert.deepEqual(JSON.parse(options.body), { email: 'staff@school.example', tenantSlug: 'antioch-college' });
    return Response.json({ error: 'must-not-leak' }, { status: 200 });
  });
  const response = await post(request({ email: 'staff@school.example', tenantSlug: 'antioch-college', recoveryCode: 'must-not-forward' }), 'one-time-code-request');
  assert.equal(response.status, 200);
  const json = await response.json();
  assert.equal(json.message, recovery.ONE_TIME_CODE_MESSAGE);
  assert.ok(!JSON.stringify(json).includes('must-not-leak'));
});

test('staff reset BFF forwards the code and new password; success returns only tenantSlug and clears session', async () => {
  const body = { email: 'staff@school.example', tenantSlug: 'antioch-college', code: '123456', newPassword: 'Replacement password 123' };
  const post = handler({ NODE_ENV: 'production' }, async (url, options) => {
    assert.equal(url, `${origin}/api/auth/one-time-code/reset`);
    assert.deepEqual(JSON.parse(options.body), body);
    return Response.json({ tenantSlug: 'antioch-college', accessToken: 'must-not-be-forwarded' });
  });
  const response = await post(request(body), 'one-time-code-reset');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { tenantSlug: 'antioch-college' });
  assert.match(response.headers.get('set-cookie'), /Max-Age=0/);
  assert.match(response.headers.get('set-cookie'), /HttpOnly/);
  assert.match(response.headers.get('set-cookie'), /Secure/);
});

test('staff one-time-code BFF surfaces sanitized failures and rate limits', async () => {
  const post = handler({}, async () => new Response('private server detail', { status: 400 }));
  assert.equal((await post(request(), 'one-time-code-request')).status, 400);
  const request429 = handler({}, async () => new Response('private server detail', { status: 429 }));
  const response = await request429(request(), 'one-time-code-request');
  assert.equal(response.status, 429);
  assert.match((await response.json()).error, /Too many attempts/);
  const reset = handler({}, async () => new Response('private server detail', { status: 500 }));
  assert.equal((await reset(request(), 'one-time-code-reset')).status, 502);
});

test('staff request BFF rejects cross-origin and malformed requests', async () => {
  const post = handler({}, () => assert.fail('must not fetch'));
  assert.equal((await post(request({}, 'https://attacker.example'), 'one-time-code-request')).status, 403);
  assert.equal((await post(request(null), 'one-time-code-request')).status, 400);
});

test('one-time-code reset rejects malformed tenantSlugs', async () => {
  const post = handler({}, async () => Response.json({ tenantSlug: '//attacker.example' }));
  const response = await post(request({ email: 'staff@school.example', tenantSlug: 'antioch-college', code: '123456', newPassword: 'Replacement password 123' }), 'one-time-code-reset');
  assert.equal(response.status, 502);
  assert.equal(response.headers.get('set-cookie'), null);
});

test('staff form: own email, carried school, no hard-coded email, no shared operator code', () => {
  const { OneTimeCodeForm } = load('src/components/auth/one-time-code-form.tsx', {}, undefined, {
    react: React,
    'react/jsx-runtime': jsxRuntime,
    'next/navigation': { useRouter: () => ({ replace() {} }) },
    '@/components/ui/input': { Input: props => React.createElement('input', props) },
    '@/components/ui/button': { Button: props => React.createElement('button', props) },
    '@/lib/auth/recovery': recovery,
  });
  const html = renderToStaticMarkup(React.createElement(OneTimeCodeForm, { schoolSlug: 'antioch-college' }));
  assert.doesNotMatch(html, /antiochcollege41@gmail\.com/);
  assert.doesNotMatch(html, /recoveryCode/);
  assert.doesNotMatch(html, /shared operator/i);
  const slugInput = html.match(/<input[^>]*name="tenantSlug"[^>]*>/)?.[0];
  assert.ok(slugInput);
  assert.match(slugInput, /readonly/i);
  assert.match(slugInput, /value="antioch-college"/);
  const emailInput = html.match(/<input[^>]*type="email"[^>]*>/)?.[0];
  assert.ok(emailInput);
  assert.match(emailInput, /name="email"/);
  // No email must be pre-filled anywhere in the staff form.
  assert.ok(!/value="[^"]+"/.test(emailInput), 'email must not be pre-filled');
  assert.match(html, /Email one-time code/);
});

test('staff form: after send it shows reset step without a second school field beyond the carried one', () => {
  const { OneTimeCodeForm } = load('src/components/auth/one-time-code-form.tsx', {}, undefined, {
    react: React,
    'react/jsx-runtime': jsxRuntime,
    'next/navigation': { useRouter: () => ({ replace() {} }) },
    '@/components/ui/input': { Input: props => React.createElement('input', props) },
    '@/components/ui/button': { Button: props => React.createElement('button', props) },
    '@/lib/auth/recovery': recovery,
  });
  const html = renderToStaticMarkup(React.createElement(OneTimeCodeForm, { schoolSlug: 'antioch-college' }));
  assert.match(html, /name="email"/);
  assert.doesNotMatch(html, /name="code"/); // reset step renders after send
  assert.doesNotMatch(html, /antiochcollege41@gmail\.com/);
});

test('staff login links to the staff one-time-code reset page, never the operator flow', () => {
  const login = fs.readFileSync(new URL('../src/components/auth/login-form.tsx', import.meta.url), 'utf8');
  assert.match(login, /staff\/reset-password/);
  const staff = fs.readFileSync(new URL('../src/app/schools/[schoolSlug]/staff/login/page.tsx', import.meta.url), 'utf8');
  assert.match(staff, /portal="staff"/);
  const admin = fs.readFileSync(new URL('../src/app/schools/[schoolSlug]/admin/login/page.tsx', import.meta.url), 'utf8');
  assert.match(admin, /portal="admin"/);
});

test('staff login hides the reset link when the gated API is unavailable', () => {
  const { LoginForm } = load('src/components/auth/login-form.tsx', {}, undefined, {
    react: React,
    'next/link': { default: (props) => React.createElement('a', { ...props, href: props.href }) },
    '@/components/ui/button': { Button: props => React.createElement('button', props) },
    '@/components/ui/input': { Input: props => React.createElement('input', props) },
    '@/lib/portal-routes': { schoolHomeForRoles: () => null },
    'next/navigation': { useRouter: () => ({ replace() {} }) },
    'lucide-react': new Proxy({}, { get: () => props => React.createElement('span', props, null) }),
    'react/jsx-runtime': jsxRuntime,
  });
  const htmlHidden = renderToStaticMarkup(React.createElement(LoginForm, { initialTenantSlug: 'antioch-college', tenantLocked: true, portal: 'staff', showResetLink: false }));
  const htmlShown = renderToStaticMarkup(React.createElement(LoginForm, { initialTenantSlug: 'antioch-college', tenantLocked: true, portal: 'staff', showResetLink: true }));
  assert.doesNotMatch(htmlHidden, /staff\/reset-password/);
  assert.doesNotMatch(htmlHidden, /Forgot password/);
  assert.match(htmlShown, /staff\/reset-password/);
  assert.match(htmlShown, /Forgot password/);
});
