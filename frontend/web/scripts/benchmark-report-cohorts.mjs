// Synthetic renderer-only benchmark. Not a database/API latency measurement.
import { performance } from 'node:perf_hooks';
import { PDFDocument } from 'pdf-lib';
import { renderReportCards } from '../src/lib/reports/report-card.ts';

const subjects = ['Mathematics','English Language','Government','Economics','Civic Education','Agricultural Science',
  'Biology','Chemistry','Physics','Literature','Digital Technology','History','Physical Education','Business Studies','French'].map(subjectName=>({subjectName,ca:33,exam:48,total:81,maximum:100,grade:'A'}));
for (const count of [1000,5000,10000]) {
  const school = Array.from({length:count},(_,i)=>({studentName:`Synthetic Student ${String(i+1).padStart(5,'0')}`,
    admissionNumber:`TEST-${i+1}`,className:`Class ${Math.floor(i/40)+1}`,sessionName:'Synthetic session',
    academicTermName:'Second Term',classCount:40,subjects}));
  const start=performance.now();
  const roster=school.filter(x=>x.className==='Class 11').sort((a,b)=>a.studentName.localeCompare(b.studentName));
  const ordered=performance.now();
  const bytes=await renderReportCards(roster);
  const complete=performance.now();
  const pdf=await PDFDocument.load(bytes);
  if (pdf.getPageCount()!==40) throw new Error('Expected exactly 40 class pages');
  console.log(JSON.stringify({schoolSize:count,classPages:40,rosterMs:+(ordered-start).toFixed(1),
    renderMs:+(complete-ordered).toFixed(1),pdfBytes:bytes.length}));
}
