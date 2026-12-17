import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { PDFDocument, PageSizes } from 'pdf-lib';
import { renderReportCards } from '../src/lib/reports/report-card.ts';
import { toReportCard } from '../src/lib/reports/report-card-data.ts';

const record = { studentName:'Synthetic Alexandra Chidinma Oluwaseun Ijeoma Adeyemi-Okonkwo', admissionNumber:'SYN-001',
  className:'SS1', sessionName:'2026/2027', academicTermName:'Second Term', studentId:'one', academicTermId:'two',
  previousTermId:'one', historyUnconfirmed:false };
const subject = (subjectId,subjectName) => ({subjectId,subjectName,assessments:[
  {type:'Test',rawScore:17,maximumScore:20,weightPercentage:40},
  {type:'Exam',rawScore:45,maximumScore:60,weightPercentage:60},
]});
const regular = {...record, subjects:[subject('a','Mathematics'),subject('b','English Language')]};

test('report marks are independently weighted, missing marks remain blank, and prior marks cannot cross students',()=>{
  const first = {...regular,academicTermId:'one'};
  assert.deepEqual(toReportCard(regular,first).subjects[0],{subjectName:'Mathematics',ca:34,exam:45,total:79,maximum:100,previous:79});
  assert.equal(toReportCard(regular,{...first,studentId:'other'}).subjects[0].previous,undefined);
  const missing = { ...regular, subjects: [subject('a','Mathematics')] };
  missing.subjects[0].assessments[1].rawScore = null;
  assert.equal(toReportCard(missing).subjects[0].total,null);
  assert.equal(toReportCard(missing).subjects[0].ca,34);
  assert.deepEqual(toReportCard({...regular,historyUnconfirmed:true}).subjects,[]);
});

const testBands = [{minimum:80,grade:'A',description:'Excellent'},{minimum:70,grade:'B',description:'Very good'},{minimum:0,grade:'C',description:'Developing'}];
test('configured lower boundaries are inclusive and never overlap',()=>{
  for(const [score,grade] of [[100,'A'],[80,'A'],[79.99,'B'],[70,'B'],[69.99,'C'],[0,'C']]) {
    const report = {...record,gradeBands:testBands,subjects:[{subjectId:'a',subjectName:'Mathematics',
      assessments:[{type:'Exam',rawScore:score,maximumScore:100,weightPercentage:100}]}]};
    assert.equal(toReportCard(report).subjects[0].grade,grade);
    assert.equal(toReportCard(report).gradeScale[1].range,'70–<80');
  }
});

test('individual and 40-student bulk PDFs use exactly one portrait A4 page per record',async()=>{
  const few = toReportCard(regular);
  const many = {...toReportCard({...record,gradeBands:testBands,subjects:[...regular.subjects,...Array.from({length:18},(_,i)=>subject(`s${i}`,['Agricultural Science','Literature in English','Digital Technology','Government','Economics','Civic Education'][i%6]+(i>=6?` ${i+1}`:'')))]}),
    schoolOpened:103,present:99,absent:4,teacherComment:('Synthetic example: Shows good progress in written work and participates thoughtfully in class. Keep practising independent problem solving and revise all corrections. ').repeat(7).trim(),
    ratings:{Neatness:3,Politeness:2,Games:1,Sports:3}};
  const override = toReportCard({...regular,studentName:'Synthetic Morgan Okafor',admissionNumber:'SYN-002',subjects:[subject('c','Individual elective')]});
  const unavailable = toReportCard({...regular, studentName:'Synthetic Robin Adewale', admissionNumber:'SYN-003',historyUnconfirmed:true});
  const examples = {few,many,override,unavailable};
  const bulk = Array.from({length:40},(_,i)=>({...Object.values(examples)[i%4],studentName:`Synthetic student ${i+1}`,admissionNumber:`SYN-${i+1}`,classCount:40}));
  const out = process.env.REPORT_SAMPLE_DIR;
  if(out) await mkdir(out,{recursive:true});
  for(const [name,cards] of [...Object.entries(examples).map(([name,card])=>[name,[card]]),['bulk',bulk]]) {
    const bytes = await renderReportCards(cards);
    const pdf = await PDFDocument.load(bytes);
    assert.equal(pdf.getPageCount(),cards.length,name);
    for(const p of pdf.getPages()) assert.deepEqual([p.getWidth(),p.getHeight()],PageSizes.A4);
    if(out) await writeFile(`${out}/${name}.pdf`,bytes);
  }
});

test('a 100% CA-only configuration cannot masquerade as a final result',()=>{
  const report = {...record, gradeBands:[{minimum:70,grade:'A1',description:'Excellent'},{minimum:0,grade:'F9',description:'Example only'}],
    subjects:[{subjectId:'digital',subjectName:'Digital Technology',assessments:[
      {type:'Other',rawScore:54,maximumScore:100,weightPercentage:100}]}]};
  const result = toReportCard(report).subjects[0];
  assert.equal(result.ca,54);
  assert.equal(result.exam,null);
  assert.equal(result.total,null);
  assert.equal(result.grade,undefined);
});

test('saved zero, missing exam and displayed fractional boundary remain distinct',()=>{
  const report = {...record,gradeBands:[{minimum:70,grade:'A1',description:'Excellent'},{minimum:0,grade:'F9',description:'Example only'}],
    subjects:[{subjectId:'digital',subjectName:'Digital Technology',assessments:[
      {type:'Test',rawScore:35,maximumScore:40,weightPercentage:40},
      {type:'Exam',rawScore:0,maximumScore:60,weightPercentage:60}]}]};
  assert.equal(toReportCard(report).subjects[0].exam,0);
  assert.equal(toReportCard(report).subjects[0].total,35);
  report.subjects[0].assessments[1].rawScore = null;
  assert.equal(toReportCard(report).subjects[0].total,null);
  report.subjects[0].assessments[1].rawScore = 34.999;
  const rounded = toReportCard(report).subjects[0];
  assert.equal(rounded.total,70);
  assert.equal(rounded.grade,'A1');
});

test('PDF contains independent teacher and principal comments in that order', async () => {
  const { inflateSync } = await import('node:zlib');
  const bytes = await renderReportCards([{...toReportCard(regular), teacherComment:'Teacher observation alpha', principalComment:'Principal observation beta'}]);
  const raw = Buffer.from(bytes).toString('latin1');
  const streams = [...raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)].flatMap(m=>{
    try { return [inflateSync(Buffer.from(m[1],'latin1')).toString('latin1')]; } catch { return []; }
  }).join('\n');
  const text = [...streams.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)].map(m=>Buffer.from(m[1],'hex').toString('latin1')).join('\n');
  assert.ok(text.includes('Teacher observation alpha'));
  assert.ok(text.includes('Principal observation beta'));
  assert.ok(text.indexOf('Teacher observation alpha') < text.indexOf('Principal observation beta'));
});

test('overall grade follows the configured scale only for complete, confirmed results',()=>{
  const gradeBands = [{minimum:70,grade:'A1',description:'Excellent'},{minimum:0,grade:'F9',description:'Example only'}];
  const report = {...record, gradeBands, subjects:[subject('a','Mathematics')]};
  assert.equal(toReportCard(report).overallGrade, 'A1');
  assert.equal(toReportCard({...report,hasUnresolvedElectives:true}).overallGrade, null);
  assert.equal(toReportCard({...report,unmatchedRecordedSubjects:[{}]}).overallGrade, null);
  report.subjects[0].assessments[1].rawScore = null;
  assert.equal(toReportCard(report).overallGrade, null);
});

test('PDF uses supplied school contacts and places position below class count', async () => {
  const { inflateSync } = await import('node:zlib');
  const bytes = await renderReportCards([{...toReportCard(regular), classCount:6, positionInClass:3, termEnds:'2026-12-18'}],
    {schoolName:'Fictional School',address:'1 Fictional Road',phone:'000-000',email:'office@example.test'});
  const raw = Buffer.from(bytes).toString('latin1');
  const streams = [...raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)].flatMap(m=>{
    try { return [inflateSync(Buffer.from(m[1],'latin1')).toString('latin1')]; } catch { return []; }
  }).join('\n');
  const text = [...streams.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)].map(m=>Buffer.from(m[1],'hex').toString('latin1')).join('\n');
  for (const value of ['Fictional School', '1 Fictional Road', '000-000', 'office@example.test', '2026-12-18', '3 out of 6'])
    assert.ok(text.includes(value), value);
  assert.ok(text.indexOf('No. in class') < text.indexOf('Position in class'));
  assert.ok(text.indexOf('Position in class') < text.indexOf('Subjects offered'));
});

test('individual and bulk report pages do not contain the removed policy heading', async () => {
  const { inflateSync } = await import('node:zlib');
  const card = toReportCard(regular);
  for (const cards of [[card], [card, {...card, studentName:'Synthetic Second Student'}]]) {
    const bytes = await renderReportCards(cards);
    const raw = Buffer.from(bytes).toString('latin1');
    const streams = [...raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)].flatMap(m => {
      try { return [inflateSync(Buffer.from(m[1], 'latin1')).toString('latin1')]; } catch { return []; }
    }).join('\n');
    const text = [...streams.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)].map(m => Buffer.from(m[1], 'hex').toString('latin1')).join('\n');
    assert.doesNotMatch(text, /NATIONAL POLICY ON EDUCATION CONTINUOUS ASSESSMENT/i);
    assert.match(text, /SUBJECTS/);
  }
});
