#!/usr/bin/env node
// Uses the same tenant-authorized transactional service as the administrator page.
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export function summarize(report) {
  const rows = report.assignments.map(row => {
    const missingChoices = row.readiness.reasons.includes('missing_parallel_choices');
    const missingComponents = row.readiness.reasons.includes('missing_components');
    return { ...row, problem: missingChoices && missingComponents ? 'both' : missingChoices ? 'missing_choices' : missingComponents ? 'missing_components' : 'other' };
  }).filter(row => row.readiness.reasons.length);
  return { dryRun: true, academicTermId: report.academicTermId, academicSessionId: report.academicSessionId,
    sessionName: report.sessionName, termName: report.termName, assignments: rows, groups: report.groups,
    summary: { affected: rows.length, missingChoices: rows.filter(r => ['missing_choices', 'both'].includes(r.problem)).length,
      missingComponents: rows.filter(r => ['missing_components', 'both'].includes(r.problem)).length,
      both: rows.filter(r => r.problem === 'both').length } };
}

export async function run({ baseUrl, token, termId, reviewed, apply = false }, fetcher = fetch) {
  if (!baseUrl || !token || !termId) throw new Error('Provide --base-url, --term and ASSESSMENT_ADMIN_TOKEN. Never pass tokens on the command line.');
  const base = new URL(baseUrl);
  if (base.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)) throw new Error('Use HTTPS outside localhost.');
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const request = async (path, options = {}) => {
    const response = await fetcher(new URL(path, base), { ...options, headers, redirect: 'error' });
    if (!response.ok) throw new Error(`Assessment service returned HTTP ${response.status}; no automatic retry or choice inference was performed.`);
    return response.json();
  };
  const report = await request(`/api/assessments/readiness/report?academicTermId=${encodeURIComponent(termId)}`);
  const preview = summarize(report);
  if (!apply) return preview; // Even supplying a reviewed file never enables writes by itself.
  if (!reviewed?.groups?.length) throw new Error('--apply requires an explicitly reviewed choices file.');
  for (const group of reviewed.groups) {
    if (group.academicTermId !== termId || !report.groups.some(g => g.groupId === group.groupId && g.classGroupId === group.classGroupId && g.academicSessionId === group.academicSessionId)) throw new Error('Reviewed group does not match this report.');
    if (!Array.isArray(group.choices) || group.choices.some(c => c.confirmed !== true)) throw new Error('Every supplied choice requires explicit confirmation.');
  }
  await request('/api/assessments/readiness/choices', { method: 'PUT', body: JSON.stringify(reviewed) });
  return { ...summarize(await request(`/api/assessments/readiness/report?academicTermId=${encodeURIComponent(termId)}`)), dryRun: false };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = process.argv.slice(2);
    const value = name => args.includes(name) ? args[args.indexOf(name) + 1] : undefined;
    const reviewed = value('--reviewed') ? JSON.parse(await readFile(value('--reviewed'), 'utf8')) : undefined;
    console.log(JSON.stringify(await run({ baseUrl: value('--base-url'), termId: value('--term'),
      token: process.env.ASSESSMENT_ADMIN_TOKEN, reviewed, apply: args.includes('--apply') }), null, 2));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
