import { test } from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import fs from 'node:fs';
import vm from 'node:vm';
import { NextResponse } from 'next/server.js';

function load(file, imports = {}) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, {
    exports, require: name => imports[name], process: { env: {} },
    URL, URLSearchParams, Date, AbortSignal, console: { error() {} },
  });
  return exports;
}

function handler(fetchImpl) {
  return load('src/app/api/auth/change-password/route.ts', {
    'next/server': { NextResponse },
    '@/lib/api/authenticated-backend': { authenticatedBackendFetch: fetchImpl },
  }).POST;
}

function request(body) {
  return new Request('https://frontend.example/api/auth/change-password', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}),
  });
}

test('rejects a weak new password before calling the backend', async () => {
  const post = handler(async () => assert.fail('must not fetch'));
  const response = await post(request({ currentPassword: 'x', newPassword: 'short', confirmPassword: 'short' }));
  assert.equal(response.status, 400);
  const payload = await response.json();
  assert.match(payload.error, /12/);
});

test('rejects a mismatched confirmation before calling the backend', async () => {
  const post = handler(async () => assert.fail('must not fetch'));
  const response = await post(request({ currentPassword: 'x', newPassword: 'Strong password 123', confirmPassword: 'Different password 123' }));
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /do not match/);
});

test('rejects a missing current password before calling the backend', async () => {
  const post = handler(async () => assert.fail('must not fetch'));
  const response = await post(request({ currentPassword: '', newPassword: 'Strong password 123', confirmPassword: 'Strong password 123' }));
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /current password/i);
});

test('forwards a valid request with exactly the three fields and nothing else', async () => {
  const post = handler(async (path, options) => {
    assert.equal(path, '/api/auth/change-password');
    assert.equal(options.method, 'POST');
    const forwarded = JSON.parse(options.body);
    assert.deepEqual(Object.keys(forwarded).sort(), ['confirmPassword', 'currentPassword', 'newPassword']);
    assert.equal(forwarded.newPassword, 'Strong password 123');
    return Response.json({ status: 'changed', message: 'Your password has been changed.' });
  });
  const response = await post(request({ currentPassword: 'old', newPassword: 'Strong password 123', confirmPassword: 'Strong password 123', userId: 'should-be-ignored', email: 'should-be-ignored' }));
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.deepEqual(payload, { status: 'changed', message: 'Your password has been changed.' });
  assert.equal(payload.newPassword, undefined);
  assert.equal(payload.currentPassword, undefined);
});

test('an unauthenticated caller gets 401 without a backend call', async () => {
  const post = handler(async () => null);
  const response = await post(request({ currentPassword: 'old', newPassword: 'Strong password 123', confirmPassword: 'Strong password 123' }));
  assert.equal(response.status, 401);
  assert.match((await response.json()).error, /Not authenticated/);
});

test('rate-limited and backend rejections are preserved', async () => {
  const post = handler(async () => Response.json({ status: 'incorrect_current_password', message: 'The current password is incorrect.' }, { status: 400 }));
  const response = await post(request({ currentPassword: 'old', newPassword: 'Strong password 123', confirmPassword: 'Strong password 123' }));
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { status: 'incorrect_current_password', message: 'The current password is incorrect.' });

  const limited = handler(async () => new Response('private backend detail', { status: 429 }));
  const limitedResponse = await limited(request({ currentPassword: 'old', newPassword: 'Strong password 123', confirmPassword: 'Strong password 123' }));
  assert.equal(limitedResponse.status, 429);
  assert.ok(!(await limitedResponse.text()).includes('private backend detail'));
});
