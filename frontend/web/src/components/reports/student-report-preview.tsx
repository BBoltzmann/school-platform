"use client";

import Link from "next/link";
import { useParams, usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, Printer, RefreshCcw, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { recordedSubjectResult } from "@/lib/reports/report-card-data";

type Mark = {
  assessmentId: string;
  title: string;
  type: string;
  maximumScore: number;
  weightPercentage: number;
  rawScore: number | null;
  weightedContribution: number | null;
};
type Subject = {
  subjectId: string;
  subjectName: string;
  recordedScores: number;
  missingScores: number;
  configuredWeight: number;
  totalWeightedScore: number;
  marksComplete: boolean;
  assessments: Mark[];
  projectedPercentage: number | null;
  projectedGrade: string | null;
  classAverage: number | null;
  classAverageCount: number;
  differenceFromClassAverage: number | null;
  advice: string;
};
type Report = {
  studentId: string;
  historyUnconfirmed: boolean;
  studentName: string;
  admissionNumber: string;
  status: string;
  className: string;
  classGroupId: string;
  academicSessionId: string;
  sessionName: string;
  academicTermId: string;
  academicTermName: string;
  termEnds?: string | null;
  closingDateRevision: string | null;
  terms: { id: string; name: string }[];
  subjects: Subject[];
  totalSubjects: number;
  subjectsWithMarksComplete: number;
  totalRecordedMarks: number;
  totalMissingMarks: number;
  hasUnresolvedElectives: boolean;
  parallelGroups: {
    groupId: string; groupName: string; selectedSubjectId: string | null;
    options: { subjectId: string; subjectName: string }[];
  }[];
  canManageSubjectChoices: boolean;
  canCorrectScores: boolean;
  voidedMarks: {
    academicAssessmentId: string; rawScore: number; voidReason: string | null;
    voidedAtUtc: string | null; assessmentTitle: string; subjectName: string;
  }[];
  overallProjection: number | null;
  overallProjectedGrade: string | null;
  classOverallAverage: number | null;
  classOverallCount: number;
  overallDifferenceFromClass: number | null;
  unmatchedRecordedSubjects: { subjectId: string; subjectName: string; marks: Mark[] }[];
  firstHalfWeight: number;
  secondHalfWeight: number;
  finalExamWeight: number;
  subjectsAtFirstHalfWeight: number;
  provisionalMidtermReady: boolean;
  problems: string[];
  canGenerateOfficial: boolean;
  teacherComment?: string;
  principalComment?: string;
  teacherRevision: string | null;
  detailsRevision: string | null;
  principalRevision: string | null;
  canEditPrincipalComment?: boolean;
  schoolOpened?: number | null;
  present?: number | null;
  absent?: number | null;
  ratings?: Record<string, number> | null;
  gradeBands?: { minimum: number; grade: string; description: string }[] | null;
  gradeRevision: string | null;
  canConfigureGradeScale?: boolean;
  canEditComment?: boolean;
};

const ratingKeys = ["Punctuality", "Neatness", "Politeness", "Honesty", "Cooperation with others", "Leadership", "Helping others",
  "Emotional stability", "Health", "Attitude to school work", "Attentiveness", "Perseverance", "Speaking/writing", "Relationship with teachers",
  "Handling tools", "Games", "Sports", "Drawing & painting", "Musical skills"];
const attendanceKeys = { schoolOpened:"Times school opened", present:"Times present", absent:"Times absent" } as const;

function scoreText(value: number | null, maximum: number) {
  return value === null ? "Not recorded" : `${value} / ${maximum}`;
}

export function StudentReportPreview({
  studentId,
  backHref,
  backLabel,
}: {
  studentId: string;
  backHref: string;
  backLabel: string;
}) {
  const id = studentId;
  const router = useRouter();
  const { tenantSlug } = useParams<{ tenantSlug: string }>();
  const pathname = usePathname();
  const [termId, setTermId] = useState("");
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attendance, setAttendance] = useState({schoolOpened:"",present:"",absent:""});
  const [ratings, setRatings] = useState<Record<string, number>>({});
  const [gradeText, setGradeText] = useState("");
  const [closingDate, setClosingDate] = useState("");
  const [comment, setComment] = useState("");
  const [principalComment, setPrincipalComment] = useState("");
  const [saving, setSaving] = useState(false);
  const [choices, setChoices] = useState<Record<string, string>>({});

  const load = useCallback((selectedTerm: string, signal: AbortSignal) => {
      const query = selectedTerm ? `?academicTermId=${encodeURIComponent(selectedTerm)}` : "";
      return fetch(`/api/students/${encodeURIComponent(id)}/report-preview${query}`, {
        cache: "no-store", signal,
      }).then(async response => {
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? `Unable to load report (${response.status}).`);
      if (!signal.aborted) {
        setError(null);
        setReport(result as Report);
        const r = result as Report;
        setComment(r.teacherComment ?? "");
        setPrincipalComment(r.principalComment ?? "");
        setAttendance({schoolOpened:String(r.schoolOpened ?? ""),present:String(r.present ?? ""),absent:String(r.absent ?? "")});
        setRatings(r.ratings ?? {});
        setClosingDate(r.termEnds ?? "");
        setGradeText(r.gradeBands?.map(b=>`${b.minimum},${b.grade},${b.description}`).join("\n") ?? "");
        const selections: Record<string, string> = {};
        for (const group of (result as Report).parallelGroups ?? [])
          selections[group.groupId] = group.selectedSubjectId ?? "";
        setChoices(selections);
      }
    }).catch(cause => {
      if (!signal.aborted) {
        setReport(null);
        setError(cause instanceof Error ? cause.message : "Unable to load report.");
      }
    }).finally(() => {
      if (!signal.aborted) setLoading(false);
    });
  }, [id]);

  useEffect(() => {
    const controller = new AbortController();
    void load(termId, controller.signal);
    return () => controller.abort();
  }, [load, termId]);

  function saveChoice() {
    router.push(`/app/${encodeURIComponent(tenantSlug)}/students/${encodeURIComponent(id)}#subject-offerings`);
  }

  async function correctMark(assessmentId: string, action: "void" | "restore") {
    if (!report) return;
    const reason = window.prompt(action === "void"
      ? "Reason for removing this incorrect score (required, at least 5 characters):"
      : "Reason for restoring the score (required, at least 5 characters):");
    if (!reason || reason.trim().length < 5) return;
    if (!window.confirm(action === "void"
      ? "Remove this score from the report? It will remain in the audit history and can be restored."
      : "Restore this saved score to the report?")) return;
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/students/${encodeURIComponent(id)}/report-scores/${encodeURIComponent(assessmentId)}/${action}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: reason.trim() }),
      });
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error ?? "Score correction failed.");
      await load(termId, new AbortController().signal);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Score correction failed."); }
    finally { setSaving(false); }
  }

  async function saveComment() {
    if (!report) return;
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/students/${encodeURIComponent(id)}/report-preview?academicTermId=${encodeURIComponent(report.academicTermId)}`, {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ comment, checkRevision: true, expectedTeacherRevision: report.teacherRevision,
          expectedDetailsRevision: report.detailsRevision, details: {
          ...Object.fromEntries(Object.entries(attendance).map(([key,value])=>[key,value === "" ? null : Number(value)])),
          ratings: Object.fromEntries(Object.entries(ratings).filter(([,value])=>value>0)),
        } }),
      });
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error ?? "Unable to save teacher comment.");
      await load(report.academicTermId, new AbortController().signal);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to save teacher comment."); }
    finally { setSaving(false); }
  }

  async function savePrincipalComment() {
    if (!report) return;
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/students/${encodeURIComponent(id)}/report-preview?academicTermId=${encodeURIComponent(report.academicTermId)}`, {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ principalComment, checkRevision: true, expectedPrincipalRevision: report.principalRevision }),
      });
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error ?? "Unable to save principal comment.");
      await load(report.academicTermId, new AbortController().signal);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to save principal comment."); }
    finally { setSaving(false); }
  }

  async function saveClosingDate() {
    if (!report || !closingDate) return;
    if (!window.confirm("This changes the reporting closing date for every class in this term. Continue?")) return;
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/reports/terms/${encodeURIComponent(report.academicTermId)}/closing-date`, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date:closingDate, checkRevision:true, expectedRevision:report.closingDateRevision }),
      });
      if (!response.ok) throw new Error((await response.json().catch(()=>({}))).error ?? `Unable to save the term date (HTTP ${response.status}).`);
      await load(report.academicTermId, new AbortController().signal);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to save the term date."); }
    finally { setSaving(false); }
  }

  async function saveGrades() {
    if (!report) return;
    setSaving(true);
    setError(null);
    try {
      const bands = gradeText.trim().split("\n").map(line=> {
        const [minimum, grade, ...description] = line.split(",");
        if (!minimum?.trim() || !Number.isFinite(Number(minimum)) || !grade?.trim() || !description.join(",").trim())
          throw new Error("Enter one minimum, grade, and description per line.");
        return { minimum:Number(minimum), grade:grade.trim(), description:description.join(",").trim() };
      });
      if (!bands.some(b => b.minimum === 0)) throw new Error("Add the approved lowest band with minimum 0 so every score is covered.");
      const reply = await fetch(`/api/reports/terms/${report.academicTermId}/grade-scale`, {
        method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({ bands, checkRevision: true, expectedRevision: report.gradeRevision }),
      });
      if (!reply.ok) {
        const detail = (await reply.json().catch(()=>({}))).error;
        const fallback = reply.status === 404 ? "Grade-key service is unavailable in this deployment. Ask your administrator to check the application version." :
          reply.status === 403 ? "Your account cannot change the school-wide grade key." : `Unable to save the grade key (HTTP ${reply.status}).`;
        throw new Error(detail ?? fallback);
      }
      await load(report.academicTermId,new AbortController().signal);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to save the grade key."); }
    finally { setSaving(false); }
  }

  const pdfUrl = report ? `/api/reports/report-card?studentId=${encodeURIComponent(id)}&academicTermId=${encodeURIComponent(report.academicTermId)}` : "";
  const classPdfUrl = report ? `/api/reports/report-card?classId=${encodeURIComponent(report.classGroupId)}&academicTermId=${encodeURIComponent(report.academicTermId)}` : "";

  return (
    <main className="space-y-6 print:space-y-2 print:text-black">
      <style>{`@media print { @page { size: A4 portrait; margin: 11mm; } body { background: white !important; } }`}</style>
      <div className="print:hidden">
        <Link className="inline-flex items-center gap-2 text-sm underline" href={backHref}>
          <ArrowLeft className="h-4 w-4" /> {backLabel}
        </Link>
      </div>
      <header className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-bold">Student Report Card Preview</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Individual term-to-date marks, subject progress and missing-score checks.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <Button variant="outline" onClick={() => {
            const controller = new AbortController();
            setLoading(true);
            setError(null);
            void load(termId, controller.signal);
          }} disabled={loading}><RefreshCcw className="mr-2 h-4 w-4" />Refresh</Button>
          <Button onClick={() => window.print()} disabled={!report || loading}>
            <Printer className="mr-2 h-4 w-4" />{report?.provisionalMidtermReady ? "Print Midterm Draft" : "Print Draft"}
          </Button>
          {report && !loading && <Link
            href={`/app/${encodeURIComponent(tenantSlug)}/reports/student/${encodeURIComponent(id)}/parent-summary?academicTermId=${encodeURIComponent(report.academicTermId)}&source=${pathname.includes("/teacher/") ? "teacher" : "admin"}`}
            target="_blank" rel="noopener noreferrer"
            className="inline-flex h-8 items-center gap-2 rounded-lg bg-sky-800 px-3 text-sm font-medium text-white hover:bg-sky-700">
            <Printer className="h-4 w-4" /> Print Parent Report (A4)
          </Link>}
        </div>
      </header>
      {loading && <p role="status" className="rounded-lg border p-4">Loading assessment scores…</p>}
      {error && <div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-4 text-red-800">{error}</div>}
      {report && !loading && <>
        <section className="rounded-xl border p-4 print:hidden" aria-label="A4 report card">
          <h2 className="font-semibold">A4 Report Card</h2>
          <div className="mt-2 flex flex-wrap gap-4 text-sm underline">
            <a href={pdfUrl} target="_blank" rel="noopener noreferrer">Preview or print A4 PDF</a>
            <a href={`${pdfUrl}&download`}>Download student PDF</a>
            {!pathname.includes("/teacher/") && <a href={classPdfUrl} target="_blank" rel="noopener noreferrer">Generate class PDF</a>}
          </div>
          {report.canEditComment && <div className="mt-4">
            <label htmlFor="report-teacher-comment" className="block text-sm font-medium">Class Teacher’s Comment / Observation</label>
            <textarea id="report-teacher-comment" className="my-2 block w-full rounded-md border p-2" rows={3}
              maxLength={1200} value={comment} onChange={event => setComment(event.target.value)} />
            <details className="my-3">
              <summary className="cursor-pointer text-sm">Attendance and domain ratings</summary>
              {report.canConfigureGradeScale && <div className="mt-2 rounded border p-2 text-sm">
                <label htmlFor="report-term-end">This term ends (school-wide report date)</label>
                <div className="flex flex-wrap gap-2"><input id="report-term-end" type="date" className="rounded border p-1" value={closingDate} onChange={event=>setClosingDate(event.target.value)} />
                  <Button type="button" variant="outline" disabled={saving || !closingDate} onClick={() => void saveClosingDate()}>Save term ending</Button></div>
                <p className="text-xs text-muted-foreground">Applies to reports for all classes; does not change the academic schedule or deadlines.</p>
              </div>}
              <div className="mt-2 grid gap-2 sm:grid-cols-3">
                {(Object.keys(attendanceKeys) as (keyof typeof attendanceKeys)[]).map(key=><label key={key} className="text-sm">{attendanceKeys[key]}
                  <input type="number" min={0} max={366} className="block w-full rounded border p-1" value={attendance[key]}
                    onChange={event=>setAttendance(previous=>({...previous,[key]:event.target.value}))} /></label>)}
                {ratingKeys.map(key=><label key={key} className="text-sm">{key}
                  <select className="block w-full rounded border p-1" value={ratings[key] ?? 0}
                    onChange={event=>setRatings(previous=>({...previous,[key]:Number(event.target.value)}))}>
                    <option value={0}>Not recorded</option><option>1</option><option>2</option><option>3</option><option>4</option><option>5</option>
                  </select></label>)}
              </div>
            </details>
            <Button variant="outline" onClick={() => void saveComment()} disabled={saving}>Save teacher comment and details</Button>
          </div>}
          {report.canEditPrincipalComment && <div className="mt-4">
            <label htmlFor="report-principal-comment" className="block text-sm font-medium">Principal’s Comment / Observation</label>
            <textarea id="report-principal-comment" className="my-2 block w-full rounded-md border p-2" rows={3}
              maxLength={1200} value={principalComment} onChange={event => setPrincipalComment(event.target.value)} />
            <Button variant="outline" onClick={() => void savePrincipalComment()} disabled={saving}>Save principal comment</Button>
          </div>}
          {report.canConfigureGradeScale && <details className="mt-3">
            <summary className="cursor-pointer text-sm">Configure school-wide grade key for this term</summary>
            <p className="mt-2 text-xs text-muted-foreground">Changes apply to every class in this term. Check the school-approved cutoffs before saving.</p>
            <label className="mt-2 block text-sm" htmlFor="report-grade-key">One band per line: minimum percentage, grade, interpretation</label>
            <textarea id="report-grade-key" className="my-2 block w-full rounded border p-2" rows={5}
              value={gradeText} onChange={event=>setGradeText(event.target.value)} />
            <Button variant="outline" onClick={() => void saveGrades()} disabled={saving}>Save term grade key</Button>
          </details>}
        </section>
        <section className="rounded-xl border bg-card p-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Provisional midterm report — internal draft, not an official report</p>
              <h2 className="mt-2 text-xl font-semibold">{report.studentName}</h2>
              <p className="text-sm">{report.admissionNumber} · {report.className} · {report.status}</p>
              <p className="mt-1 text-sm text-muted-foreground">{report.sessionName} · {report.academicTermName}</p>
              <p className="text-sm">This term ends: {report.termEnds ?? "Not configured"}</p>
            </div>
            <div className="print:hidden">
              <label className="block text-xs font-medium" htmlFor="report-term">Academic term</label>
              <select id="report-term" className="mt-1 rounded-md border bg-background p-2 text-sm"
                value={report.academicTermId} onChange={event => { setLoading(true); setError(null); setTermId(event.target.value); }}>
                {report.terms.map(term => <option key={term.id} value={term.id}>{term.name}</option>)}
              </select>
            </div>
          </div>
          <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ["Subjects", report.totalSubjects],
              ["Marks entered", report.totalRecordedMarks],
              ["Missing marks", report.totalMissingMarks],
              ["Subjects with all saved marks", `${report.subjectsWithMarksComplete}/${report.totalSubjects}`],
            ].map(([title, value]) => <div key={title} className="rounded-lg bg-muted/50 p-3">
              <p className="text-xs text-muted-foreground">{title}</p>
              <p className="mt-1 text-lg font-bold">{value}</p>
            </div>)}
          </div>
        </section>
        <section className={`rounded-lg border p-4 text-sm print:hidden ${report.provisionalMidtermReady
          ? "border-green-300 bg-green-50 text-green-950"
          : "border-amber-300 bg-amber-50 text-amber-950"}`}>
          <div className="flex items-center gap-2 font-semibold">
            {report.provisionalMidtermReady
              ? "First-half (midterm) draft: all configured marks recorded"
              : <><AlertTriangle className="h-4 w-4" />First-half assessment needs review</>}
          </div>
          <p className="mt-1">Default term breakdown: first-half assessment {report.firstHalfWeight}% +
            second-half assessment {report.secondHalfWeight}% + final exam {report.finalExamWeight}%.
            The final exam may be entered out of 100 and weighted to 60%.</p>
          <p className="mt-1">{report.subjectsAtFirstHalfWeight} of {report.totalSubjects} offered subjects currently have
            exactly {report.firstHalfWeight}% of assessment weight configured.</p>
          {report.provisionalMidtermReady && <p className="mt-2">This student’s first-half assessment marks are complete
            under the default 20% checkpoint. You may print a midterm draft.</p>}
          {report.problems.length > 0 && <ul className="mt-2 list-disc space-y-1 pl-5">{report.problems.map(item => <li key={item}>{item}</li>)}</ul>}
          <p className="mt-2 text-xs">This checkpoint is provisional: individual assessments are not yet formally
            labelled Midterm or Final. An approved report and guardian publication remain unavailable.</p>
        </section>
        {report.parallelGroups.length > 0 && <section className="rounded-lg border p-4 print:hidden">
          <h3 className="font-semibold">Timetable groups and legacy choices</h3>
          <p className="mt-1 text-sm text-muted-foreground">Timetable groups do not limit individual subjects. Manage each subject independently; existing marks are not altered.</p>
          {report.parallelGroups.map(group => <div key={group.groupId} className="mt-3 flex flex-wrap items-center gap-3 border-t pt-3">
            <span className="min-w-44 text-sm font-medium">{group.groupName}</span>
            <select className="rounded-md border bg-background p-2 text-sm" aria-label={`Subject choice for ${group.groupName}`}
              disabled
              value={choices[group.groupId] ?? ""}
              onChange={event => setChoices(previous => ({ ...previous, [group.groupId]: event.target.value }))}>
              <option value="">Not yet confirmed</option>
              {group.options.map(option => <option key={option.subjectId} value={option.subjectId}>{option.subjectName}</option>)}
            </select>
            {report.canManageSubjectChoices && <Button size="sm" variant="outline" disabled={saving}
              onClick={saveChoice}>Manage individual subjects</Button>}
            {!group.selectedSubjectId && <span className="text-xs text-amber-700">Needs confirmation</span>}
          </div>)}
        </section>}
        {report.unmatchedRecordedSubjects.length > 0 &&
          <section className="rounded-lg border border-amber-300 p-4 print:hidden">
            <h3 className="font-semibold">Saved marks requiring subject-offering review</h3>
            <p className="mt-1 text-sm text-muted-foreground">These marks are preserved but are not included in the confirmed class subjects.</p>
            {report.unmatchedRecordedSubjects.map(subject =>
              <div key={subject.subjectId} className="mt-3 border-t pt-2 text-sm">
                <p className="font-medium">{subject.subjectName}</p>
                {subject.marks.map(mark => <div key={mark.assessmentId} className="flex items-center justify-between gap-2 py-1">
                  <span>{mark.title}: {scoreText(mark.rawScore, mark.maximumScore)} ({mark.weightPercentage}% weight)</span>
                  {report.canCorrectScores && <Button size="xs" variant="destructive" disabled={saving}
                    onClick={() => void correctMark(mark.assessmentId, "void")}>Remove incorrect mark</Button>}
                </div>)}
              </div>)}
          </section>}
        {report.voidedMarks?.length > 0 && <section className="rounded-lg border p-4 print:hidden">
          <h3 className="font-semibold">Removed marks — recoverable audit history</h3>
          {report.voidedMarks.map(mark => <div key={mark.academicAssessmentId} className="mt-2 flex flex-wrap items-center gap-3 border-t pt-2 text-sm">
            <span className="flex-1">{mark.subjectName} · {mark.assessmentTitle} · {mark.rawScore} marks · {mark.voidReason ?? "No reason recorded"}</span>
            {report.canCorrectScores && <Button size="xs" variant="outline" disabled={saving}
              onClick={() => void correctMark(mark.academicAssessmentId, "restore")}>Restore mark</Button>}
          </div>)}
        </section>}
        <section className="rounded-lg border p-4" aria-label="Final report calculation">
          <h3 className="font-semibold">Recorded report calculation</h3>
          <p className="mt-1 text-xs text-muted-foreground">A subject with any recorded score counts out of 100. Missing scores add no marks; results marked provisional may change when marks are entered.</p>
          {(report.historyUnconfirmed || report.hasUnresolvedElectives || report.unmatchedRecordedSubjects.length > 0 || report.subjects.some(subject => recordedSubjectResult(subject.assessments).invalid)) &&
            <div className="mt-2 rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950" role="status">
              <p className="font-semibold">Report totals and overall grade need review</p>
              <ul className="list-disc pl-5">
                {report.historyUnconfirmed && <li>Historical subject membership could not be confirmed.</li>}
                {report.hasUnresolvedElectives && <li>One or more individual subject choices need confirmation.</li>}
                {report.unmatchedRecordedSubjects.length > 0 && <li>Saved marks need subject-offering review. They have not been deleted.</li>}
                {report.subjects.some(subject => recordedSubjectResult(subject.assessments).invalid) && <li>One or more subjects have invalid marks or assessment weights.</li>}
              </ul>
            </div>}
          {report.historyUnconfirmed ? <p className="mt-2 text-sm">Historical subject membership is unavailable for this period.</p> : <div className="mt-2 overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr><th>Subject</th><th>CA</th><th>Exam</th><th>Total (100)</th><th>Grade</th></tr></thead>
            <tbody>{report.subjects.map(subject => {
              const result = recordedSubjectResult(subject.assessments);
              const percent = result.percent;
              const grade = percent === null ? null : [...(report.gradeBands ?? [])].sort((a,b)=>b.minimum-a.minimum).find(b=>percent >= b.minimum)?.grade;
              const fmt = (n:number | null) => n == null ? "—" : new Intl.NumberFormat("en",{maximumFractionDigits:2}).format(n);
              return <tr key={subject.subjectId}><td>{subject.subjectName}</td><td>{fmt(result.ca)}</td><td>{fmt(result.exam)}</td><td>{result.invalid ? "Review marks" : fmt(result.total)}</td><td>{grade ? `${grade}${result.partial ? "*" : ""}` : "—"}</td></tr>;
            })}</tbody></table></div>}
        </section>
        <section className="break-inside-avoid rounded-lg border p-4 print:border-black print:p-2">
          <h3 className="font-semibold">Provisional midterm performance</h3>
          <p className="mt-1 text-xs text-muted-foreground">Projected grades require all configured first-half marks. A missing score is never zero.</p>
          <div className="mt-3 overflow-x-auto"><table className="w-full border-collapse text-xs sm:text-sm">
            <thead><tr className="border-b text-left">
              <th className="py-2 pr-2">Subject</th><th className="py-2 pr-2">CA /20</th>
              <th className="py-2 pr-2">Projected</th><th className="py-2 pr-2">Grade</th>
              <th className="py-2 pr-2">Class avg</th><th className="py-2">Comparison</th>
            </tr></thead>
            <tbody>{report.subjects.map(subject => <tr key={subject.subjectId} className="border-b">
              <td className="py-2 pr-2">{subject.subjectName}</td>
              <td className="py-2 pr-2">{subject.marksComplete ? subject.totalWeightedScore : "Incomplete"}</td>
              <td className="py-2 pr-2">{subject.projectedPercentage === null ? "—" : `${subject.projectedPercentage}%`}</td>
              <td className="py-2 pr-2">{subject.projectedGrade ?? "—"}</td>
              <td className="py-2 pr-2">{subject.classAverage === null ? "—" : `${subject.classAverage}% (n=${subject.classAverageCount})`}</td>
              <td className="py-2">{subject.differenceFromClassAverage === null ? "—" :
                `${Math.abs(subject.differenceFromClassAverage)} points ${subject.differenceFromClassAverage < 0 ? "below" : "above"} average`}</td>
            </tr>)}</tbody>
          </table></div>
          <p className="mt-3 text-sm font-semibold">Overall projection: {report.overallProjection === null
            ? "Incomplete" : `${report.overallProjection}% (${report.overallProjectedGrade})`}</p>
          <p className="mt-1 text-sm">Comparable class overall average: {report.classOverallAverage === null
            ? "Not available yet" : `${report.classOverallAverage}% (n=${report.classOverallCount})`}
            {report.overallDifferenceFromClass !== null &&
              ` · ${Math.abs(report.overallDifferenceFromClass)} points ${report.overallDifferenceFromClass < 0 ? "below" : "above"} average`}</p>
          <p className="mt-1 text-xs text-muted-foreground">Projection is based only on first-half assessment performance; it is not a final examination score. Overall comparisons include only students on the same confirmed subject track with complete first-half marks.</p>
          <div className="mt-3 space-y-2">
            {report.subjects.filter(s => s.projectedPercentage !== null && s.classAverage !== null).map(subject =>
              <div key={subject.subjectId} className="break-inside-avoid text-xs">
                <p>{subject.subjectName} — student {subject.projectedPercentage}% · class {subject.classAverage}%</p>
                <div className="mt-1 h-2 w-full bg-muted print:border">
                  <div className="h-2 bg-slate-700 print:bg-black" style={{ width: `${Math.max(0, Math.min(100, subject.projectedPercentage ?? 0))}%` }} />
                </div>
              </div>)}
          </div>
        </section>
        {report.subjects.some(subject => subject.projectedGrade === "D" || subject.projectedGrade === "F") &&
          <section className="break-inside-avoid rounded-lg border p-4 print:p-2">
            <h3 className="font-semibold">Parent / guardian action</h3>
            {report.subjects.filter(s => s.projectedGrade === "D" || s.projectedGrade === "F").map(subject =>
              <p className="mt-2 text-sm" key={subject.subjectId}><strong>{subject.subjectName}:</strong> {subject.advice}</p>)}
          </section>}
        {report.subjects.length === 0 && <p className="rounded-lg border p-5">No offered subjects found for this enrollment. Verify the class subject setup.</p>}
        <section className="space-y-4">
          {report.subjects.map(subject => <article key={subject.subjectId} className="break-inside-avoid rounded-xl border bg-card p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div><h3 className="font-semibold">{subject.subjectName}</h3>
                <p className="mt-1 text-xs text-muted-foreground">{subject.recordedScores} recorded · {subject.missingScores} missing · configured weight {subject.configuredWeight}%</p>
              </div>
              <span className={`rounded-full px-3 py-1 text-xs font-medium ${subject.marksComplete ? "bg-green-100 text-green-800" : "bg-amber-100 text-amber-900"}`}>
                {subject.marksComplete ? "All configured marks entered" : "Needs attention"}
              </span>
            </div>
            <div className="mt-4 space-y-2">
              {subject.assessments.length ? subject.assessments.map(mark => <div key={mark.assessmentId} className="grid grid-cols-[1fr_auto] gap-3 border-t py-2 text-sm sm:grid-cols-[2fr_1fr_1fr]">
                <div><span className="font-medium">{mark.title}</span> <span className="text-xs text-muted-foreground">({mark.type}, weight {mark.weightPercentage}%)</span></div>
                <div className="text-right sm:text-left">{scoreText(mark.rawScore, mark.maximumScore)}</div>
                <div className="text-right text-muted-foreground sm:text-left">{mark.weightedContribution === null ? "—" : `${mark.weightedContribution}% weighted`}</div>
              </div>) : <p className="text-sm text-amber-800">No assessment has been set up for this subject.</p>}
            </div>
            <p className="mt-3 border-t pt-3 text-sm font-semibold">Recorded weighted total: {subject.totalWeightedScore}% (term-to-date only)</p>
            {subject.projectedPercentage !== null && <p className="mt-1 text-sm">Projected midterm: {subject.projectedPercentage}% · Grade {subject.projectedGrade} · {subject.advice}</p>}
            {report.canCorrectScores && subject.assessments.some(mark => mark.rawScore !== null) &&
              <div className="mt-2 flex flex-wrap gap-2 print:hidden">{subject.assessments.filter(mark => mark.rawScore !== null).map(mark =>
                <Button key={mark.assessmentId} size="xs" variant="destructive" disabled={saving}
                  onClick={() => void correctMark(mark.assessmentId, "void")}>Remove {mark.title} score</Button>)}</div>}
          </article>)}
        </section>
        <footer className="border-t pt-4 text-xs text-muted-foreground">
          Internal assessment draft. Not approved, certified, or released to a parent or guardian. Missing scores are not saved as zero.
        </footer>
      </>}
    </main>
  );
}
