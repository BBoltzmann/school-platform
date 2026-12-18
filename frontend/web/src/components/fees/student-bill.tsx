"use client";
import { useState } from "react";

type Preview = {revision:string;bill:{studentName:string;termName:string;totalCharges:number;appliedPayments:number;discounts:number;debitAdjustments:number;creditAdjustments:number;outstandingBalance:number;creditBalance:number;lines:{description:string;amount:number}[]}};
const money = new Intl.NumberFormat("en-NG",{style:"currency",currency:"NGN"});
export function StudentBill({studentId,termId,canIssue}:{studentId:string;termId:string;canIssue:boolean}) {
  const [preview,setPreview]=useState<Preview|null>(null);
  const [issued,setIssued]=useState<{billId:string;reference:string}|null>(null);
  const [history,setHistory]=useState<{billId:string;reference:string;issuedAt:string;outstandingBalance:number}[]|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const path=`/api/fees/students/${encodeURIComponent(studentId)}/bills`;
  async function run(confirm:boolean) {
    setBusy(true); setError("");
    try {
      const response=confirm && preview ? await fetch(path,{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({academicTermId:termId,revision:preview.revision})}) : await fetch(`${path}?academicTermId=${encodeURIComponent(termId)}`);
      const result=await response.json();
      if(!response.ok) throw new Error(result.error ?? "Unable to load the student bill.");
      if(confirm) setIssued(result); else {setPreview(result);setIssued(null);}
    } catch(e) {setError(e instanceof Error ? e.message : "Unable to load the student bill.");}
    finally {setBusy(false);}
  }
  async function loadHistory() {
    setBusy(true); setError("");
    try {
      const response = await fetch(`${path}?academicTermId=${encodeURIComponent(termId)}&history`);
      if (!response.ok) throw new Error("Unable to load issued bills.");
      setHistory(await response.json());
    } catch(e) {setError(e instanceof Error ? e.message : "Unable to load issued bills.");}
    finally {setBusy(false);}
  }
  return <section className="space-y-2 rounded-xl border p-4" aria-label="Student bill">
    <h2 className="font-semibold">Student bill</h2>
    <button type="button" className="underline" disabled={busy} onClick={()=>void run(false)}>Preview bill</button>
    <button type="button" className="ml-4 underline" disabled={busy} onClick={()=>void loadHistory()}>View issued bills</button>
    {history && <ul className="space-y-1 text-sm">{history.length===0 && <li>No bills issued for this term.</li>}
      {history.map(entry=><li className="break-words" key={entry.billId}>
        <a className="underline" href={`${path}?billId=${entry.billId}`} target="_blank" rel="noopener noreferrer">{entry.reference}</a>
        {` · ${entry.issuedAt.slice(0,10)} · ${money.format(entry.outstandingBalance)}`}
      </li>)}
    </ul>}
    {error && <p role="alert">{error}</p>}
    {preview && <div className="space-y-2 text-sm">
      <p>{preview.bill.studentName} · {preview.bill.termName}</p>
      <ul>{preview.bill.lines.map((line,index)=><li key={index}>{line.description}: {money.format(line.amount)}</li>)}</ul>
      <p>Current-term charges: {money.format(preview.bill.totalCharges)} · Discounts: {money.format(preview.bill.discounts)}</p>
      <p>Debit adjustments (including carried balances): {money.format(preview.bill.debitAdjustments)} · Credit adjustments: {money.format(preview.bill.creditAdjustments)}</p>
      <p>Net bill before payments: {money.format(preview.bill.totalCharges - preview.bill.discounts + preview.bill.debitAdjustments - preview.bill.creditAdjustments)}</p>
      <p>Payments applied: {money.format(preview.bill.appliedPayments)} · Outstanding: {money.format(preview.bill.outstandingBalance)} · Credit: {money.format(preview.bill.creditBalance)}</p>
      {canIssue && !issued && <button type="button" className="underline" disabled={busy} onClick={()=>void run(true)}>Confirm bill</button>}
    </div>}
    {issued && <p className="flex flex-wrap gap-3 text-sm"><span>{issued.reference}</span>
      <a className="underline" href={`${path}?billId=${issued.billId}`} target="_blank" rel="noopener noreferrer">Open or print bill</a>
      <a className="underline" href={`${path}?billId=${issued.billId}&download`}>Download bill</a></p>}
  </section>;
}
