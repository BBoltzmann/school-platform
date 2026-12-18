import { PDFDocument, StandardFonts, rgb, PageSizes } from "pdf-lib";

export type Card = {
  studentName: string; admissionNumber: string; className: string; sessionName: string;
  academicTermName: string; nextTermBegins?: string; termEnds?: string; classCount?: number; rankingCount?: number; positionInClass?: number | null;
  overallGrade?: string | null; teacherComment?: string; principalComment?: string; showPreviousTerm?: boolean;
  obtained?: number | null; obtainable?: number | null; percentage?: number | null; partial?: boolean; positionProvisional?: boolean; invalidMarks?: boolean;
  schoolOpened?: number; present?: number; absent?: number; ratings?: Record<string, number>;
  subjects: { subjectName: string; ca: number | null; exam: number | null; total: number | null;
    maximum: number | null; previous?: number | null; grade?: string | null; partial?: boolean; invalid?: boolean; previousPartial?: boolean }[];
  gradeScale?: { range: string; grade: string; description: string }[];
  historicalMembershipUnconfirmed?: boolean; resultsIncomplete?: boolean;
};

// Keep the reason visible rather than presenting a provisional grade as final.
export function reportCalculationNote(card: Card): string {
  if (card.historicalMembershipUnconfirmed)
    return "Historical subject membership is unconfirmed. Totals and grades are unavailable.";
  if (card.invalidMarks)
    return "* Provisional totals exclude invalid marks. Review marks or assessment weights.";
  if (card.resultsIncomplete)
    return "* Provisional: review subject selections or unmatched scores. Position may change.";
  if (card.partial || card.positionProvisional || card.subjects.some(s=>s.previousPartial))
    return "* Provisional: based on recorded marks only. Position may change.";
  return "NOTE: Any alteration on this result renders it invalid";
}

// The school-provided contacts are a fallback only for Antioch's own report.
// Saved tenant branding always takes precedence; no other tenant inherits them.
export function reportIdentity(identity: { schoolName?: string; locality?: string; address?: string | null; phone?: string | null; email?: string | null; logoDataUrl?: string | null }) {
  if (identity.schoolName?.trim().toLocaleLowerCase("en") !== "antioch royal college") return identity;
  return { ...identity,
    address: identity.address?.trim() || "10,Gboye Ventures Off-Ikotun High School Street, College Bus Stop, Ikotun, Lagos.",
    phone: identity.phone?.trim() || "08033422899",
    email: identity.email?.trim() || "antiochscools210@gmail.com" };
}

export async function renderReportCards(cards: Card[], rawIdentity: { schoolName?: string; locality?: string; address?: string | null; phone?: string | null; email?: string | null; logoDataUrl?: string | null } = {}) {
  const identity = reportIdentity(rawIdentity);
  const pdf = await PDFDocument.create();
  const normal = await pdf.embedFont(StandardFonts.TimesRoman);
  const bold = await pdf.embedFont(StandardFonts.TimesRomanBold);
  const italic = await pdf.embedFont(StandardFonts.TimesRomanBoldItalic);
  const blue = rgb(.85,.91,.96), stripe = rgb(.94,.97,.99), line = rgb(.68,.78,.87);
  const dark = rgb(.06,.09,.13), red = rgb(.72,.04,.05);
  const logoUrl = identity.logoDataUrl;
  const logo = logoUrl?.startsWith("data:image/png;") ? await pdf.embedPng(logoUrl)
    : logoUrl?.startsWith("data:image/jpeg;") ? await pdf.embedJpg(logoUrl) : null;
  const safe = (value: unknown) => Array.from(String(value ?? "—"), c => {
    try { normal.encodeText(c); return c; } catch { return "?"; }
  }).join("");
  const fmt = (value: number | null | undefined) => value == null ? "—" : new Intl.NumberFormat("en", { maximumFractionDigits: 2 }).format(value);
  for (const card of cards) {
    const page = pdf.addPage(PageSizes.A4);
    const W = page.getWidth(), H = page.getHeight(), left = 22, right = W - 22;
    const text = (value: unknown, x: number, y: number, width: number, size = 10, font = normal, color = dark, center = false) => {
      const str = safe(value);
      if (!str.trim()) return;
      const actual = Math.min(size, size * width / Math.max(1, font.widthOfTextAtSize(str, size)));
      page.drawText(str, { x: x + (center ? (width - font.widthOfTextAtSize(str, actual))/2 : 0), y: H-y-actual, size: actual, font, color });
    };
    const box = (x: number, y: number, w: number, h: number, fill = rgb(1,1,1)) =>
      page.drawRectangle({ x, y:H-y-h, width:w, height:h, color:fill, borderColor:line, borderWidth:.45 });
    const rule = (x: number, y: number, end: number, color = line) =>
      page.drawLine({ start:{x,y:H-y}, end:{x:end,y:H-y}, thickness:.7,color });
    if (logo) {
      const scaled = logo.scaleToFit(64,59);
      page.drawImage(logo, { x:left+10,y:H-14-scaled.height,...scaled });
    }
    text(identity.schoolName ?? "ANTIOCH ROYAL COLLEGE", left+74, 23, right-left-148, 20, bold, red, true);
    text([identity.address, identity.locality].filter(Boolean).join(" · "), left+74, 46, right-left-148, 9, italic, dark, true);
    if (identity.phone) text(identity.phone, left+74, 59, right-left-148, 9, normal, dark, true);
    if (identity.email) text(identity.email, left+74, 71, right-left-148, 9, normal, dark, true);
    rule(96,89,W-96);
    const labels = [["NAME OF STUDENT",card.studentName,"TIMES PRESENT",card.present], ["ADMISSION NO.",card.admissionNumber,"TIMES ABSENT",card.absent],
      ["CLASS",card.className,"NEXT TERM BEGINS",card.nextTermBegins], ["TERM",card.academicTermName,"TIMES SCHOOL OPENED",card.schoolOpened],
      ["SESSION",card.sessionName,"THIS TERM ENDS",card.termEnds]];
    labels.forEach(([a,b,c,d], i) => {
      const y = 105+i*14, split = 337;
      box(left,y,split-left,14); box(split,y,right-split,14);
      text(a,left+5,y+2,105,9,bold,red); text(b,left+113,y+2,split-left-118,10,bold);
      text(c,split+5,y+2,112,9,bold,red); text(d,split+119,y+2,right-split-124,10);
    });
    const hasPrevious = card.showPreviousTerm === true;
    const cols = hasPrevious ? [129, 60, 47, 43, 56, 63] : [145, 70, 55, 60, 68];
    const tableWidth = cols.reduce((a,b)=>a+b,0), side = left+tableWidth+9;
    const row = (values: unknown[], y: number, h: number, header = false, alternate = false) => {
      let x = left;
      cols.forEach((w,i) => {
        box(x,y,w,h,header || i===0 || i>=cols.length-2 ? blue : alternate ? stripe : rgb(1,1,1));
        text(values[i],x+4,y+Math.max(.5,(h-Math.min(10,h-1))/2),w-8,Math.min(10,h-1),header || i===0 ? bold : normal,dark,i!==0);
        x+=w;
      });
    };
    const y0 = 187;
    row(hasPrevious ? ["SUBJECTS", "Continuous", "Exam", "Total", "Previous", "Grade"] : ["SUBJECTS", "Continuous", "Exam", "Total", "Grade"],y0,17,true);
    row(hasPrevious ? ["MAXIMUM SCORE", "Assessment", "", "(100)", "term", ""] : ["MAXIMUM SCORE", "Assessment", "", "(100)", ""],y0+17,15,true);
    const count = card.subjects.length;
    const h = Math.min(17, 264 / Math.max(1, count));
    const obtained = card.obtained ?? null;
    const obtainable = card.obtainable ?? null;
    card.subjects.forEach((s,i) => {
      const values: unknown[] = [s.subjectName,fmt(s.ca),fmt(s.exam),s.invalid ? "Review" : s.total == null ? "—" : fmt(s.total)];
      if (hasPrevious) values.push(s.previousPartial ? `${fmt(s.previous)}*` : fmt(s.previous));
      values.push(s.grade ? `${s.grade}${s.partial ? "*" : ""}` : null);
      row(values,y0+32+i*h,h,false,i%2===0);
    });
    let end = y0+32+count*h;
    if (!count) { row(["No confirmed subjects","—","—","—","—","—"],end,17); end+=17; }
    row(["Cumulative score","","",fmt(obtained),"",""],end,17,true);
    row(["Percentage (%)","","",fmt(card.percentage),"",""],end+17,17,true);
    text("GRADE KEY",side,189,right-side,12,bold,rgb(.13,.27,.50));
    rule(side,204,right);
    const grades = card.gradeScale ?? [];
    const gh = Math.min(16, 130/Math.max(1,grades.length));
    grades.forEach((g,i) => {
      box(side,206+i*gh,right-side,gh,i%2 ? stripe : rgb(1,1,1));
      text(`${g.range}  ${g.grade}  ${g.description}`,side+3,208+i*gh,right-side-6,Math.min(9,gh-2),bold);
    });
    if (!grades.length) text("Not configured",side,210,right-side,9,italic);
    const summary = [["No. in class",card.classCount],
      ["Position in class",card.positionInClass != null && (card.rankingCount ?? card.classCount) != null ? `${card.positionInClass} out of ${card.rankingCount ?? card.classCount}${card.positionProvisional ? "*" : ""}` : null],
      ["Subjects offered",card.historicalMembershipUnconfirmed ? null : count],
      ["Percentage obtained",card.percentage != null ? `${fmt(card.percentage)}%` : null],
      ["Mark obtainable",fmt(obtainable)],["Mark obtained",fmt(obtained)],["Overall grade",card.overallGrade ? `${card.overallGrade}${card.partial ? "*" : ""}` : null]];
    summary.forEach(([label,value],i)=> {
      const y= Math.max(255,220+grades.length*gh)+i*17;
      box(side,y,right-side,17,i%2 ? stripe : blue);
      text(label,side+4,y+3,right-side-58,9,bold); text(value,right-52,y+3,48,9,bold,dark,true);
    });
    const domain = (title:string, keys:string[], x:number, y:number, w:number) => {
      const rowHeight = Math.min(15, (657-y)/(keys.length+1));
      [title,...keys].forEach((key,i)=> {
        const dy=y+i*rowHeight, cell=18, label=w-5*cell;
        box(x,dy,label,rowHeight,i%2 ? stripe : blue); text(key,x+4,dy+1,label-8,Math.min(10,rowHeight-2),i?normal:bold);
        for(let n=1;n<=5;n++) {
          box(x+label+(n-1)*cell,dy,cell,rowHeight,i%2 ? rgb(1,1,1) : blue);
          if (!i) text(n,x+label+(n-1)*cell,dy+1,cell,Math.min(10,rowHeight-2),bold,dark,true);
          else if (card.ratings?.[key] === n) {
            const cx = x+label+(n-.5)*cell, cy = H-dy-rowHeight/2;
            page.drawLine({start:{x:cx-4,y:cy},end:{x:cx-1,y:cy-3},thickness:1.2,color:dark});
            page.drawLine({start:{x:cx-1,y:cy-3},end:{x:cx+5,y:cy+4},thickness:1.2,color:dark});
          }
        }
      });
    };
    const summaryBottom = Math.max(255,220+grades.length*gh) + summary.length*17;
    const dy=Math.max(409,end+43,summaryBottom+5);
    domain("AFFECTIVE DOMAIN",["Punctuality","Neatness","Politeness","Honesty","Cooperation with others","Leadership","Helping others","Emotional stability","Health","Attitude to school work","Attentiveness","Perseverance","Speaking/writing","Relationship with teachers"],left,dy,305);
    domain("PSYCHOMOTOR DOMAIN",["Handling tools","Games","Sports","Drawing & painting","Musical skills"],right-214,dy+12,214);
    if (card.historicalMembershipUnconfirmed) text("Historical subject membership is unavailable for this period.",right-214,dy+77,214,9,italic);
    const commentBox = (label: string, value: string | undefined, y: number) => {
      box(left,y,right-left,37);
      text(label,left+6,y+3,right-left-12,9,bold);
      const comment = safe(value ?? "—");
      const wrap = (size: number) => {
        const lines: string[] = []; let current = "";
        for (const ch of comment) {
          if (ch === "\n" || normal.widthOfTextAtSize(current + ch,size)>right-left-14) {
            const gap = ch === "\n" ? -1 : current.lastIndexOf(" ");
            lines.push(gap>0 ? current.slice(0,gap) : current);
            current = ch === "\n" ? "" : (gap>0 ? current.slice(gap+1) : "") + ch;
          } else current += ch;
        }
        return [...lines,current];
      };
      let size=9, lines=wrap(size);
      while (lines.length*(size+1)>23 && size>4) { size-=.25; lines=wrap(size); }
      if (lines.length*(size+1)>23) throw new Error(`${label} exceeds the available report area.`);
      lines.forEach((line,i)=>text(line,left+6,y+14+i*(size+1),right-left-12,size));
    };
    commentBox("Class Teacher’s Comment / Observation:",card.teacherComment,665);
    commentBox("Principal’s Comment / Observation:",card.principalComment,702);
    rule(left+11,781,left+185); rule(right-205,781,right-13);
    text("Class Teacher’s Signature",left+11,786,174,10,bold,dark,true);
    text("Principal’s Signature & Stamp",right-205,786,192,10,bold,dark,true);
    if (card.classCount != null)
      text("Class count and position include Active and Suspended students only.",left,800,right-left,8,italic,dark,true);
    text(reportCalculationNote(card),left,813,right-left,10,italic,red,true);
  }
  return pdf.save();
}
