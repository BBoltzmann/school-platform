import test from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { PDFDocument } from 'pdf-lib';
import { renderStudentBillPdf } from '../src/lib/fees/student-bill-pdf.ts';
import { reportIdentity } from '../src/lib/reports/report-card.ts';

const bill = {
  studentName: 'Synthetic Student',
  admissionNumber: 'SYN-001',
  termName: '2026/2027 - Second Term',
  totalCharges: 100000,
  appliedPayments: 20000,
  discounts: 10000,
  debitAdjustments: 40000,
  creditAdjustments: 5000,
  outstandingBalance: 105000,
  creditBalance: 0,
  lines: [
    { description: 'Tuition', amount: 100000 },
    { description: 'Carry-forward debit - From Finance 2025 / Second Term - Carry-forward transfer in', amount: 40000 },
    { description: 'Carry-forward credit - Credit transfer', amount: 5000 },
  ],
};

function pdfText(bytes) {
  const raw = Buffer.from(bytes).toString('latin1');
  const streams = [];
  const marker = /\/Length\s+(\d+)\s*>>\s*stream\r?\n/g;
  for (const match of raw.matchAll(marker)) {
    const start = match.index + match[0].length;
    const length = Number(match[1]);
    try { streams.push(inflateSync(Buffer.from(raw.slice(start, start + length), 'latin1')).toString('latin1')); }
    catch { /* Ignore non-text and uncompressed PDF streams. */ }
  }
  return streams.join('\n').replace(/<([0-9A-Fa-f]+)>\s*Tj/g, (_, hex) => Buffer.from(hex, 'hex').toString('latin1'));
}

test('downloadable student bills include Antioch contact details and a clear carried-balance total', async () => {
  const bytes = await renderStudentBillPdf(bill, reportIdentity({ schoolName: 'Antioch Royal College' }),
    { reference: 'BILL-ABC123', issuedAt: '2026-12-18T00:00:00Z' });
  const document = await PDFDocument.load(bytes);
  assert.equal(document.getPageCount(), 1);
  const text = pdfText(bytes);
  for (const value of [
    'Antioch Royal College',
    '10,Gboye Ventures Off-Ikotun High School Street, College Bus Stop, Ikotun, Lagos.',
    '08033422899',
    'antiochscools210@gmail.com',
    'BILL-ABC123',
    'Carry-forward debit',
    'From Finance 2025 / Second Term',
    'Carry-forward credit',
    'Net bill before payments',
    'NGN 125,000.00',
    'OUTSTANDING BALANCE',
    'NGN 105,000.00',
    'NOT A PAYMENT RECEIPT',
  ]) assert.ok(text.includes(value), `PDF should include ${value}`);
});

test('long student bill line items paginate with a repeated school header and page numbering', async () => {
  const bytes = await renderStudentBillPdf({
    ...bill,
    lines: Array.from({ length: 45 }, (_, index) => ({ description: `Synthetic fee item ${index + 1}`, amount: 1000 })),
  }, { schoolName: 'Fictional School' }, { reference: 'BILL-PAGES', issuedAt: '2026-12-18T00:00:00Z' });
  const document = await PDFDocument.load(bytes);
  assert.ok(document.getPageCount() > 1);
  const text = pdfText(bytes);
  assert.ok(text.includes('Fictional School - Student Billing'));
  assert.ok(text.includes('STUDENT BILL - CONTINUED'));
  assert.ok(text.includes(`Page ${document.getPageCount()} of ${document.getPageCount()}`));
  assert.ok(text.includes('Synthetic fee item 45'));
});
