"use client";

import { useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";

type Entry = { id: string; date: string; direction: string; category: string; description: string; amount: number; reference: string | null; voidedAtUtc: string | null };
type Statement = { feeIncome: number; otherIncome: number; expenditure: number; totalIncome: number; netCash: number; entryCount: number; entries: Entry[] };
const money = new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN" });
const field = "w-full rounded-md border bg-background px-3 py-2";

export function SchoolCashWorkspace({ canConfigure, today }: { canConfigure: boolean; today: string }) {
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const [statement, setStatement] = useState<Statement | null>(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef<{ body: string; key: string } | null>(null);
  const lock = useRef(false);

  async function load() {
    const response = await fetch(`/api/finance/cash?${new URLSearchParams({ from, to })}`);
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? "Unable to load the cash statement.");
    setStatement(result);
  }

  async function run(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setNotice("");
    try { await action(); }
    catch (error) { setNotice(error instanceof Error ? error.message : "The request could not be completed."); }
    finally { lock.current = false; setBusy(false); }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const payload = Object.fromEntries(values);
    const amount = Number(payload.amount);
    if (!window.confirm(`Record ${String(payload.direction).toLowerCase()} of ${money.format(amount)} for ${payload.description}?`)) return;
    await run(async () => {
      const body = JSON.stringify(payload);
      if (pending.current?.body !== body) pending.current = { body, key: crypto.randomUUID() };
      const response = await fetch("/api/finance/cash", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, amount, requestId: pending.current.key }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Unable to record the transaction.");
      pending.current = null;
      form.reset();
      setStatement(null);
      setNotice("Transaction saved. Refresh the statement to see updated totals.");
    });
  }

  return <section className="space-y-4 rounded-xl border bg-card p-5">
    <div><h2 className="text-lg font-semibold">Income & Expenditure</h2>
      <p className="text-sm text-muted-foreground">Cash basis, in naira. Fee receipts are included automatically by UTC receipt date; do not enter them again. Record other income and interest received, and expenses such as payroll, utilities or interest paid. Net cash is income less expenditure, not accrual profit or a bank balance.</p></div>
    <form className="flex flex-wrap items-end gap-3" onSubmit={event => { event.preventDefault(); void run(load); }}>
      <label className="text-sm">From (UTC)<input className={field} type="date" required value={from} disabled={busy} onChange={event => { setFrom(event.target.value); setStatement(null); }} /></label>
      <label className="text-sm">To (UTC)<input className={field} type="date" required min={from} value={to} disabled={busy} onChange={event => { setTo(event.target.value); setStatement(null); }} /></label>
      <Button type="submit" disabled={busy}>{busy ? "Working…" : "View cash statement"}</Button>
    </form>
    {canConfigure && <details className="rounded-lg border p-3"><summary className="cursor-pointer font-medium">Record non-fee income or expenditure</summary>
      <form onSubmit={save} className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="text-sm">Type<select className={field} name="direction"><option>Expense</option><option>Income</option></select></label>
        <label className="text-sm">Transaction date<input className={field} name="date" type="date" defaultValue={today} max={today} required /></label>
        <label className="text-sm">Category<input className={field} name="category" placeholder="e.g. Payroll, Donations, Interest received" maxLength={80} required /></label>
        <label className="text-sm">Amount (₦)<input className={field} name="amount" type="number" min="0.01" step="0.01" required /></label>
        <label className="text-sm">Description<input className={field} name="description" maxLength={250} required /></label>
        <label className="text-sm">Receipt or voucher reference<input className={field} name="reference" maxLength={150} /></label>
        <Button type="submit" disabled={busy}>Record transaction</Button>
      </form></details>}
    {notice && <p role="status" className="text-sm">{notice}</p>}
    {statement && <>
      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">{([
        ["Fee receipts", statement.feeIncome], ["Other income", statement.otherIncome], ["Total income", statement.totalIncome],
        ["Expenditure", statement.expenditure], ["Net cash surplus / deficit", statement.netCash],
      ] as const).map(([label, value]) => <div key={label} className="rounded-lg border p-3"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-1 font-semibold">{money.format(value)}</dd></div>)}</dl>
      <p className="text-sm text-muted-foreground">Non-fee ledger · {statement.entryCount} entries. Voided entries remain visible but are excluded from totals.</p>
      {statement.entryCount > 200 && <p className="text-sm">Only the latest 200 entries are shown. Narrow the date range to view older entries; totals include the entire range.</p>}
      {statement.entries.length > 0 && <div className="overflow-x-auto"><table className="w-full text-left text-sm">
        <thead><tr>{["Date", "Type", "Category", "Description / reference", "Amount", "Status"].map(label => <th key={label} className="p-2" scope="col">{label}</th>)}</tr></thead>
        <tbody>{statement.entries.map(entry => <tr key={entry.id} className="border-t">
          <td className="p-2">{entry.date}</td><td className="p-2">{entry.direction}</td><td className="p-2">{entry.category}</td><td className="p-2">{entry.description}{entry.reference && ` · ${entry.reference}`}</td><td className="p-2">{money.format(entry.amount)}</td>
          <td className="p-2">{entry.voidedAtUtc ? "Voided" : canConfigure ? <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => {
            const reason = window.prompt(`Void ${entry.description} (${money.format(entry.amount)})? Enter a correction reason.`)?.trim();
            if (!reason) return;
            void run(async () => {
              const response = await fetch(`/api/finance/cash/${entry.id}/void`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason }) });
              if (!response.ok) throw new Error((await response.json()).error ?? "Unable to void this transaction.");
              setStatement(null); await load(); setNotice("Transaction voided; the original entry was retained.");
            });
          }}>Void</Button> : "Recorded"}</td>
        </tr>)}</tbody></table></div>}
    </>}
  </section>;
}
