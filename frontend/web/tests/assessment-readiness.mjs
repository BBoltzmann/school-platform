import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import ts from 'typescript';
import React, { act } from 'react';
const require = createRequire(import.meta.url);
function component(file, exportName) {
  const js = ts.transpileModule(readFileSync(new URL(`../src/components/assessments/${file}`, import.meta.url), 'utf8'), { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const compiled = { exports: {} };
  new Function('require', 'module', 'exports', js)(name => {
    if (name === 'next/link') return { default: ({ children, ...props }) => React.createElement('a', props, children), __esModule: true };
    if (name === 'lucide-react') return new Proxy({}, { get: () => () => null });
    if (name === '@/components/ui/button') return { Button: ({ children, ...props }) => React.createElement('button', props, children) };
    if (name === '@/components/academics/term-schedule-notice') return { TermScheduleNotice: () => null };
    return require(name);
  }, compiled, compiled.exports);
  return compiled.exports[exportName];
}
async function mount(element, fetcher, fn) {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost' });
  const old = { window: globalThis.window, document: globalThis.document, fetch: globalThis.fetch, navigator: globalThis.navigator };
  globalThis.window = dom.window; globalThis.document = dom.window.document; globalThis.fetch = fetcher;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.window.navigator }); globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const { createRoot } = require('react-dom/client'); const root = createRoot(document.getElementById('root'));
  try { await act(async () => root.render(element)); await fn(dom); }
  finally { await act(async () => root.unmount()); dom.window.close(); Object.assign(globalThis, { window: old.window, document: old.document, fetch: old.fetch }); Object.defineProperty(globalThis, 'navigator', { configurable: true, value: old.navigator }); delete globalThis.IS_REACT_ACT_ENVIRONMENT; }
}
const setup = { terms: [{ id: 't', name: 'First Term' }], classes: [{ id: 'c', name: 'SS2', academicLevelName: 'Senior' }], subjects: [{ id: 'a', name: 'Physics' }] };
const response = data => ({ ok: true, status: 200, json: async () => data });
const definition = { id: 'assessment', title: 'Test', maximumScore: 20, weightPercentage: 100 };

test('teacher empty states distinguish unresolved choices, no enrolments and missing components', async () => {
  const Workspace = component('assessment-workspace.tsx', 'AssessmentWorkspace');
  for (const reason of ['missing_parallel_choices', 'no_active_students', 'missing_components']) {
    const readiness = { reasons: [reason], activeStudents: reason === 'no_active_students' ? 0 : 4, unresolvedStudents: 4, eligibleStudents: 0 };
    await mount(React.createElement(Workspace, { setup }), async address => {
      const path = new URL(address, 'http://localhost').pathname;
      if (path === '/api/assessments') return response(reason === 'missing_components' ? [] : [definition]);
      if (path.includes('/readiness')) return response(readiness);
      if (path.endsWith('/scores')) return response({ assessment: definition, configuredWeightTotal: 100, students: [], readiness });
      return response({ assessments: [{ ...definition, assessmentId: definition.id }], students: [], configuredWeightTotal: 100, classGroupName: 'SS2', subjectName: 'Physics' });
    }, async dom => {
      if (reason !== 'missing_components') {
        const button = [...document.querySelectorAll('button')].find(b => b.textContent === 'Enter Scores');
        assert.ok(button); await act(async () => button.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })));
      }
      assert.match(document.body.textContent, reason === 'missing_components' ? /No assessment components have been configured/ : reason === 'no_active_students' ? /no active enrolled students/i : /administrator must complete the class’s parallel-subject choices/);
      assert.equal(document.querySelectorAll('input[id^="mobile-score"]').length, 0);
    });
  }
});

test('suggestions are preselected but never submitted without administrator confirmation', async () => {
  const Workspace = component('assessment-readiness-workspace.tsx', 'AssessmentReadinessWorkspace');
  const group = { groupId: 'g', classGroupId: 'c', className: 'SS2', name: 'Options', academicSessionId: 's', sessionName: 'Session', academicTermId: 't', termName: 'First Term', assignedStudents: 0, unresolvedStudents: 1, isDraft: false, alternatives: [{ subjectId: 'a', subjectName: 'Physics' }], students: [{ studentId: 'p', studentName: 'Pupil One', currentSubjectId: null, suggestedSubjectId: 'a', state: 'suggested', evidence: [{ subjectId: 'a', subjectName: 'Physics', scoreCount: 2 }] }] };
  const calls = [];
  await mount(React.createElement(Workspace, { setup, tenantSlug: 'school' }), async (url, opts) => { calls.push({ url, opts }); return response({ groups: [group], assignments: [], academicTermId: 't', academicSessionId: 's', termName: 'First Term', sessionName: 'Session' }); }, async dom => {
    assert.match(document.body.textContent, /Suggested from existing scores/);
    assert.equal(document.querySelector('select[aria-label="Pupil One subject alternative"]').value, 'a');
    const save = [...document.querySelectorAll('button')].find(b => b.textContent === 'Save confirmed choices');
    await act(async () => save.click()); assert.equal(calls.filter(c => c.opts.method === 'PUT').length, 0);
    await act(async () => document.querySelector('input[type="checkbox"]').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })));
    await act(async () => save.click());
    const sent = calls.find(c => c.opts.method === 'PUT'); assert.ok(sent);
    assert.equal(JSON.parse(sent.opts.body).groups[0].choices[0].confirmed, true);
  });
});

test('readiness identifies a missing exam component for each affected subject', async () => {
  const Workspace = component('assessment-readiness-workspace.tsx', 'AssessmentReadinessWorkspace');
  const rows = ['Digital Technology', 'Fictional Science'].map((subjectName, index) => ({
    classGroupId: 'c', className: 'SS2', subjectId: `subject-${index}`, subjectName,
    readiness: { reasons: ['missing_exam_component'], activeStudents: 3, eligibleStudents: 3, componentCount: 1, configuredWeightTotal: 100 },
  }));
  await mount(React.createElement(Workspace, { setup, tenantSlug: 'school' }), async () => response({
    groups: [], assignments: rows, academicTermId: 't', academicSessionId: 's', termName: 'First Term', sessionName: 'Session',
  }), async () => {
    assert.match(document.body.textContent, /Digital Technology/);
    assert.match(document.body.textContent, /Fictional Science/);
    assert.equal(document.body.textContent.match(/No active Exam component/g)?.length, 2);
    assert.equal([...document.querySelectorAll('a')].filter(a => a.textContent === 'Configure assessment components').length, 2);
  });
});
