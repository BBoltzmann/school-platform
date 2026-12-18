import { PDFDocument, PageSizes, StandardFonts, rgb } from "pdf-lib";

export type StudentBillPdfSnapshot = {
  studentName: string;
  admissionNumber: string;
  termName: string;
  totalCharges: number;
  appliedPayments: number;
  discounts: number;
  debitAdjustments: number;
  creditAdjustments: number;
  outstandingBalance: number;
  creditBalance: number;
  lines: { description: string; amount: number }[];
};

export type StudentBillPdfIdentity = {
  schoolName?: string;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  logoDataUrl?: string | null;
};

const PAGE_MARGIN = 42;
const FOOTER_HEIGHT = 42;
const INK = rgb(0.10, 0.16, 0.25);
const MUTED = rgb(0.36, 0.42, 0.50);
const NAVY = rgb(0.08, 0.16, 0.28);
const RED = rgb(0.72, 0.07, 0.12);
const GOLD = rgb(0.84, 0.63, 0.24);
const PALE_BLUE = rgb(0.94, 0.96, 0.98);
const PALE_GOLD = rgb(1, 0.98, 0.92);
const WHITE = rgb(1, 1, 1);
const RULE = rgb(0.82, 0.86, 0.90);

function safeText(value: unknown): string {
  return Array.from(String(value ?? ""), character => {
    if (character === "—" || character === "–") return "-";
    if (character === "’" || character === "‘") return "'";
    if (character === "“" || character === "”") return '"';
    const code = character.codePointAt(0) ?? 0;
    return code >= 32 && code <= 126 ? character : "?";
  }).join("");
}

function fitText(text: string, font: Awaited<ReturnType<PDFDocument["embedFont"]>>, size: number, maxWidth: number) {
  return Math.min(size, size * maxWidth / Math.max(1, font.widthOfTextAtSize(text, size)));
}

function wrapText(text: string, font: Awaited<ReturnType<PDFDocument["embedFont"]>>, size: number, maxWidth: number): string[] {
  const words = safeText(text).split(/\s+/).filter(Boolean);
  const rows: string[] = [];
  let current = "";
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(next, size) <= maxWidth) {
      current = next;
      continue;
    }
    if (current) rows.push(current);
    current = "";
    let segment = "";
    for (const character of word) {
      if (segment && font.widthOfTextAtSize(segment + character, size) > maxWidth) {
        rows.push(segment);
        segment = character;
      } else segment += character;
    }
    current = segment;
  }
  if (current) rows.push(current);
  return rows.length ? rows : [""];
}

function drawTopText(page: ReturnType<PDFDocument["addPage"]>, text: string, x: number, top: number, width: number,
  font: Awaited<ReturnType<PDFDocument["embedFont"]>>, size: number, color = INK, align: "left" | "right" | "center" = "left") {
  const clean = safeText(text);
  if (!clean) return;
  const actualSize = fitText(clean, font, size, width);
  const textWidth = font.widthOfTextAtSize(clean, actualSize);
  const left = align === "right" ? x + width - textWidth : align === "center" ? x + (width - textWidth) / 2 : x;
  page.drawText(clean, { x: left, y: page.getHeight() - top - actualSize, size: actualSize, font, color });
}

function drawTopRect(page: ReturnType<PDFDocument["addPage"]>, x: number, top: number, width: number, height: number,
  fill: ReturnType<typeof rgb>, border?: ReturnType<typeof rgb>) {
  page.drawRectangle({ x, y: page.getHeight() - top - height, width, height, color: fill,
    ...(border ? { borderColor: border, borderWidth: 0.7 } : {}) });
}

function formatMoney(amount: number) {
  return `NGN ${new Intl.NumberFormat("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount)}`;
}

async function loadLogo(pdf: PDFDocument, dataUrl?: string | null) {
  if (!dataUrl) return null;
  try {
    if (dataUrl.startsWith("data:image/png;base64,")) return await pdf.embedPng(dataUrl);
    if (dataUrl.startsWith("data:image/jpeg;base64,")) return await pdf.embedJpg(dataUrl);
  } catch {
    // An invalid optional logo must not prevent a parent from downloading a bill.
  }
  return null;
}

export async function renderStudentBillPdf(
  bill: StudentBillPdfSnapshot,
  identity: StudentBillPdfIdentity,
  issued: { reference: string; issuedAt: string },
) {
  const pdf = await PDFDocument.create();
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const logo = await loadLogo(pdf, identity.logoDataUrl);
  const schoolName = safeText(identity.schoolName?.trim() || "School");
  const width = PageSizes.A4[0];
  const height = PageSizes.A4[1];
  const contentWidth = width - PAGE_MARGIN * 2;
  const pages: ReturnType<PDFDocument["addPage"]>[] = [];
  let page = pdf.addPage(PageSizes.A4);
  let useInitialPage = true;
  let cursor = 0;

  const addPage = (continuation = false) => {
    if (!useInitialPage) page = pdf.addPage(PageSizes.A4);
    useInitialPage = false;
    pages.push(page);
    const current = page;
    drawTopRect(current, 0, 0, width, 9, RED);
    drawTopRect(current, PAGE_MARGIN, 26, contentWidth, 104, NAVY);
    drawTopRect(current, PAGE_MARGIN, 126, contentWidth, 4, GOLD);
    let identityLeft = PAGE_MARGIN + 18;
    if (logo) {
      const image = logo.scaleToFit(66, 66);
      current.drawImage(logo, { x: PAGE_MARGIN + 16, y: height - 46 - image.height, ...image });
      identityLeft += 80;
    }
    const identityWidth = width - PAGE_MARGIN - identityLeft - 18;
    drawTopText(current, schoolName, identityLeft, 43, identityWidth, bold, 20, WHITE);
    const contactLines = [identity.address, [identity.phone, identity.email].filter(Boolean).join("  |  ")].filter(Boolean);
    let contactTop = 75;
    for (const contact of contactLines) {
      for (const row of wrapText(contact!, regular, 9, identityWidth)) {
        drawTopText(current, row, identityLeft, contactTop, identityWidth, regular, 9, rgb(0.91, 0.94, 0.97));
        contactTop += 13;
      }
    }
    if (continuation) {
      drawTopText(current, `STUDENT BILL - CONTINUED - ${bill.studentName}`, PAGE_MARGIN, 149, contentWidth * 0.68, bold, 9, RED);
      drawTopText(current, `Ref: ${issued.reference}`, PAGE_MARGIN + contentWidth * 0.7, 149, contentWidth * 0.3, bold, 8, INK, "right");
      cursor = 170;
    } else {
      drawTopText(current, "STUDENT BILL", PAGE_MARGIN, 151, contentWidth * 0.55, bold, 17, INK);
      drawTopText(current, "NOT A PAYMENT RECEIPT", PAGE_MARGIN, 176, contentWidth * 0.55, bold, 8, RED);
      drawTopText(current, `Reference: ${issued.reference}`, PAGE_MARGIN + contentWidth * 0.56, 154, contentWidth * 0.44, bold, 9, INK, "right");
      drawTopText(current, `Issued: ${String(issued.issuedAt).slice(0, 10)}`, PAGE_MARGIN + contentWidth * 0.56, 171, contentWidth * 0.44, regular, 9, MUTED, "right");
      const detailsTop = 198;
      drawTopRect(current, PAGE_MARGIN, detailsTop, contentWidth, 62, PALE_BLUE, RULE);
      drawTopText(current, "STUDENT", PAGE_MARGIN + 12, detailsTop + 10, 70, bold, 7, MUTED);
      drawTopText(current, bill.studentName, PAGE_MARGIN + 12, detailsTop + 23, contentWidth * 0.59, bold, 11, INK);
      drawTopText(current, "ADMISSION NUMBER", PAGE_MARGIN + contentWidth * 0.63, detailsTop + 10, contentWidth * 0.34, bold, 7, MUTED);
      drawTopText(current, bill.admissionNumber, PAGE_MARGIN + contentWidth * 0.63, detailsTop + 23, contentWidth * 0.34, bold, 10, INK);
      drawTopText(current, "ACADEMIC TERM", PAGE_MARGIN + 12, detailsTop + 43, contentWidth - 24, bold, 7, MUTED);
      drawTopText(current, bill.termName, PAGE_MARGIN + 98, detailsTop + 42, contentWidth - 112, regular, 9, INK);
      cursor = 278;
    }
    drawTopRect(current, PAGE_MARGIN, cursor, contentWidth, 25, NAVY);
    drawTopText(current, "BILL BREAKDOWN", PAGE_MARGIN + 11, cursor + 8, contentWidth - 130, bold, 8, WHITE);
    drawTopText(current, "AMOUNT", PAGE_MARGIN + contentWidth - 116, cursor + 8, 104, bold, 8, WHITE, "right");
    cursor += 25;
    return current;
  };

  const startPage = (continuation = false) => { page = addPage(continuation); };
  startPage();
  const bottom = height - FOOTER_HEIGHT;
  // The page header includes the item table's column heading on every page.
  let hasRows = false;
  const detailWidth = contentWidth - 145;
  for (const [index, item] of bill.lines.entries()) {
    const isCarryForward = safeText(item.description).toLowerCase().startsWith("carry-forward ");
    const wrapped = wrapText(item.description, regular, 9, detailWidth);
    const rowHeight = Math.max(29, 13 + wrapped.length * 12);
    if (cursor + rowHeight > bottom) {
      startPage(true);
    }
    const rowTop = cursor;
    drawTopRect(page, PAGE_MARGIN, rowTop, contentWidth, rowHeight,
      isCarryForward ? PALE_GOLD : index % 2 === 0 ? WHITE : PALE_BLUE, RULE);
    wrapped.forEach((row, rowIndex) => drawTopText(page, row, PAGE_MARGIN + 11, rowTop + 9 + rowIndex * 12,
      detailWidth - 14, regular, 9, INK));
    drawTopText(page, formatMoney(item.amount), PAGE_MARGIN + contentWidth - 126, rowTop + Math.max(8, (rowHeight - 10) / 2),
      114, bold, 9, INK, "right");
    cursor += rowHeight;
    hasRows = true;
  }
  if (!hasRows) {
    const noRowsHeight = 32;
    drawTopRect(page, PAGE_MARGIN, cursor, contentWidth, noRowsHeight, WHITE, RULE);
    drawTopText(page, "No charge or adjustment line items.", PAGE_MARGIN + 11, cursor + 10, contentWidth - 22, regular, 9, MUTED);
    cursor += noRowsHeight;
  }

  const billBeforePayments = bill.totalCharges - bill.discounts + bill.debitAdjustments - bill.creditAdjustments;
  const summaryRows: [string, number, boolean?][] = [
    ["Current-term charges", bill.totalCharges],
    ["Discounts", -bill.discounts],
    ["Debit adjustments (including carried balances)", bill.debitAdjustments],
    ["Credit adjustments", -bill.creditAdjustments],
    ["Net bill before payments", billBeforePayments, true],
    ["Payments applied", -bill.appliedPayments],
  ];
  const summaryHeight = 22 * summaryRows.length + 34;
  if (cursor + summaryHeight > bottom) startPage(true);
  cursor += 18;
  const summaryWidth = contentWidth * 0.68;
  const summaryX = PAGE_MARGIN + contentWidth - summaryWidth;
  for (const [label, amount, emphasized] of summaryRows) {
    const rowHeight = emphasized ? 27 : 21;
    if (emphasized) drawTopRect(page, summaryX, cursor, summaryWidth, rowHeight, PALE_BLUE);
    drawTopText(page, label, summaryX + 10, cursor + 6, summaryWidth - 112, emphasized ? bold : regular, emphasized ? 9 : 8, INK);
    drawTopText(page, formatMoney(amount), summaryX + summaryWidth - 102, cursor + 6, 92, bold, 8, INK, "right");
    cursor += rowHeight;
  }
  cursor += 8;
  const balanceIsCredit = bill.outstandingBalance <= 0 && bill.creditBalance > 0;
  const balanceLabel = balanceIsCredit ? "CREDIT ON ACCOUNT" : "OUTSTANDING BALANCE";
  const balanceAmount = balanceIsCredit ? bill.creditBalance : bill.outstandingBalance;
  drawTopRect(page, summaryX, cursor, summaryWidth, 38, balanceIsCredit ? PALE_GOLD : NAVY);
  drawTopText(page, balanceLabel, summaryX + 10, cursor + 13, summaryWidth - 122, bold, 9,
    balanceIsCredit ? INK : WHITE);
  drawTopText(page, formatMoney(balanceAmount), summaryX + summaryWidth - 112, cursor + 12, 102, bold, 10,
    balanceIsCredit ? INK : WHITE, "right");
  cursor += 49;
  drawTopText(page, `Credit balance: ${formatMoney(bill.creditBalance)}`, summaryX, cursor, summaryWidth, regular, 8, MUTED);

  pages.forEach((current, index) => {
    current.drawLine({ start: { x: PAGE_MARGIN, y: 30 }, end: { x: width - PAGE_MARGIN, y: 30 }, thickness: 0.7, color: RULE });
    drawTopText(current, `${schoolName} - Student Billing`, PAGE_MARGIN, height - 24, contentWidth * 0.7, regular, 7, MUTED);
    drawTopText(current, `Page ${index + 1} of ${pages.length}`, PAGE_MARGIN + contentWidth * 0.72, height - 24,
      contentWidth * 0.28, regular, 7, MUTED, "right");
  });

  return new Uint8Array(await pdf.save());
}
