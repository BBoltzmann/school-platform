import type { Card } from "./report-card";

type Assessment = { type: string; rawScore: number | null; maximumScore: number; weightPercentage: number };
export type Preview = Omit<Card, "subjects"> & {
  studentId: string; classGroupId: string; academicTermId: string; previousTermId?: string;
  historyUnconfirmed: boolean; hasUnresolvedElectives?: boolean;
  unmatchedRecordedSubjects?: unknown[];
  gradeBands?: { minimum: number; grade: string; description: string }[];
  subjects: { subjectId: string; subjectName: string; assessments: Assessment[] }[];
};

function marks(items: Assessment[]): number | null {
  if (!items.length || items.some(x => x.rawScore == null || x.maximumScore <= 0 || x.rawScore < 0 || x.rawScore > x.maximumScore)) return null;
  return items.reduce((sum,x)=>sum + (x.rawScore! / x.maximumScore) * x.weightPercentage, 0);
}

// Match grading to the two decimal places displayed on the report. Historical
// assessment types require explicit review; never guess from a component title.
const displayScore = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
export function finalSubjectResult(assessments: Assessment[]) {
  const exam = assessments.filter(a => a.type.trim().toLowerCase() === "exam");
  const ca = assessments.filter(a => a.type.trim().toLowerCase() !== "exam");
  const weight = assessments.reduce((sum, a) => sum + a.weightPercentage, 0);
  const rawTotal = weight === 100 && exam.length > 0 ? marks(assessments) : null;
  return { ca: marks(ca), exam: marks(exam), total: rawTotal == null ? null : displayScore(rawTotal),
    maximum: weight === 100 ? 100 : null };
}

export function toReportCard(report: Preview, previous?: Preview): Card {
  const prior = new Map<string, number | null>();
  if (previous && previous.studentId === report.studentId && previous.academicTermId === report.previousTermId && !previous.historyUnconfirmed)
    for (const s of previous.subjects)
      prior.set(s.subjectId, finalSubjectResult(s.assessments).total);
  const bands = [...(report.gradeBands ?? [])].sort((a,b)=>b.minimum-a.minimum);
  const subjects = report.historyUnconfirmed ? [] : report.subjects.map(s=> {
    const result = finalSubjectResult(s.assessments);
    const grade = result.total == null ? null : bands.find(b=>result.total! >= b.minimum)?.grade;
    return { subjectName:s.subjectName, ...result, ...(grade ? {grade} : {}), previous:prior.get(s.subjectId) };
  });
  const resultsIncomplete = report.historyUnconfirmed || Boolean(report.hasUnresolvedElectives) || Boolean(report.unmatchedRecordedSubjects?.length);
  const percentage = !resultsIncomplete && subjects.length > 0 && subjects.every(s => s.total != null && s.maximum === 100)
    ? displayScore(subjects.reduce((sum,s) => sum + s.total!, 0) / subjects.length) : null;
  const overallGrade = percentage == null ? null : bands.find(b => percentage >= b.minimum)?.grade ?? null;
  return {
    ...report, overallGrade, resultsIncomplete, gradeScale: bands.map((band,i)=>({ grade:band.grade, description:band.description,
      range:i===0 ? `${band.minimum}–100` : `${band.minimum}–<${bands[i-1].minimum}` })), historicalMembershipUnconfirmed: report.historyUnconfirmed,
    subjects,
  };
}
