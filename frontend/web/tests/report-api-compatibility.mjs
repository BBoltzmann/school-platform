import test from 'node:test';
import assert from 'node:assert/strict';
import { isCompatibleReportPreview } from '../src/lib/reports/report-api-compatibility.ts';

const compatible = { teacherRevision:null, detailsRevision:null, principalRevision:null,
  gradeRevision:null, closingDateRevision:null, academicTermSortOrder:1, historyUnconfirmed:false, subjects:[] };
test('old report API is rejected instead of producing misleading PDFs or unsafe forms', () => {
  assert.equal(isCompatibleReportPreview({ subjects:[], ratings:{}, historyUnconfirmed:false }),false);
  assert.equal(isCompatibleReportPreview(null),false);
  assert.equal(isCompatibleReportPreview(compatible),true);
  for (const key of Object.keys(compatible)) {
    const copy = {...compatible}; delete copy[key];
    assert.equal(isCompatibleReportPreview(copy),false,`missing ${key}`);
  }
  assert.equal(isCompatibleReportPreview({...compatible,teacherRevision:'valid-revision'}),true);
  assert.equal(isCompatibleReportPreview({...compatible,detailsRevision:0}),false);
});

test('both the preview proxy and the PDF exporter enforce the compatibility guard', async () => {
  const { readFile } = await import('node:fs/promises');
  const preview = await readFile(new URL('../src/app/api/students/[studentId]/report-preview/route.ts', import.meta.url),'utf8');
  const pdf = await readFile(new URL('../src/app/api/reports/report-card/route.ts', import.meta.url),'utf8');
  assert.match(preview, /response\.ok && !isCompatibleReportPreview\(body\)/);
  assert.match(preview, /!isCompatibleReportPreview\(await preflight\.json/);
  assert.match(pdf, /!isCompatibleReportPreview\(report\)/);
  assert.match(pdf, /!isCompatibleReportPreview\(peer\)/);
});
