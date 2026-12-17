"use client";
import { useState, type FormEvent } from "react";

type Entry = {change:{effectiveDate:string;withdrawn:boolean;reason:string};recordedAt:string};
export function BillingLifecycle({studentId,canEdit}:{studentId:string;canEdit:boolean}) {
  const [entries,setEntries]=useState<Entry[]|null>(null);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const path=`/api/students/${encodeURIComponent(studentId)}/billing-lifecycle`;
  async function load() {
    const response=await fetch(path);
    if (!response.ok) throw new Error("Unable to load withdrawal history.");
    const items:Entry[]=await response.json();
    setEntries(items.sort((a,b)=>b.change.effectiveDate.localeCompare(a.change.effectiveDate)));
  }
  async function run(event?:FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    const form = event ? new FormData(event.currentTarget) : null;
    if(form && !window.confirm("Record this effective date? Existing charges and receipts will not change.")) return;
    setBusy(true);setError("");
    try {
      if(form) {
        const response=await fetch(path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({
          effectiveDate:form.get("date"), withdrawn:!entries?.[0]?.change.withdrawn, reason:form.get("reason"),
        })});
        if(!response.ok) throw new Error((await response.json().catch(()=>null))?.error ?? "Unable to save the effective date.");
      }
      await load();
    } catch(e) {setError(e instanceof Error ? e.message : "Unable to update billing eligibility.");}
    finally {setBusy(false);}
  }
  const action=entries?.[0]?.change.withdrawn ? "Reinstate billing" : "Record withdrawal";
  return <section className="space-y-2 rounded-xl border p-4" aria-label="Billing withdrawal and reinstatement">
    <h2 className="font-semibold">Billing withdrawal and reinstatement</h2>
    <p className="text-sm">Effective dates control new charges. They do not change the student’s academic status or rewrite existing charges and receipts.</p>
    <button type="button" className="underline" disabled={busy} onClick={()=>void run()}>Load billing eligibility history</button>
    {error && <p role="alert">{error}</p>}
    {entries && <ul className="space-y-1 text-sm">{!entries.length && <li>No effective-dated changes recorded.</li>}
      {entries.map(({change})=><li key={change.effectiveDate}>{change.effectiveDate}: {change.withdrawn ? "Withdrawn from billing" : "Billing reinstated"} — {change.reason}</li>)}
    </ul>}
    {entries && canEdit && <form key={entries[0]?.change.effectiveDate ?? "new"} className="flex flex-wrap items-end gap-3 text-sm" onSubmit={event=>void run(event)}>
      <label>Effective date<input className="block rounded border p-1" name="date" type="date" required /></label>
      <label>Reason<input className="block rounded border p-1" name="reason" minLength={5} maxLength={500} required /></label>
      <button className="rounded border p-1" disabled={busy}>{action}</button>
    </form>}
  </section>;
}
