"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { AssessmentReadinessReport, AssessmentSetup, ChoiceGroup, ChoiceStudent } from "@/types/assessments";
import { Button } from "@/components/ui/button";

const reasonLabels: Record<string, string> = {
  missing_parallel_choices: "Missing parallel choices", missing_components: "Missing assessment components",
  missing_exam_component: "No active Exam component — verify the assessment type and configuration",
  incomplete_weight: "Weights do not total 100%", no_active_students: "No active enrolled students",
  missing_teaching_assignment: "Missing teaching assignment", conflicting_choices: "Conflicting choices or score evidence",
  parallel_group_draft: "Draft group — choices require confirmation", no_students_for_alternative: "No pupils chose this alternative",
};
type Review = { subjectId: string; confirmed: boolean; confirmConflictingScores: boolean };
const keyFor = (group: ChoiceGroup, student: ChoiceStudent) => `${group.groupId}:${student.studentId}`;

export function AssessmentReadinessWorkspace({ setup, tenantSlug }: { setup: AssessmentSetup; tenantSlug: string }) {
  const [termId, setTermId] = useState(setup.terms[0]?.id ?? "");
  const [report, setReport] = useState<AssessmentReadinessReport | null>(null);
  const [reviews, setReviews] = useState<Record<string, Review>>({});
  const [activate, setActivate] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(Boolean(setup.terms.length));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!termId) return;
    const controller = new AbortController();
    fetch(`/api/assessments/readiness/report?academicTermId=${encodeURIComponent(termId)}`, { signal: controller.signal, cache: "no-store" })
      .then(async response => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error ?? "Could not load assessment readiness.");
        if (controller.signal.aborted) return;
        setReport(data);
        const initial: Record<string, Review> = {};
        for (const group of (data as AssessmentReadinessReport).groups) for (const pupil of group.students)
          initial[keyFor(group, pupil)] = { subjectId: pupil.currentSubjectId ?? pupil.suggestedSubjectId ?? "", confirmed: false, confirmConflictingScores: false };
        setReviews(initial);
      }).catch(e => { if (!controller.signal.aborted) setError(e.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [termId, revision]);

  function reload() {
    setLoading(true); setReport(null); setReviews({}); setActivate({}); setError(""); setRevision(value => value + 1);
  }

  async function save() {
    if (!report) return;
    setSaving(true); setError(""); setNotice("");
    const groups = report.groups.map(group => ({ groupId: group.groupId, classGroupId: group.classGroupId,
      academicSessionId: group.academicSessionId, academicTermId: report.academicTermId, activate: activate[group.groupId] ?? false,
      choices: group.students.filter(pupil => reviews[keyFor(group, pupil)]?.confirmed).map(pupil => ({
        studentId: pupil.studentId, ...reviews[keyFor(group, pupil)], expectedSubjectId: pupil.currentSubjectId,
      })) })).filter(group => group.choices.length > 0 || group.activate);
    try {
      if (groups.length === 0) throw new Error("Confirm at least one reviewed choice or select a fully resolved draft to activate.");
      const response = await fetch("/api/assessments/readiness/choices", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ groups }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Choices could not be saved. Reload and review before retrying.");
      setNotice("Reviewed choices saved. Existing scores were preserved."); reload();
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to save choices."); }
    finally { setSaving(false); }
  }

  function download() {
    const blob = new Blob([JSON.stringify({ dryRun: true, generatedAt: new Date().toISOString(), report }, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob); const link = document.createElement("a"); link.href = url; link.download = "assessment-readiness-dry-run.json"; link.click(); URL.revokeObjectURL(url);
  }

  return <div className="space-y-6">
    <div><h1 className="text-2xl font-bold">Assessment readiness</h1>
      <p className="mt-2 text-sm text-muted-foreground">Review parallel-subject choices before confirming them. Suggestions never save automatically. Choices apply across the academic session; evidence includes saved marks from all its terms.</p></div>
    <label className="block">Academic term<select aria-label="Academic term" className="ml-3 rounded border p-2" value={termId} disabled={saving} onChange={e => { setTermId(e.target.value); setNotice(""); reload(); }}>
      {setup.terms.map(term => <option key={term.id} value={term.id}>{term.name}</option>)}
    </select></label>
    {loading && <p role="status">Loading readiness and score evidence…</p>}
    {error && <div role="alert" className="rounded border border-red-300 p-4">{error}<Button className="ml-3" variant="outline" onClick={reload}>Reload review</Button></div>}
    {notice && <p role="status" className="rounded border border-green-300 p-4">{notice}</p>}
    {report && <>
      <p>{report.sessionName} · {report.termName}</p>
      <Button variant="outline" onClick={download}>Download dry-run report</Button>
      <section className="space-y-3" aria-label="Assignment readiness"><h2 className="text-lg font-semibold">Class and subject readiness</h2>
        {report.assignments.filter(row => row.readiness.reasons.length > 0).map(row => <div key={`${row.classGroupId}:${row.subjectId}`} className="rounded border p-3">
          <h3 className="font-medium">{row.className} · {row.subjectName}</h3>
          <p className="text-sm">{row.readiness.activeStudents} active · {row.readiness.eligibleStudents} eligible · {row.readiness.componentCount} components · {row.readiness.configuredWeightTotal}% weight</p>
          <ul className="ml-5 list-disc text-sm">{row.readiness.reasons.map(reason => <li key={reason}>{reasonLabels[reason] ?? "Administrator review required"}</li>)}</ul>
          <div className="mt-2 flex flex-wrap gap-4 text-sm underline">
            {row.readiness.reasons.some(r => ["missing_parallel_choices", "conflicting_choices", "parallel_group_draft"].includes(r)) && <a href="#parallel-choices">Resolve student choices</a>}
            {row.readiness.reasons.some(r => ["missing_components", "incomplete_weight", "missing_exam_component"].includes(r)) && <Link href={`/app/${tenantSlug}/assessments?classGroupId=${row.classGroupId}&subjectId=${row.subjectId}&academicTermId=${termId}`}>Configure assessment components</Link>}
            {row.readiness.reasons.includes("missing_teaching_assignment") && <Link href={`/app/${tenantSlug}/academics`}>Review teaching assignments</Link>}
          </div>
        </div>)}
      </section>
      <section id="parallel-choices" className="space-y-5" aria-label="Parallel subject choices"><h2 className="text-lg font-semibold">Resolve parallel-subject choices</h2>
        {report.groups.length === 0 && <p>No parallel groups in this session.</p>}
        {report.groups.map(group => <section key={group.groupId} className="rounded-xl border p-4 space-y-4">
          <h3 className="font-semibold">{group.className} · {group.name}{group.isDraft ? " · Draft" : ""}</h3>
          <p className="text-sm">{group.sessionName} · {group.termName} · {group.assignedStudents} assigned · {group.unresolvedStudents} unresolved</p>
          {group.students.length === 0 && <p>No active enrolled students. Enrol students before activating this group.</p>}
          {group.students.map(pupil => {
            const key = keyFor(group, pupil); const review = reviews[key]; if (!review) return null;
            const conflict = pupil.evidence.some(e => e.subjectId !== review.subjectId);
            const update = (patch: Partial<Review>) => setReviews(old => ({ ...old, [key]: { ...old[key], ...patch } }));
            return <fieldset key={pupil.studentId} className="rounded border p-3 space-y-2" disabled={saving}>
              <legend className="px-1 font-medium">{pupil.studentName}</legend>
              <p className="text-sm">Recorded choice: {group.alternatives.find(a => a.subjectId === pupil.currentSubjectId)?.subjectName ?? "Unresolved"}</p>
              <p className="text-sm">{pupil.state === "suggested" ? "Suggested from existing scores — confirmation required" : pupil.state.startsWith("conflicting") ? "Conflicting evidence — administrator review required" : pupil.state === "assigned" ? "Assigned" : "Unresolved"}</p>
              <p className="text-sm text-muted-foreground">Saved-score evidence: {pupil.evidence.map(e => `${e.subjectName}: ${e.scoreCount} mark(s)`).join("; ") || "None. Select using the school’s enrolment records."}</p>
              <label className="block text-sm">Subject alternative<select aria-label={`${pupil.studentName} subject alternative`} className="ml-2 max-w-full rounded border p-2" value={review.subjectId} onChange={e => update({ subjectId: e.target.value, confirmed: false, confirmConflictingScores: false })}>
                <option value="">Select an alternative</option>{group.alternatives.map(a => <option key={a.subjectId} value={a.subjectId}>{a.subjectName}</option>)}
              </select></label>
              {conflict && <label className="block rounded bg-amber-50 p-2 text-sm text-amber-950"><input type="checkbox" checked={review.confirmConflictingScores} onChange={e => update({ confirmConflictingScores: e.target.checked, confirmed: false })} /> I have reviewed the conflicting scores in other alternatives. Preserve those scores and use this choice for future entry.</label>}
              <label className="block text-sm"><input type="checkbox" checked={review.confirmed} disabled={!review.subjectId || (conflict && !review.confirmConflictingScores)} onChange={e => update({ confirmed: e.target.checked })} /> Confirm this student’s choice</label>
            </fieldset>;
          })}
          {group.isDraft && <label className="block text-sm"><input type="checkbox" checked={activate[group.groupId] ?? false} disabled={saving} onChange={e => setActivate(old => ({ ...old, [group.groupId]: e.target.checked }))} /> Activate this group after all active students have confirmed choices</label>}
        </section>)}
      </section>
      <Button disabled={saving || loading} onClick={save}>{saving ? "Saving reviewed choices…" : "Save confirmed choices"}</Button>
    </>}
  </div>;
}
