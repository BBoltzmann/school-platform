import test from 'node:test';
import assert from 'node:assert/strict';
import { run } from './assessment-choice-repair.mjs';
const group = { groupId: 'g', classGroupId: 'c', academicSessionId: 's', academicTermId: 't', choices: [{ studentId: 'p', subjectId: 'a', confirmed: true }] };
const report = { academicTermId: 't', academicSessionId: 's', groups: [group], assignments: [{ readiness: { reasons: ['missing_parallel_choices', 'missing_components'] } }] };
const options = { baseUrl: 'http://localhost', token: 'test-only', termId: 't', reviewed: { groups: [group] } };
test('default and repeated runs only read, even with a reviewed file', async () => {
  const methods = []; const fetcher = async (_url, opts) => { methods.push(opts.method ?? 'GET'); return { ok: true, json: async () => report }; };
  const first = await run(options, fetcher); const again = await run(options, fetcher);
  assert.deepEqual(first, again); assert.equal(first.summary.both, 1); assert.deepEqual(methods, ['GET', 'GET']);
});
test('apply sends only explicitly reviewed choices in one request', async () => {
  const calls = []; const fetcher = async (url, opts) => { calls.push([url.pathname, opts.method ?? 'GET', opts.body]); return { ok: true, json: async () => report }; };
  await run({ ...options, apply: true }, fetcher);
  assert.equal(calls.filter(c => c[1] === 'PUT').length, 1); assert.deepEqual(JSON.parse(calls[1][2]), options.reviewed);
});
test('unconfirmed and mismatched choices cannot be applied', async () => {
  const fetcher = async (_url, opts) => { assert.notEqual(opts.method, 'PUT'); return { ok: true, json: async () => report }; };
  await assert.rejects(run({ ...options, apply: true, reviewed: { groups: [{ ...group, choices: [{ confirmed: false }] }] } }, fetcher), /confirmation/);
  await assert.rejects(run({ ...options, apply: true, reviewed: { groups: [{ ...group, academicTermId: 'other' }] } }, fetcher), /does not match/);
});
