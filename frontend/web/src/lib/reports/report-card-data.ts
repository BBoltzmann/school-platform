import Decimal from "decimal.js";
import type { Card } from "./report-card";

// Work in decimal arithmetic until the final display boundary.  This avoids
// binary floating-point ties changing a grade or class position.
const D = Decimal.clone({ precision: 32, rounding: Decimal.ROUND_HALF_UP });
const rounded = (value: Decimal) => value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber();

type Assessment = { type: string; rawScore: number | null; maximumScore: number; weightPercentage: number };
export type Preview = Omit<Card, "subjects"> & {
  studentId: string; classGroupId: string; academicTermId: string; status: string; previousTermId?: string; academicTermSortOrder?: number;
  historyUnconfirmed: boolean; hasUnresolvedElectives?: boolean;
  unmatchedRecordedSubjects?: unknown[];
  gradeBands?: { minimum: number; grade: string; description: string }[];
  subjects: { subjectId: string; subjectName: string; assessments: Assessment[] }[];
};

function validConfiguration(assessments: Assessment[]) {
  return assessments.every(a => Number.isFinite(a.maximumScore) && a.maximumScore > 0 &&
    Number.isFinite(a.weightPercentage) && a.weightPercentage > 0 && a.weightPercentage <= 100 &&
    (a.rawScore === null || (Number.isFinite(a.rawScore) && a.rawScore >= 0 && a.rawScore <= a.maximumScore))) &&
    assessments.reduce((sum,a)=>sum.plus(a.weightPercentage),new D(0)).lte(100);
}
const sumWeights = (items: Assessment[]) => items.reduce((sum,a)=>sum.plus(a.weightPercentage),new D(0));
const sumMarks = (items: Assessment[]) => items.reduce((sum,a)=>sum.plus(new D(a.rawScore!).div(a.maximumScore).times(a.weightPercentage)),new D(0));

// Retain the strict final-result rule for prior-term history. Invalid or
// incomplete assessments must never become an apparently complete grade.
export function finalSubjectResult(assessments: Assessment[]) {
  const valid = validConfiguration(assessments);
  const exam = assessments.filter(a => a.type.trim().toLowerCase() === "exam");
  const ca = assessments.filter(a => a.type.trim().toLowerCase() !== "exam");
  const marks = (items: Assessment[]) => valid && items.length && items.every(a=>a.rawScore !== null)
    ? rounded(sumMarks(items)) : null;
  const complete = valid && sumWeights(assessments).eq(100) && exam.length > 0 && assessments.every(a=>a.rawScore !== null);
  return { ca: marks(ca), exam: marks(exam), total: complete ? rounded(sumMarks(assessments)) : null,
    maximum: valid && sumWeights(assessments).eq(100) ? 100 : null };
}

// Missing components contribute no score. Once any score is recorded, the
// provisional subject total is assessed against 100, not scaled up from the
// recorded weights. Invalid marks/configuration require review, not omission.
export function recordedSubjectResult(assessments: Assessment[]) {
  if (!validConfiguration(assessments)) return { ca:null, exam:null, total:null, maximum:null, percent:null, partial:true, invalid:true };
  const valid = assessments.filter(a => a.rawScore !== null);
  const sum = (items: Assessment[]) => items.length ? sumMarks(items).toNumber() : null;
  const recordedWeight = sumWeights(valid);
  const totalDecimal = valid.length ? sumMarks(valid) : null;
  const partial = valid.length !== assessments.length || !recordedWeight.eq(100) || !assessments.some(a=>a.type.trim().toLowerCase()==="exam");
  return { ca:sum(valid.filter(a=>a.type.trim().toLowerCase()!=="exam")), exam:sum(valid.filter(a=>a.type.trim().toLowerCase()==="exam")),
    total:totalDecimal?.toNumber() ?? null, maximum:totalDecimal !== null ? 100 : null,
    percent:totalDecimal !== null ? rounded(totalDecimal) : null, partial, invalid:false };
}

export function toReportCard(report: Preview, previous?: Preview): Card {
  const showPreviousTerm = report.academicTermSortOrder === 2 || report.academicTermSortOrder === 3;
  const prior = new Map<string, { total: number | null; partial: boolean }>();
  if (showPreviousTerm && previous && previous.studentId === report.studentId && previous.academicTermId === report.previousTermId && !previous.historyUnconfirmed)
    for (const s of previous.subjects)
      prior.set(s.subjectId, recordedSubjectResult(s.assessments));
  const bands = [...(report.gradeBands ?? [])].sort((a,b)=>b.minimum-a.minimum);
  const subjects = report.historyUnconfirmed ? [] : report.subjects.map(s=> {
    const result = recordedSubjectResult(s.assessments);
    const score = result.percent;
    const grade = score == null ? null : bands.find(b=>score >= b.minimum)?.grade;
    const priorResult = prior.get(s.subjectId);
    return { subjectName:s.subjectName, ...result, ...(grade ? {grade} : {}), previous:priorResult?.total,
      ...(priorResult?.partial && priorResult.total != null ? {previousPartial:true} : {}) };
  });
  const invalidMarks = subjects.some(s=>s.invalid);
  const resultsIncomplete = report.historyUnconfirmed || Boolean(report.hasUnresolvedElectives) || Boolean(report.unmatchedRecordedSubjects?.length) || invalidMarks;
  // The cumulative total must equal the values printed in the Total column.
  // Each subject total is displayed to two decimal places, half up.
  // Summary figures are derived immediately from every displayed Total entry
  // (subjects with a recorded percent). resultsIncomplete only drives the
  // review warning and provisional (*) markers; it must not blank Cumulative
  // score, Percentage, Mark obtainable/obtained or Overall grade. Subjects
  // with no recorded marks (percent null, including invalid) contribute
  // nothing and are excluded from obtainable. Previous-term values are
  // display-only and never enter these sums. History-unconfirmed reports
  // have no subjects, so their summaries correctly stay blank.
  const recorded = subjects.filter(s=>s.percent !== null);
  const rawObtainable = new D(recorded.length).times(100);
  const rawObtained = recorded.reduce((sum,s)=>sum.plus(s.percent!),new D(0));
  const obtainable = rawObtainable.gt(0) ? rawObtainable.toNumber() : null;
  const obtained = obtainable != null ? rawObtained.toNumber() : null;
  const percentage = obtainable != null ? rounded(rawObtained.times(100).div(rawObtainable)) : null;
  const partial = subjects.some(s=>s.partial) || resultsIncomplete;
  const overallGrade = percentage == null ? null : bands.find(b => percentage >= b.minimum)?.grade ?? null;
  return {
    ...report, showPreviousTerm,
    overallGrade, resultsIncomplete, invalidMarks, obtained, obtainable, percentage, partial, gradeScale: bands.map((band,i)=>({ grade:band.grade, description:band.description,
      range:i===0 ? `${band.minimum}–100` : `${band.minimum}–<${bands[i-1].minimum}` })), historicalMembershipUnconfirmed: report.historyUnconfirmed,
    subjects,
  };
}
