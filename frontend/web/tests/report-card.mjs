import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { PDFDocument, PageSizes } from 'pdf-lib';
import { renderReportCards, reportIdentity, reportCalculationNote } from '../src/lib/reports/report-card.ts';
import { toReportCard } from '../src/lib/reports/report-card-data.ts';

const record = { studentName:'Synthetic Alexandra Chidinma Oluwaseun Ijeoma Adeyemi-Okonkwo', admissionNumber:'SYN-001',
  className:'SS1', sessionName:'2026/2027', academicTermName:'Second Term', studentId:'one', academicTermId:'two',
  previousTermId:'one', academicTermSortOrder:2, historyUnconfirmed:false };
const subject = (subjectId,subjectName) => ({subjectId,subjectName,assessments:[
  {type:'Test',rawScore:17,maximumScore:20,weightPercentage:40},
  {type:'Exam',rawScore:45,maximumScore:60,weightPercentage:60},
]});
const regular = {...record, subjects:[subject('a','Mathematics'),subject('b','English Language')]};

test('report marks are independently weighted, missing marks remain blank, and prior marks cannot cross students',()=>{
  const first = {...regular,academicTermId:'one'};
  assert.deepEqual(toReportCard(regular,first).subjects[0],{subjectName:'Mathematics',ca:34,exam:45,total:79,maximum:100,previous:79,partial:false,invalid:false,percent:79});
  assert.equal(toReportCard(regular,{...first,studentId:'other'}).subjects[0].previous,undefined);
  const missing = { ...regular, subjects: [subject('a','Mathematics')] };
  missing.subjects[0].assessments[1].rawScore = null;
  assert.equal(toReportCard(missing).subjects[0].total,34);
  assert.equal(toReportCard(missing).subjects[0].maximum,100);
  assert.equal(toReportCard(missing).subjects[0].partial,true);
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
  assert.equal(result.total,54);
  assert.equal(result.partial,true);
});

test('saved zero, missing exam and displayed fractional boundary remain distinct',()=>{
  const report = {...record,gradeBands:[{minimum:70,grade:'A1',description:'Excellent'},{minimum:0,grade:'F9',description:'Example only'}],
    subjects:[{subjectId:'digital',subjectName:'Digital Technology',assessments:[
      {type:'Test',rawScore:35,maximumScore:40,weightPercentage:40},
      {type:'Exam',rawScore:0,maximumScore:60,weightPercentage:60}]}]};
  assert.equal(toReportCard(report).subjects[0].exam,0);
  assert.equal(toReportCard(report).subjects[0].total,35);
  report.subjects[0].assessments[1].rawScore = null;
  assert.equal(toReportCard(report).subjects[0].total,35);
  assert.equal(toReportCard(report).subjects[0].partial,true);
  report.subjects[0].assessments[1].rawScore = 34.999;
  const rounded = toReportCard(report).subjects[0];
  assert.ok(Math.abs(rounded.total-69.999) < 1e-8);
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

test('overall grade follows the displayed percentage, with review flags marked provisional',()=>{
  const gradeBands = [{minimum:70,grade:'A1',description:'Excellent'},{minimum:0,grade:'F9',description:'Example only'}];
  const report = {...record, gradeBands, subjects:[subject('a','Mathematics')]};
  assert.equal(toReportCard(report).overallGrade, 'A1');
  for (const flags of [{hasUnresolvedElectives:true}, {unmatchedRecordedSubjects:[{}]}]) {
    const card = toReportCard({...report,...flags});
    assert.equal(card.overallGrade, 'A1');
    assert.equal(card.obtained, 79);
    assert.equal(card.obtainable, 100);
    assert.equal(card.percentage, 79);
    assert.equal(card.resultsIncomplete, true);
    assert.equal(card.partial, true);
  }
  report.subjects[0].assessments[1].rawScore = null;
  assert.equal(toReportCard(report).overallGrade, 'F9');
  assert.equal(toReportCard(report).partial, true);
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

test('PDF class count and position describe the Active plus Suspended population', async () => {
  const { inflateSync } = await import('node:zlib');
  const bytes = await renderReportCards([{...toReportCard(regular), classCount:3, rankingCount:3, positionInClass:3, positionProvisional:true}]);
  const raw = Buffer.from(bytes).toString('latin1');
  const streams = [...raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)].flatMap(m=>{
    try { return [inflateSync(Buffer.from(m[1],'latin1')).toString('latin1')]; } catch { return []; }
  }).join('\n');
  const text = [...streams.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)].map(m=>Buffer.from(m[1],'hex').toString('latin1')).join('\n');
  assert.ok(text.includes('3 out of 3*'));
  assert.ok(text.includes('Class count and position include Active and Suspended students only.'));
  assert.ok(!text.includes('class count is Active only'));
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

test('previous-term column appears only after first term', async () => {
  const { inflateSync } = await import('node:zlib');
  for (const [sortOrder, visible] of [[1,false],[2,true],[3,true],[4,false]]) {
    const card = toReportCard({...regular,academicTermSortOrder:sortOrder});
    assert.equal(card.showPreviousTerm,visible);
    const raw = Buffer.from(await renderReportCards([card])).toString('latin1');
    const streams = [...raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)].flatMap(m=>{
      try { return [inflateSync(Buffer.from(m[1],'latin1')).toString('latin1')]; } catch { return []; }
    }).join('\n');
    const text = [...streams.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)].map(m=>Buffer.from(m[1],'hex').toString('latin1')).join('\n');
    assert.equal(text.includes('Previous'),visible);
  }
});

test('Antioch contact fallbacks never override tenant profile or leak to other schools', () => {
  const fallback = reportIdentity({schoolName:'Antioch Royal College'});
  assert.equal(fallback.address,'10,Gboye Ventures Off-Ikotun High School Street, College Bus Stop, Ikotun, Lagos.');
  assert.equal(fallback.phone,'08033422899');
  assert.equal(fallback.email,'antiochscools210@gmail.com');
  assert.equal(reportIdentity({schoolName:'Antioch Royal College',email:'saved@example.test'}).email,'saved@example.test');
  assert.equal(reportIdentity({schoolName:'Another school'}).email,undefined);
});

test('recorded marks use decimal precision; zero and missing are distinct', () => {
  const report = {...record, subjects:[
    {subjectId:'a',subjectName:'A',assessments:[{type:'Test',rawScore:12.5,maximumScore:20,weightPercentage:40},{type:'Exam',rawScore:null,maximumScore:60,weightPercentage:60}]},
    {subjectId:'b',subjectName:'B',assessments:[{type:'Exam',rawScore:0,maximumScore:100,weightPercentage:100}]},
  ]};
  const card = toReportCard(report);
  assert.equal(card.obtained,25);
  assert.equal(card.obtainable,200);
  assert.equal(card.percentage,12.5);
  assert.equal(card.partial,true);
  const blank = toReportCard({...report,subjects:[{...report.subjects[0],assessments:[{...report.subjects[0].assessments[0],rawScore:null}]}]});
  assert.equal(blank.percentage,null);
  assert.equal(blank.obtained,null);
});

test('class positions use competition ranking and skip pupils without recorded marks', async () => {
  const { reportPositions } = await import('../src/lib/reports/report-ranking.ts');
  const positions = reportPositions([{studentId:'a',percentage:85.2},{studentId:'b',percentage:85.2},
    {studentId:'c',percentage:75.01},{studentId:'d',percentage:null}]);
  assert.deepEqual([...positions.values()],[1,1,3,null]);
});

test('school-approved key uses D7 at 45 and supports decimal boundaries', () => {
  const gradeBands = [
    {minimum:75,grade:'A1',description:'Excellent'}, {minimum:70,grade:'B2',description:'Very good'},
    {minimum:65,grade:'B3',description:'Good'}, {minimum:60,grade:'C4',description:'Credit'},
    {minimum:55,grade:'C5',description:'Credit'}, {minimum:50,grade:'C6',description:'Credit'},
    {minimum:45,grade:'D7',description:'Pass'}, {minimum:40,grade:'E8',description:'Fail'},
    {minimum:0,grade:'F9',description:'Fail'}];
  for (const [score, expected] of [[74.99,'B2'],[75,'A1'],[45,'D7'],[44.99,'E8'],[39.99,'F9']]) {
    const card = toReportCard({...record,gradeBands,subjects:[{subjectId:'a',subjectName:'A',
      assessments:[{type:'Exam',rawScore:score,maximumScore:100,weightPercentage:100}]}]});
    assert.equal(card.overallGrade,expected);
    assert.equal(card.subjects[0].grade,expected);
  }
});

test('total column labels the maximum in the header and prints only the score', async () => {
  const { inflateSync } = await import('node:zlib');
  for (const academicTermSortOrder of [1, 2]) {
    const report = {...regular, academicTermSortOrder, subjects:[{subjectId:'a',subjectName:'Mathematics',
      assessments:[{type:'Exam',rawScore:58,maximumScore:100,weightPercentage:100}]}]};
    const raw = Buffer.from(await renderReportCards([toReportCard(report)])).toString('latin1');
    const streams = [...raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)].flatMap(m=>{
      try { return [inflateSync(Buffer.from(m[1],'latin1')).toString('latin1')]; } catch { return []; }
    }).join('\n');
    const values = [...streams.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)].map(m=>Buffer.from(m[1],'hex').toString('latin1'));
    assert.ok(values.includes('(100)'));
    assert.ok(values.includes('58'));
    assert.equal(values.some(v=>/58\s*\/\s*100/.test(v)),false);
  }
});


test('decimal half-up boundaries are shared by subject grade, overall grade and displayed percentage', async () => {
  const gradeBands = [{minimum:75,grade:'A1',description:'Excellent'},{minimum:0,grade:'B2',description:'Example'}];
  const make = (score) => toReportCard({...record,gradeBands,subjects:[{subjectId:'a',subjectName:'Subject',
    assessments:[{type:'Exam',rawScore:score,maximumScore:100,weightPercentage:100}]}]});
  assert.equal(make(74.995).percentage,75);
  assert.equal(make(74.995).subjects[0].grade,'A1');
  assert.equal(make(74.995).overallGrade,'A1');
  assert.equal(make(1.005).percentage,1.01);
  assert.equal(make(74.994).percentage,74.99);
});

test('invalid recorded marks and configurations are not silently treated as missing', () => {
  const assessment = {type:'Exam',rawScore:101,maximumScore:100,weightPercentage:100};
  for (const invalid of [assessment,{...assessment,rawScore:-1},{...assessment,rawScore:30,maximumScore:0},
    {...assessment,rawScore:30,weightPercentage:101},{...assessment,rawScore:30,weightPercentage:NaN}]) {
    const card = toReportCard({...record,gradeBands:testBands,subjects:[{subjectId:'a',subjectName:'Subject',assessments:[invalid]}]});
    assert.equal(card.subjects[0].invalid,true);
    assert.equal(card.resultsIncomplete,true);
    assert.equal(card.obtained,null);
    assert.equal(card.percentage,null);
    assert.equal(card.overallGrade,null);
  }
  const excessive = [{...assessment,rawScore:10,weightPercentage:60},{...assessment,rawScore:null,weightPercentage:50}];
  const card = toReportCard({...record,subjects:[{subjectId:'a',subjectName:'Subject',assessments:excessive}]});
  assert.equal(card.invalidMarks,true);
});

test('all missing marks remain blank, while zero with decimal weights is included', () => {
  const item = (rawScore,weightPercentage) => ({type:'Exam',rawScore,maximumScore:100,weightPercentage});
  const make = (assessments) => toReportCard({...record,subjects:[{subjectId:'a',subjectName:'Subject',assessments}]});
  const empty = make([item(null,33.3),item(null,66.7)]);
  assert.equal(empty.percentage,null);
  assert.equal(empty.obtained,null);
  const zero = make([item(0,33.3),item(null,66.7)]);
  assert.equal(zero.percentage,0);
  assert.equal(zero.obtained,0);
  assert.equal(zero.obtainable,100);
  assert.equal(zero.partial,true);
});

test('PDF summary uses the same rounded percentage as the grade and position', async () => {
  const { inflateSync } = await import('node:zlib');
  const report = {...record,gradeBands:[{minimum:75,grade:'A1',description:'Excellent'},{minimum:0,grade:'B2',description:'Example'}],
    subjects:[{subjectId:'a',subjectName:'Subject',assessments:[{type:'Exam',rawScore:74.995,maximumScore:100,weightPercentage:100}]}]};
  const card=toReportCard(report);
  const raw=Buffer.from(await renderReportCards([card])).toString('latin1');
  const streams=[...raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)].flatMap(m=>{
    try { return [inflateSync(Buffer.from(m[1],'latin1')).toString('latin1')]; } catch { return []; }
  }).join('\n');
  const text=[...streams.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)].map(m=>Buffer.from(m[1],'hex').toString('latin1'));
  assert.equal(card.percentage,75);
  assert.ok(text.includes('75%'));
  assert.ok(text.includes('A1'));
});

test('partial subjects count out of 100, while entirely unmarked subjects are excluded', () => {
  const gradeBands = [{minimum:70,grade:'A1',description:'Excellent'}, {minimum:0,grade:'F9',description:'Example'}];
  const partial = {subjectId:'a',subjectName:'Partial',assessments:[
    {type:'Test',rawScore:30,maximumScore:40,weightPercentage:40},
    {type:'Exam',rawScore:null,maximumScore:60,weightPercentage:60}]};
  const complete = {subjectId:'b',subjectName:'Complete',assessments:[
    {type:'Exam',rawScore:80,maximumScore:100,weightPercentage:100}]};
  const blank = {subjectId:'c',subjectName:'Blank',assessments:[
    {type:'Exam',rawScore:null,maximumScore:100,weightPercentage:100}]};
  const card = toReportCard({...record,gradeBands,subjects:[partial,complete,blank]});
  assert.equal(card.subjects[0].total,30);
  assert.equal(card.subjects[0].maximum,100);
  assert.equal(card.subjects[0].grade,'F9');
  assert.equal(card.subjects[0].partial,true);
  assert.equal(card.subjects[2].total,null);
  assert.equal(card.obtained,110);
  assert.equal(card.obtainable,200);
  assert.equal(card.percentage,55);
  assert.equal(card.overallGrade,'F9');
  assert.equal(partial.assessments[1].rawScore,null);
  const zero = toReportCard({...record,gradeBands,subjects:[partial,{...blank,assessments:[{...blank.assessments[0],rawScore:0}]}]});
  assert.equal(zero.obtainable,200);
  assert.equal(zero.obtained,30);
  assert.equal(zero.percentage,15);
});

test('previous-term partial scores are also shown provisionally without fabricating missing marks', () => {
  const current = {...regular,subjects:[subject('a','Mathematics')]};
  const previous = {...current,academicTermId:'one',subjects:[{subjectId:'a',subjectName:'Mathematics',assessments:[
    {type:'Test',rawScore:15,maximumScore:20,weightPercentage:40},
    {type:'Exam',rawScore:null,maximumScore:60,weightPercentage:60}]}]};
  const previousResult=toReportCard(current,previous).subjects[0];
  assert.equal(previousResult.previous,30);
  assert.equal(previousResult.previousPartial,true);
  assert.equal(previous.subjects[0].assessments[1].rawScore,null);
});


test('cumulative score uses every displayed subject total, excluding missing and prior-term values', async () => {
  const { reportPositions } = await import('../src/lib/reports/report-ranking.ts');
  const makeSubject = (id, score) => ({subjectId:id, subjectName:`Subject ${id}`, assessments:[
    {type:'Exam',rawScore:score,maximumScore:100,weightPercentage:100}]});
  const report = {...record, academicTermSortOrder:2,
    gradeBands:[{minimum:50,grade:'A',description:'Example'},{minimum:0,grade:'F',description:'Example'}],
    subjects:[makeSubject('a',74.995),makeSubject('b',74.995),makeSubject('c',0),makeSubject('d',null)]};
  const previous = {...report, academicTermId:'one', subjects:[makeSubject('a',100),makeSubject('b',100)]};
  const card = toReportCard(report, previous);
  assert.deepEqual(card.subjects.map(s=>s.percent),[75,75,0,null]);
  assert.equal(card.obtained,150);
  assert.equal(card.obtainable,300);
  assert.equal(card.percentage,50);
  assert.equal(card.overallGrade,'A');
  assert.equal(card.subjects[0].previous,100);
  assert.equal(reportPositions([{studentId:'a',percentage:card.percentage},{studentId:'b',percentage:49.99}]).get('a'),1);
  const first = toReportCard({...report,academicTermSortOrder:1},previous);
  assert.equal(first.showPreviousTerm,false);
  assert.equal(first.subjects[0].previous,undefined);
  assert.equal(first.obtained,150);
  const third = toReportCard({...report,academicTermSortOrder:3},previous);
  assert.equal(third.showPreviousTerm,true);
  assert.equal(third.obtained,150);
});

test('reported eleven-subject totals produce a provisional summary despite selection warnings', async () => {
  const { inflateSync } = await import('node:zlib');
  const totals = [68,78,49,54,78,72,50.5,48,72,65,60];
  const report = {...record, academicTermSortOrder:1, hasUnresolvedElectives:true,
    unmatchedRecordedSubjects:[{subjectName:'Needs review'}],
    gradeBands:[{minimum:65,grade:'B3',description:'Good'},{minimum:60,grade:'C4',description:'Credit'},{minimum:0,grade:'F9',description:'Fail'}],
    subjects:totals.map((rawScore,i)=>({subjectId:String(i),subjectName:`Subject ${i+1}`,
      assessments:[{type:'Exam',rawScore,maximumScore:100,weightPercentage:100}]}))};
  const card = toReportCard(report, {...report,academicTermId:report.previousTermId});
  assert.equal(card.obtained,694.5);
  assert.equal(card.obtainable,1100);
  assert.equal(card.percentage,63.14);
  assert.equal(card.overallGrade,'C4');
  assert.equal(card.partial,true);
  assert.equal(card.showPreviousTerm,false);
  assert.ok(card.subjects.every(s=>s.previous === undefined));
  const raw = Buffer.from(await renderReportCards([card])).toString('latin1');
  const streams = [...raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)].flatMap(m=>{
    try { return [inflateSync(Buffer.from(m[1],'latin1')).toString('latin1')]; } catch { return []; }
  }).join('\n');
  const text = [...streams.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)].map(m=>Buffer.from(m[1],'hex').toString('latin1'));
  assert.equal(text.filter(t=>t==='694.5').length,2);
  for (const value of ['1,100','63.14','63.14%','C4*']) assert.ok(text.includes(value),value);
  // A subsequent generation must use newly saved scores, not stale summaries.
  report.subjects[0].assessments[0].rawScore = 79;
  assert.equal(toReportCard(report).obtained,705.5);
  assert.equal(toReportCard(report).percentage,64.14);
});


test('calculation notes explain review flags without hiding valid totals',()=>{
  const card = toReportCard(regular);
  assert.match(reportCalculationNote({...card,resultsIncomplete:true}),/review subject selections or unmatched scores/);
  assert.match(reportCalculationNote({...card,invalidMarks:true}),/exclude invalid marks/);
  assert.match(reportCalculationNote({...card,historicalMembershipUnconfirmed:true}),/Totals and grades are unavailable/);
  assert.match(reportCalculationNote({...card,partial:true}),/recorded marks only/);
  assert.match(reportCalculationNote(card),/Any alteration/);
});

test('PDF does not show a previous-term column unless explicitly enabled',async()=>{
  const { inflateSync } = await import('node:zlib');
  const card = {...toReportCard(regular),showPreviousTerm:undefined};
  const raw = Buffer.from(await renderReportCards([card])).toString('latin1');
  const streams = [...raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)].flatMap(m=>{
    try { return [inflateSync(Buffer.from(m[1],'latin1')).toString('latin1')]; } catch { return []; }
  }).join('\n');
  const text = [...streams.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)].map(m=>Buffer.from(m[1],'hex').toString('latin1'));
  assert.ok(!text.includes('Previous'));
});
