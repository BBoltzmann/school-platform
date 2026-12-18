import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import { toReportCard } from '../src/lib/reports/report-card-data.ts';
import { reportPositions } from '../src/lib/reports/report-ranking.ts';
import { isCompatibleReportPreview } from '../src/lib/reports/report-api-compatibility.ts';

const studentId = '11111111-1111-1111-1111-111111111111';
const peerId = '22222222-2222-2222-2222-222222222222';
const classId = '33333333-3333-3333-3333-333333333333';
const excludedIds = ['5','6','7'].map(n=>`${n.repeat(8)}-${n.repeat(4)}-${n.repeat(4)}-${n.repeat(4)}-${n.repeat(12)}`);
const termId = '44444444-4444-4444-4444-444444444444';
const preview = (id,score) => ({studentId:id,classGroupId:classId,academicTermId:termId,status:'Active',
  academicTermSortOrder:1,historyUnconfirmed:false,hasUnresolvedElectives:true,
  teacherRevision:null,detailsRevision:null,principalRevision:null,gradeRevision:null,closingDateRevision:null,
  subjects:[{subjectId:'s',subjectName:'Subject',assessments:[{type:'Exam',rawScore:score,maximumScore:100,weightPercentage:100}]}]});

async function generate(query, {failedPeer=false, unsafePeer=false, rosterValue=[studentId,peerId], exportRoster=[studentId,peerId,...excludedIds], expectedStatus=200}={}) {
  let cards;
  const calls=[];
  const fetch = async path => {
    calls.push(path);
    if (path.includes('/active-roster?')) return Response.json([studentId]);
    if (path.includes('/ranking-roster?')) return Response.json(rosterValue);
    if (path.includes('/roster?')) return Response.json(exportRoster);
    const excludedIndex = excludedIds.findIndex(id=>path.includes(id));
    if (excludedIndex >= 0) return Response.json({...preview(excludedIds[excludedIndex],99),
      status:['Inactive','Graduated','Withdrawn'][excludedIndex]});
    const peer = path.includes(peerId);
    if (peer && failedPeer) return new Response(null,{status:503});
    return Response.json({...preview(peer ? peerId : studentId,peer ? 60 : 80),
      ...(peer ? {status:'Suspended',historyUnconfirmed:unsafePeer} : {})});
  };
  const source = await readFile(new URL('../src/app/api/reports/report-card/route.ts',import.meta.url),'utf8');
  const js = ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const deps={
    '@/lib/api/authenticated-backend':{authenticatedBackendFetch:fetch},
    '@/lib/auth/session':{getSessionContext:async()=>({permissions:['students.read'],tenantBranding:{}})},
    '@/lib/reports/report-card':{renderReportCards:async value=>{cards=value;return new Uint8Array();}},
    '@/lib/reports/report-card-data':{toReportCard},
    '@/lib/reports/report-ranking':{reportPositions},
    '@/lib/reports/report-api-compatibility':{isCompatibleReportPreview},
  };
  const exports={};
  new Function('require','exports',js)(key=>{assert.ok(deps[key],key);return deps[key];},exports);
  const response = await exports.GET(new Request(`https://school.test/api/reports/report-card?${query}&academicTermId=${termId}`));
  assert.equal(response.status,expectedStatus);
  assert.equal(response.headers.get('Cache-Control'),'private, no-store');
  if (expectedStatus !== 200) { assert.equal(cards,undefined); return; }
  assert.ok(calls.every(path=>!path.includes('academicTermId=undefined')));
  assert.ok(calls.every(path=>!path.includes('/active-roster?')));
  assert.equal(calls.filter(path=>path.includes('/ranking-roster?')).length,1);
  return cards;
}

test('individual and bulk generation calculate positions despite selection warnings and use Active + Suspended class count',async()=>{
  for (const query of [`studentId=${studentId}`,`classId=${classId}`]) {
    const cards=await generate(query);
    for (const card of cards) {
      assert.equal(card.classCount,2);
      assert.equal(card.rankingCount,2);
      if (excludedIds.includes(card.studentId)) assert.equal(card.positionInClass,null);
    }
    if (query.startsWith('classId=')) assert.equal(cards.length,5);
    assert.equal(cards[0].classCount,2); // Suspended peer belongs in No. in class.
    assert.equal(cards[0].positionInClass,1);
    assert.equal(cards[0].positionProvisional,true);
    assert.equal(cards[0].obtained,80);
    assert.equal(cards[0].percentage,80);
    assert.equal(cards[0].showPreviousTerm,false);
  }
});

test('failed cohort loads and unconfirmed history still cannot publish misleading positions',async()=>{
  for (const options of [{failedPeer:true},{unsafePeer:true}]) {
    const [card]=await generate(`studentId=${studentId}`,options);
    assert.equal(card.positionInClass,null);
    assert.equal(card.obtained,80);
    assert.equal(card.classCount,2);
  }
});


test('malformed and duplicate ranking rosters never inflate the count or break the student report',async()=>{
  for (const rosterValue of [{error:'unavailable'}, [studentId,studentId], ['not-an-id'], null]) {
    const [card] = await generate(`studentId=${studentId}`,{rosterValue});
    assert.equal(card.classCount,undefined);
    assert.equal(card.rankingCount,undefined);
    assert.equal(card.positionInClass,null);
    assert.equal(card.obtained,80);
  }
});


test('invalid bulk export rosters fail safely before producing duplicate or incomplete PDFs',async()=>{
  for (const exportRoster of [{error:'unavailable'},[studentId,studentId],['invalid']]) {
    await generate(`classId=${classId}`,{exportRoster,expectedStatus:502});
  }
  await generate(`classId=${classId}`,{exportRoster:[],expectedStatus:404});
});
