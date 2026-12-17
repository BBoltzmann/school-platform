import type { Card } from "./report-card";

type Assessment = { type: string; rawScore: number | null; maximumScore: number; weightPercentage: number };
export type Preview = Omit<Card, "subjects"> & {
  studentId: string; classGroupId: string; academicTermId: string; previousTermId?: string;
  historyUnconfirmed: boolean;
  gradeBands?: { minimum: number; grade: string; description: string }[];
  subjects: { subjectId: string; subjectName: string; assessments: Assessment[] }[];
};

function marks(items: Assessment[]): number | null {
  if (!items.length || items.some(x => x.rawScore == null || x.maximumScore <= 0 || x.rawScore < 0 || x.rawScore > x.maximumScore)) return null;
  return items.reduce((sum,x)=>sum + (x.rawScore! / x.maximumScore) * x.weightPercentage, 0);
}

export function toReportCard(report: Preview, previous?: Preview): Card {
  const prior = new Map<string, number | null>();
  if (previous && previous.studentId === report.studentId && previous.academicTermId === report.previousTermId && !previous.historyUnconfirmed)
    for (const s of previous.subjects) if (s.assessments.reduce((sum,x)=>sum+x.weightPercentage,0) === 100)
      prior.set(s.subjectId, marks(s.assessments));
  const bands = [...(report.gradeBands ?? [])].sort((a,b)=>b.minimum-a.minimum);
  return {
    ...report, gradeScale: bands.map((band,i)=>({ grade:band.grade, description:band.description,
      range:i===0 ? `${band.minimum}–100` : `${band.minimum}–<${bands[i-1].minimum}` })), historicalMembershipUnconfirmed: report.historyUnconfirmed,
    subjects: report.historyUnconfirmed ? [] : report.subjects.map(s=> {
      const exam = s.assessments.filter(a=>a.type.toLowerCase()==="exam");
      const ca = s.assessments.filter(a=>a.type.toLowerCase()!=="exam");
      const weight = s.assessments.reduce((sum,a)=>sum+a.weightPercentage,0);
      const total = weight===100 ? marks(s.assessments) : null;
      const grade = total == null ? null : bands.find(b=>total + 1e-10 >= b.minimum)?.grade;
      return { subjectName:s.subjectName, ca: marks(ca), exam:marks(exam), maximum:weight===100 ? 100 : null,
        total, ...(grade ? {grade} : {}), previous:prior.get(s.subjectId) };
    }),
  };
}
