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
const recovery = load('src/lib/auth/admin-recovery.ts');

function route(fetchImpl) {
  return load('src/app/api/staff/[id]/password-recovery/route.ts', {
    'next/server': { NextResponse },
    '@/lib/api/authenticated-backend': { authenticatedBackendFetch: fetchImpl },
    '@/lib/auth/admin-recovery': recovery,
  }).POST;
}

function request(id = 'staff-1') {
  return new Request(`https://frontend.example/api/staff/${id}/password-recovery`, {
    method: 'POST',
  });
}

const params = id => ({ params: Promise.resolve({ id }) });

test('successful send passes through the backend success unchanged', async () => {
  const post = route(async (path, options) => {
    assert.equal(path, '/api/staff/staff-1/password-recovery');
    assert.equal(options.method, 'POST');
    // the bounded send signal is always passed through to the backend fetch
    assert.ok(options.signal instanceof AbortSignal);
    return Response.json({ status: 'sent', message: 'emailed' });
  });
  const response = await post(request(), params('staff-1'));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: 'sent', message: 'emailed' });
});

test('the success response is only rendered as sent when the provider accepted it', () => {
  // The gate the form applies: 2xx + explicit status sent. An unexpected
  // 2xx body or a non-sent status must never be rendered as success.
  assert.equal(recovery.adminRecoveryOutcome({ status: 'sent', message: 'emailed' }, true).success, true);
  assert.equal(recovery.adminRecoveryOutcome({ status: 'sent', message: 'emailed' }, false).success, false);
  assert.equal(recovery.adminRecoveryOutcome({ status: 'cooldown', message: 'later' }, true).success, false);
  assert.equal(recovery.adminRecoveryOutcome({ status: 'unavailable', message: 'down' }, true).success, false);
  assert.equal(recovery.adminRecoveryOutcome({}, true).success, false);
  assert.equal(recovery.adminRecoveryOutcome(null, true).success, false);
});

test('cooldown and unavailable statuses are preserved from the backend instead of being masked', async () => {
  const post = route(async () =>
    Response.json({ status: 'cooldown', message: 'recent' }, { status: 429 }));
  const response = await post(request(), params('staff-1'));
  assert.equal(response.status, 429);
  assert.deepEqual(await response.json(), { status: 'cooldown', message: 'recent' });

  const unavailable = route(async () =>
    Response.json({ status: 'unavailable', message: 'down' }, { status: 502 }));
  const degraded = await unavailable(request(), params('staff-1'));
  assert.equal(degraded.status, 502);
  const body = await degraded.json();
  assert.equal(body.status, 'unavailable');
});

test('unauthenticated callers are rejected without a backend call', async () => {
  const unauthenticated = route(async () => null);
  const response = await unauthenticated(request(), params('staff-1'));
  assert.equal(response.status, 401);
  const body = await response.json();
  assert.equal(body.status, 'unauthenticated');
  assert.match(body.message, /Sign in again/);
});

test('a stalled backend returns an honest timeout instead of hanging', async () => {
  const post = route(async () => {
    const error = new Error('aborted');
    error.name = 'TimeoutError';
    throw error;
  });
  const response = await post(request(), params('staff-1'));
  assert.equal(response.status, 504);
  const body = await response.json();
  assert.equal(body.status, 'timeout');
  assert.match(body.message, /too long/);
});

test('a transport failure returns a sanitized 503, never a fake success', async () => {
  const post = route(async () => { throw new Error('socket refused'); });
  const response = await post(request(), params('staff-1'));
  assert.equal(response.status, 503);
  const body = await response.json();
  assert.equal(body.status, 'unavailable');
  assert.match(body.message, /authentication service/);
});

test('the outcome helper only says sent when the message was accepted', () => {
  const ok = recovery.adminRecoveryOutcome({ status: 'sent', message: 'emailed', warning: null }, true);
  assert.equal(ok.success, true);
  assert.equal(ok.status, 'sent');
  assert.equal(ok.message, 'emailed');
  // warning is surfaced for the administrator to reconcile the staff HR record
  const warned = recovery.adminRecoveryOutcome(
    { status: 'sent', message: 'emailed', warning: 'record differs' }, true);
  assert.equal(warned.warning, 'record differs');
  // failure statuses are never labeled success
  const cooldown = recovery.adminRecoveryOutcome({ status: 'cooldown', message: 'later' }, true);
  assert.equal(cooldown.success, false);
  assert.equal(cooldown.status, 'cooldown');
  assert.equal(cooldown.message, 'later');
});
