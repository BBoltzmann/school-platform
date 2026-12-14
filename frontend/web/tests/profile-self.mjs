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

function getHandler(fetchImpl) {
  return load('src/app/api/profile/self/route.ts', {
    'next/server': { NextResponse },
    '@/lib/api/authenticated-backend': { authenticatedBackendFetch: fetchImpl },
  }).GET;
}

function patchHandler(fetchImpl) {
  return load('src/app/api/profile/self/route.ts', {
    'next/server': { NextResponse },
    '@/lib/api/authenticated-backend': { authenticatedBackendFetch: fetchImpl },
  }).PATCH;
}

function request(body) {
  return new Request('https://frontend.example/api/profile/self', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined || body === null ? undefined : JSON.stringify(body),
  });
}

test('GET forwards the authenticated profile to the browser with the backend status', async () => {
  const get = getHandler(async (path) => {
    assert.equal(path, '/api/profile/self');
    return Response.json({ userId: '1', email: 'a@school.example', firstName: 'Ana', lastName: 'Silva', roles: ['Teacher'] });
  });
  const response = await get();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { userId: '1', email: 'a@school.example', firstName: 'Ana', lastName: 'Silva', roles: ['Teacher'] });
});

test('GET reports an unauthenticated caller honestly', async () => {
  const get = getHandler(async () => null);
  const response = await get();
  assert.equal(response.status, 401);
  assert.equal((await response.json()).status, 'unauthenticated');
});

test('GET maps an empty-bodied 404 to not_found', async () => {
  const get = getHandler(async () => new Response('', { status: 404 }));
  const response = await get();
  assert.equal(response.status, 404);
  assert.equal((await response.json()).status, 'not_found');
});

test('GET sanitizes network failures to 503 unavailable', async () => {
  const get = getHandler(async () => { throw new Error('private transport failure'); });
  const response = await get();
  assert.equal(response.status, 503);
  const payload = await response.json();
  assert.equal(payload.status, 'unavailable');
  assert.ok(!JSON.stringify(payload).includes('private transport failure'));
});

test('PATCH forwards the JSON body and the backend status', async () => {
  const patch = patchHandler(async (path, options) => {
    assert.equal(path, '/api/profile/self');
    assert.equal(options.method, 'PATCH');
    assert.deepEqual(JSON.parse(options.body), { firstName: 'Ana', lastName: 'Silva' });
    return Response.json({ status: 'updated', message: 'Your profile has been updated.' });
  });
  const response = await patch(request({ firstName: 'Ana', lastName: 'Silva' }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: 'updated', message: 'Your profile has been updated.' });
});

test('PATCH passes validation failures through with a 400 and the honest message', async () => {
  const patch = patchHandler(async () => Response.json({ status: 'invalid', message: 'Enter both a first name and a last name.' }, { status: 400 }));
  const response = await patch(request({ firstName: '', lastName: '' }));
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { status: 'invalid', message: 'Enter both a first name and a last name.' });
});

test('PATCH maps an empty-bodied 404 to not_found', async () => {
  const patch = patchHandler(async () => new Response('', { status: 404 }));
  const response = await patch(request({ firstName: 'Ana', lastName: 'Silva' }));
  assert.equal(response.status, 404);
  assert.equal((await response.json()).status, 'not_found');
});

test('PATCH reports an unauthenticated caller honestly', async () => {
  const patch = patchHandler(async () => null);
  const response = await patch(request({ firstName: 'Ana', lastName: 'Silva' }));
  assert.equal(response.status, 401);
  assert.equal((await response.json()).status, 'unauthenticated');
});

test('PATCH sanitizes network failures to 503 unavailable', async () => {
  const patch = patchHandler(async () => { throw new Error('private transport failure'); });
  const response = await patch(request({ firstName: 'Ana', lastName: 'Silva' }));
  assert.equal(response.status, 503);
  const payload = await response.json();
  assert.equal(payload.status, 'unavailable');
  assert.ok(!JSON.stringify(payload).includes('private transport failure'));
});

test('an empty request body still reaches the backend (honest 400 upstream)', async () => {
  const patch = patchHandler(async () => new Response('', { status: 400 }));
  const response = await patch(request(null));
  assert.equal(response.status, 400);
  assert.equal((await response.json()).status, 'invalid');
});
