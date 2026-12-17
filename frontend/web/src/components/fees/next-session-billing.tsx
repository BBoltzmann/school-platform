"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { FeesSetup } from "@/types/fees";

const field = "mt-1 w-full rounded-md border bg-background p-2";
const money = new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN" });
type Preview = { eligible: number; existing: number; newCharges: number; newTuition: number };
type Carry = { debitStudents: number; debitAmount: number; creditStudents: number; creditAmount: number };

export function NextSessionBilling({ setup }: { setup: FeesSetup }) {
  const sessions = setup.academicSessions ?? [];
  const [sourceSession, setSourceSession] = useState(setup.currentSession?.id ?? "");
  const [sourceTerm, setSourceTerm] = useState("");
  const [targetSession, setTargetSession] = useState(sessions[0]?.id ?? "");
  const [targetTerm, setTargetTerm] = useState("");
  const [classGroupId, setClass] = useState("");
  const [feeItemId, setItem] = useState("");
  const [amount, setAmount] = useState("");
  const [tuition, setTuition] = useState<Preview | null>(null);
  const [carry, setCarry] = useState<Carry | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const terms = (session: string) => sessions.find(item => item.id === session)?.terms ?? [];
  const samePeriod = sourceSession === targetSession && (!sourceTerm || sourceTerm === targetTerm);
  async function post(path: string, request: object) {
    const response = await fetch(`/api/fees/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? "The request could not be completed. Refresh the preview before retrying.");
    return result;
  }
  async function run(task: () => Promise<void>) {
    setBusy(true); setMessage("");
    try { await task(); } catch (error) { setMessage(error instanceof Error ? error.message : "The request failed."); }
    finally { setBusy(false); }
  }
  function generate(confirm: boolean) {
    if (confirm && !window.confirm("Save the class tuition rate and generate outstanding tuition charges for eligible students?")) return;
    void run(async () => {
      const result = await post("class-tuition", { academicTermId: targetTerm, classGroupId, feeItemId, amount: Number(amount), confirm });
      setTuition(confirm ? null : result);
      if (confirm) setMessage(`Class tuition saved. ${result.newCharges} new charge(s) generated; ${result.existing} existing or cancelled item(s) left unchanged.`);
    });
  }
  function transfer(confirm: boolean) {
    if (confirm && !window.confirm("Transfer outstanding balances and credits for active students? This creates linked entries in both periods.")) return;
    void run(async () => {
      const request = { sourceSessionId: sourceSession, sourceTermId: sourceTerm || null, targetSessionId: targetSession, targetTermId: targetTerm,
        idempotencyKey: `rollover:${sourceSession}:${sourceTerm}:${targetSession}:${targetTerm}` };
      const result = await post(confirm ? "carry-forward" : "carry-forward/preview", request);
      setCarry(confirm ? null : result);
      if (confirm) setMessage(`Carry-forward ${result.alreadyApplied ? "was already applied" : "completed"} for ${result.studentsProcessed} student(s).`);
    });
  }
  return <div className="space-y-5">
    <section className="rounded-xl border bg-card p-5">
      <h2 className="font-semibold">Destination period</h2>
      <p className="text-sm text-muted-foreground">Set up the destination session, term and student placements in Academics first. This tool does not promote students.</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="text-sm">Destination session<select disabled={busy} className={field} value={targetSession} onChange={e => { setTargetSession(e.target.value); setTargetTerm(""); setCarry(null); setTuition(null); }}>{sessions.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <label className="text-sm">Destination term<select disabled={busy} className={field} value={targetTerm} onChange={e => { setTargetTerm(e.target.value); setCarry(null); setTuition(null); }}><option value="">Select a term</option>{terms(targetSession).map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
      </div>
    </section>
    <section className="space-y-3 rounded-xl border bg-card p-5">
      <h2 className="font-semibold">1. Set default class tuition and generate charges</h2>
      <p className="text-sm text-muted-foreground">Set one rate for the entire class in the selected term. Existing or cancelled charges for the selected fee item are not recreated.</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="text-sm">Class<select aria-label="Class" disabled={busy} className={field} value={classGroupId} onChange={e => { setClass(e.target.value); setTuition(null); }}><option value="">Select a class</option>{setup.classes.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label className="text-sm">Tuition fee item<select disabled={busy} className={field} value={feeItemId} onChange={e => { setItem(e.target.value); setTuition(null); }}><option value="">Select a fee item</option>{setup.feeItems.map(i => <option key={i.id} value={i.id}>{i.name}</option>)}</select></label>
        <label className="text-sm">Tuition per student (₦)<input disabled={busy} className={field} type="number" min="0.01" step="0.01" value={amount} onChange={e => { setAmount(e.target.value); setTuition(null); }} /></label>
      </div>
      <div className="flex flex-wrap gap-2"><Button disabled={busy || !targetTerm || !classGroupId || !feeItemId || !(Number(amount) > 0)} onClick={() => generate(false)}>Preview class tuition</Button><Button variant="outline" disabled={busy || !tuition?.eligible} onClick={() => generate(true)}>Save rate and generate charges</Button></div>
      {tuition && <p className="text-sm">{tuition.eligible} active students · {tuition.existing} already charged or cancelled · {tuition.newCharges} new charges ({money.format(tuition.newTuition)})</p>}
    </section>
    <section className="space-y-3 rounded-xl border bg-card p-5">
      <h2 className="font-semibold">2. Carry balances into the new term</h2>
      <p className="text-sm text-muted-foreground">Transfer only unpaid balances and credits, not the full original bills. The transfer appears as an adjustment on the destination account and does not recreate payments.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm">Source session<select disabled={busy} className={field} value={sourceSession} onChange={e => { setSourceSession(e.target.value); setSourceTerm(""); setCarry(null); }}>{sessions.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <label className="text-sm">Source term<select disabled={busy} className={field} value={sourceTerm} onChange={e => { setSourceTerm(e.target.value); setCarry(null); }}><option value="">Whole source session</option>{terms(sourceSession).map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
      </div>
      <div className="flex flex-wrap gap-2"><Button disabled={busy || !sourceSession || !targetTerm || samePeriod} onClick={() => transfer(false)}>Preview carry-forward</Button><Button variant="outline" disabled={busy || !carry || !(carry.debitStudents || carry.creditStudents)} onClick={() => transfer(true)}>Confirm carry-forward</Button></div>
      {carry && <p className="text-sm">{carry.debitStudents} outstanding balances ({money.format(carry.debitAmount)}) · {carry.creditStudents} credits ({money.format(carry.creditAmount)})</p>}
    </section>
    {message && <p role="status" className="rounded-md border bg-card p-3 text-sm">{message}</p>}
  </div>;
}
