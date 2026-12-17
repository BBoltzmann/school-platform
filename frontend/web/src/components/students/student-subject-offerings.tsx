"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";

type Selection = "Include" | "Exclude" | "Inherit";
type Subject = { id: string; name: string; inherited: boolean; selection: Selection; revision: string | null; offered: boolean; takes: boolean | null; isParallel: boolean; hasMarks: boolean; isActive: boolean };
type Offerings = {
  enrollmentId: string; termId: string; editable: boolean;
  enrollments: { id: string; className: string; sessionName: string }[];
  terms: { id: string; name: string }[];
  subjects: Subject[];
  history: { id: string; subjectId: string; selection: Selection; reason: string; createdAtUtc: string; actorId: string }[];
};

export function StudentSubjectOfferings({ studentId, studentName }: { studentId: string; studentName: string }) {
  const endpoint = `/api/students/${encodeURIComponent(studentId)}/subject-offerings`;
  const [data, setData] = useState<Offerings | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function read(enrollmentId?: string, termId?: string) {
    const query = new URLSearchParams();
    if (enrollmentId) query.set("enrollmentId", enrollmentId);
    if (termId) query.set("termId", termId);
    const response = await fetch(`${endpoint}?${query}`);
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? "Unable to load subject offerings.");
    setData(result);
  }

  async function run(task: () => Promise<void>) {
    setBusy(true); setMessage("");
    try { await task(); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Unable to complete the request."); }
    finally { setBusy(false); }
  }

  function change(subject: Subject, selection: Selection) {
    if (!data || !data.editable || busy) return;
    const reason = window.prompt(`Change ${subject.name} for ${studentName}. Enter a reason:`)?.trim();
    if (!reason) return;
    const acknowledgeMarks = selection !== "Include" && subject.hasMarks;
    if (acknowledgeMarks && !window.confirm(`Existing marks in ${subject.name} will be kept. Continue changing this offering for ${studentName}?`)) return;
    void run(async () => {
      const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        enrollmentId: data.enrollmentId, academicTermId: data.termId, subjectId: subject.id,
        selection, expectedRevision: subject.revision, reason, acknowledgeMarks,
      }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Unable to save subject offering.");
      await read(data.enrollmentId, data.termId);
      setMessage("Subject offering updated.");
    });
  }

  return <section id="subject-offerings" className="scroll-mt-24 space-y-4 rounded-xl border bg-card p-5">
    <h2 className="text-lg font-semibold">Subject Offerings</h2>
    <p className="text-sm text-muted-foreground">Review class defaults and make term-specific changes for {studentName}. Existing marks are not deleted.</p>
    {!data ? <Button disabled={busy} onClick={() => void run(() => read())}>Load subject offerings</Button> : <>
      <div className="flex flex-wrap gap-4">
        <label className="text-sm">Placement<select className="ml-2 rounded border bg-background p-2" value={data.enrollmentId} disabled={busy}
          onChange={event => { const id = event.target.value; void run(() => read(id)); }}>{data.enrollments.map(item => <option key={item.id} value={item.id}>{item.className} — {item.sessionName}</option>)}</select></label>
        <label className="text-sm">Academic term<select className="ml-2 rounded border bg-background p-2" value={data.termId} disabled={busy}
          onChange={event => { const id = event.target.value; void run(() => read(data.enrollmentId, id)); }}>{data.terms.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <Button variant="outline" disabled={busy} onClick={() => void run(() => read(data.enrollmentId, data.termId))}>Refresh</Button>
      </div>
      {!data.editable && <p className="text-sm">This placement or term is read-only.</p>}
      <ul className="divide-y">{data.subjects.map(subject => <li key={subject.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
        <div><p className="text-sm font-medium">{subject.name}</p><p className="text-xs text-muted-foreground">{subject.isActive ? "Active" : "Inactive"} · {subject.inherited ? "Class offers this subject" : "Not a class default"} · <span>{subject.isParallel ? subject.takes === null ? "Student selection unconfirmed — review required" : subject.takes ? "Student takes this subject" : "Student does not take this subject" : subject.selection === "Include" ? "Individual addition" : subject.selection === "Exclude" ? "Individually removed" : subject.inherited ? "Class default" : "Not offered"}</span>{subject.hasMarks && " · marks on file"}{!subject.isActive && " · reactivate in school subjects before adding"}</p></div>
        {data.editable && <div className="flex flex-wrap gap-2">
          {subject.takes !== true && subject.isActive && <Button variant="outline" size="sm" disabled={busy} onClick={() => change(subject, "Include")}>Add</Button>}
          {subject.takes !== false && <Button variant="outline" size="sm" disabled={busy} onClick={() => change(subject, "Exclude")}>Remove</Button>}
          {subject.selection !== "Inherit" && <Button variant="ghost" size="sm" disabled={busy} onClick={() => change(subject, "Inherit")}>{subject.isParallel ? "Use legacy choice" : "Use class default"}</Button>}
        </div>}
      </li>)}</ul>
      <details><summary className="cursor-pointer text-sm font-medium">Change history ({data.history.length})</summary><ul className="mt-2 space-y-2 text-sm">{data.history.map(entry => <li key={entry.id}>
        {data.subjects.find(s => s.id === entry.subjectId)?.name ?? entry.subjectId} · {entry.selection} · {entry.reason} <span className="text-xs text-muted-foreground">— {new Date(entry.createdAtUtc).toLocaleString()} · User {entry.actorId}</span>
      </li>)}</ul></details>
    </>}
    {message && <p role="status" className="text-sm">{message}</p>}
  </section>;
}
