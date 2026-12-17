"use client";

import { StudentBill } from "./student-bill";
import {
  useEffect,
  useState,
} from "react";
import {
  ChevronDown,
  LoaderCircle,
  Plus,
  Search,
  UserRound,
} from "lucide-react";

import { Button } from "@/components/ui/button";

import type {
  FeesSetup,
} from "@/types/fees";

type Account = {
  studentId: string;
  admissionNumber: string;
  studentName: string;
  academicTermId: string;
  totalCharges: number;
  appliedPayments: number;
  outstandingBalance: number;
  creditBalance: number;
  discounts?: number;
  debitAdjustments?: number;
  creditAdjustments?: number;
  unallocatedPaymentCredit?: number;
  chargeCorrections?: { id: string; description: string; action: string; actorId: string | null; occurredAtUtc: string; reason: string | null; previousAmount: number; effectiveAmount: number }[];
  ledger?: { type: string; description: string; debit: number; credit: number; occurredAtUtc: string }[];
  discountsApplied?: { id: string; discountApplicationId: string; name: string; amount: number; isReversed: boolean; createdAtUtc?: string; reason?: string | null }[];
  charges: {
    id: string;
    feeStructureId: string | null;
    feeStructureLineId: string | null;
    feeStructureName: string | null;
    feeItemName: string;
    description: string;
    amount: number;
    amountPaid: number;
    balance: number;
    isPaid: boolean;
    isRequired: boolean | null;
  }[];
  payments: {
    id: string;
    amount: number;
    allocatedAmount: number;
    creditAmount: number;
    paymentMethod: string;
    receiptNumber: string;
    isReversed: boolean;
    createdAtUtc: string;
    reference: string | null;
    notes: string | null;
    allocations: {
      studentFeeChargeId: string;
      description: string;
      feeItemName: string;
      feeStructureName: string | null;
      chargeType: string;
      amountAllocated: number;
    }[];
  }[];
};

type OptionalComponent = {
  feeStructureId: string;
  feeStructureName: string;
  feeStructureLineId: string;
  feeItemId: string;
  feeItemName: string;
  feeItemCode: string | null;
  templateAmount: number;
  alreadyAdded: boolean;
  existingChargeId: string | null;
  existingAmount: number | null;
};

export function StudentAccountsWorkspace({
  setup,
  scopedStudentId,
  canConfigure,
}: {
  setup: FeesSetup;
  scopedStudentId?: string;
  canConfigure: boolean;
}) {
  const [
    studentId,
    setStudentId,
  ] = useState(
    scopedStudentId ?? setup.students[0]?.id ??
      ""
  );

  const [
    academicTermId,
    setAcademicTermId,
  ] = useState(
    setup.terms[0]?.id ??
      ""
  );

  const [classFilter, setClassFilter] = useState("");

  const [loadedAccount, setLoadedAccount] = useState<{ studentId: string; termId: string; data: Account } | null>(null);
  const account = loadedAccount?.studentId === studentId && loadedAccount.termId === academicTermId
    ? loadedAccount.data
    : null;

  const [loading, setLoading] =
    useState(false);

  const [error, setError] =
    useState<string | null>(
      null
    );
  const [optionalComponents, setOptionalComponents] = useState<OptionalComponent[]>([]);
  const [optionalLineId, setOptionalLineId] = useState("");
  const [optionalAmount, setOptionalAmount] = useState("");
  const [optionalSaving, setOptionalSaving] = useState(false);
  const [discountSaving, setDiscountSaving] = useState(false);
  const [optionalMessage, setOptionalMessage] = useState<string | null>(null);
  const [manualDescription, setManualDescription] = useState("");
  const [manualFeeItemId, setManualFeeItemId] = useState(setup.feeItems[0]?.id ?? "");
  const [manualAmount, setManualAmount] = useState("");
  const [discounts, setDiscounts] = useState<{ id: string; name: string; defaultAmount: number; isActive: boolean }[]>([]);
  const [studentQuery, setStudentQuery] = useState("");
  const [studentOpen, setStudentOpen] = useState(false);
  const [activeStudentIndex, setActiveStudentIndex] = useState(0);

  async function editAppliedDiscount(discount: NonNullable<Account["discountsApplied"]>[number]) {
    const amountText = window.prompt("New discount amount", String(discount.amount));
    if (amountText === null) return;
    const amount = Number(amountText);
    if (!Number.isFinite(amount) || amount <= 0 || Math.round(amount * 100) !== amount * 100) { setOptionalMessage("Enter a positive amount with at most two decimal places."); return; }
    const reason = window.prompt("Reason for changing this applied discount");
    if (!reason?.trim()) { setOptionalMessage("A reason is required for discount changes."); return; }
    setDiscountSaving(true);
    try {
      const response = await fetch(`/api/fees/discounts/assignments/${discount.id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ amount, reason: reason.trim() }) });
      const result = await response.json();
      if (!response.ok) { setOptionalMessage(result.error ?? "Unable to update applied discount."); return; }
      setOptionalMessage("Applied discount updated. Prior assignment and audit history were retained.");
      await loadAccount();
    } catch { setOptionalMessage("Unable to update applied discount."); }
    finally { setDiscountSaving(false); }
  }

  async function reverseAppliedDiscount(discount: NonNullable<Account["discountsApplied"]>[number]) {
    const reason = window.prompt("Reason for cancelling this applied discount");
    if (!reason?.trim()) { setOptionalMessage("A reason is required to cancel a discount."); return; }
    setDiscountSaving(true);
    try {
      const response = await fetch(`/api/fees/discounts/assignments/${discount.id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason: reason.trim() }) });
      const result = await response.json();
      if (!response.ok) { setOptionalMessage(result.error ?? "Unable to reverse applied discount."); return; }
      setOptionalMessage("Applied discount cancelled. Its history remains on the account.");
      await loadAccount();
    } catch { setOptionalMessage("Unable to reverse applied discount."); }
    finally { setDiscountSaving(false); }
  }

  async function loadAccount() {
    if (
      !studentId ||
      !academicTermId
    ) {
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const response =
        await fetch(
          `/api/fees/students/${studentId}/account?academicTermId=${academicTermId}`
        );

      const result =
        await response.json();

      if (!response.ok) {
        throw new Error(
          result.error ?? result.detail ?? result.title ?? "Unable to load student account."
        );
      }

      setLoadedAccount({ studentId, termId: academicTermId, data: result });
      await loadDiscounts();
      await loadOptionalComponents();
    } catch (exception) {
      setError(
        exception instanceof Error
          ? exception.message
          : "Unable to load student account."
      );
    } finally {
      setLoading(false);
    }
  }

  async function loadOptionalComponents() {
    if (!studentId || !academicTermId) return;
    const response = await fetch(`/api/fees/students/${studentId}/optional-components?academicTermId=${academicTermId}`);
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? "Unable to load optional components.");
    setOptionalComponents(result);
    const first = result.find((item: OptionalComponent) => !item.alreadyAdded);
    setOptionalLineId(first?.feeStructureLineId ?? "");
    setOptionalAmount(first ? String(first.templateAmount) : "");
  }

  async function loadDiscounts() {
    const response = await fetch("/api/fees/discounts");
    if (response.ok) setDiscounts(await response.json());
  }

  async function applyStudentDiscount() {
    if (discountSaving) return;
    if (!setup.currentSession || discounts.length === 0) { setOptionalMessage("Create an active discount definition first."); return; }
    const selected = window.prompt(`Enter the discount id to apply:\n${discounts.filter(x => x.isActive).map(x => `${x.id} — ${x.name} (${money(x.defaultAmount)})`).join("\n")}`);
    const definition = discounts.find(x => x.id === selected);
    if (!definition) { setOptionalMessage("Choose a valid discount."); return; }
    const amountText = window.prompt("Discount amount", String(definition.defaultAmount));
    if (amountText === null) return;
    const amount = Number(amountText);
    if (!Number.isFinite(amount) || amount <= 0) { setOptionalMessage("Enter a positive discount amount."); return; }
    setDiscountSaving(true);
    try {
      const response = await fetch("/api/fees/discounts/apply", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ discountDefinitionId: definition.id, academicSessionId: setup.currentSession.id, academicTermId, audienceType: "SelectedStudents", studentIds: [studentId], amountOverride: amount, idempotencyKey: `student:${studentId}:${definition.id}:${academicTermId}:${crypto.randomUUID()}` }) });
      const result = await response.json();
      if (!response.ok) { setOptionalMessage(result.error ?? "Unable to apply discount."); return; }
      setOptionalMessage("Discount applied to this student.");
      await loadAccount();
    } finally {
      setDiscountSaving(false);
    }
  }

  async function addPreviousBalance() {
    if (!setup.currentSession) return;
    const amountText = window.prompt("Previous balance amount (positive)");
    if (amountText === null) return;
    const amount = Number(amountText);
    if (!Number.isFinite(amount) || amount <= 0) { setOptionalMessage("Enter a positive amount."); return; }
    const owes = window.confirm("OK = student owes the school (debit). Cancel = student has a credit.");
    const response = await fetch("/api/fees/adjustments", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ studentId, academicSessionId: setup.currentSession.id, academicTermId, type: owes ? "OpeningDebit" : "OpeningCredit", amount, description: owes ? "Opening debit balance" : "Opening credit balance", reason: window.prompt("Note (optional)") }) });
    const result = await response.json();
    if (!response.ok) { setOptionalMessage(result.error ?? "Unable to add previous balance."); return; }
    setOptionalMessage("Previous balance added.");
    await loadAccount();
  }

  async function addOptionalComponent() {
    const amount = Number(optionalAmount);
    if (!optionalLineId || !Number.isFinite(amount) || amount <= 0) {
      setOptionalMessage("Choose an optional component and enter a valid amount.");
      return;
    }
    setOptionalSaving(true);
    setOptionalMessage(null);
    try {
      const response = await fetch(`/api/fees/students/${studentId}/optional-components`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ academicTermId, feeStructureLineId: optionalLineId, amount }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Unable to add optional component.");
      setOptionalMessage("Optional component added to the account.");
      await loadAccount();
    } catch (exception) {
      setOptionalMessage(exception instanceof Error ? exception.message : "Unable to add optional component.");
    } finally {
      setOptionalSaving(false);
    }
  }

  async function correctCharge(charge: Account["charges"][number], action: "Adjust" | "Waive" | "Void") {
    if (!account || optionalSaving) return;
    const identity = `${account.studentName} — ${account.admissionNumber}`;
    const entered = action === "Adjust" ? window.prompt(`New amount for ${charge.description} (${identity})`, String(charge.amount)) : String(charge.amount);
    if (entered === null) return;
    const amount = Number(entered);
    if (!Number.isFinite(amount) || amount <= 0 || amount < charge.amountPaid) {
      setOptionalMessage("Enter a positive amount not less than the amount already paid.");
      return;
    }
    const reason = window.prompt(`${action} ${charge.description} for ${identity}. Reason (required):`)?.trim();
    if (!reason) return;
    if (!window.confirm(`${action} ${charge.description} for ${identity}? ${money(charge.amount)} → ${money(action === "Adjust" ? amount : 0)}. Payment history will not change.`)) return;
    setOptionalSaving(true);
    try {
      const response = await fetch(`/api/fees/students/${studentId}/charges/${charge.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount, action, reason, expectedAmount: charge.amount }),
      });
      const result = await response.json();
      if (!response.ok) { setOptionalMessage(result.error ?? "Unable to correct the charge."); return; }
      await loadAccount();
      setOptionalMessage("Charge corrected. Payment history was preserved.");
    } catch {
      setOptionalMessage("Could not confirm the correction. Reload the account before retrying.");
    } finally {
      setOptionalSaving(false);
    }
  }

  async function addManualCharge() {
    const amount = Number(manualAmount);
    if (!manualDescription.trim() || !manualFeeItemId || !Number.isFinite(amount) || amount <= 0) { setOptionalMessage("Enter a description, fee item, and valid amount for the manual charge."); return; }
    if (!account || optionalSaving) return;
    const term = setup.terms.find(item => item.id === academicTermId);
    if (!window.confirm(`Add ${manualDescription.trim()} (${money(amount)}) to ${account.studentName} — ${account.admissionNumber}, ${term?.name ?? "selected term"}?`)) return;
    setOptionalSaving(true);
    try {
      const response = await fetch(`/api/fees/students/${studentId}/charges`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ academicTermId, feeItemId: manualFeeItemId, description: manualDescription.trim(), amount }) });
      const result = await response.json();
      if (!response.ok) { setOptionalMessage(result.error ?? "Unable to add manual charge."); return; }
      setManualDescription("");
      setManualAmount("");
      await loadAccount();
      setOptionalMessage("Manual charge added to the account.");
    } catch {
      setOptionalMessage("Could not confirm the new charge. Reload the account before retrying.");
    } finally {
      setOptionalSaving(false);
    }
  }

  async function voidPayment(payment: Account["payments"][number]) {
    const student = setup.students.find(item => item.id === studentId);
    const term = setup.terms.find(item => item.id === academicTermId);
    const reason = window.prompt(
      `Void ${money(payment.amount)} payment for ${account?.studentName} — ${account?.admissionNumber}${student?.className ? ` — ${student.className}` : ""}?\nTerm: ${term?.name ?? "Selected term"}\nReceipt: ${payment.receiptNumber}\nDate: ${new Date(payment.createdAtUtc).toLocaleDateString()}\nMethod: ${payment.paymentMethod}\nReason (required):`,
    );
    if (reason === null) return;
    if (!reason.trim()) {
      setError("A reason is required to void a payment.");
      return;
    }
    const response = await fetch(`/api/fees/students/${studentId}/payments/${payment.id}/void`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: reason.trim() }),
    });
    const result = await response.json();
    if (!response.ok) {
      setError(result.error ?? "Unable to void payment.");
      return;
    }
    setError(null);
    setOptionalMessage("Payment voided. Outstanding balances have been restored.");
    await loadAccount();
  }

  const classOptions = setup.classes.map(item => item.name).concat(
    setup.students.map(student => student.className).filter((value): value is string => Boolean(value))
  ).filter((value, index, values) => values.indexOf(value) === index);
  const selectedStudent = setup.students.find(student => student.id === studentId);
  const normalizedQuery = studentQuery.trim().toLowerCase();
  const pickerStudents = setup.students
    .filter(student => !classFilter || student.className === classFilter)
    .filter(student => {
      if (!normalizedQuery) return true;
      const haystack = `${student.name} ${student.admissionNumber} ${displayAdmissionNumber(student.admissionNumber)} ${student.className ?? ""}`.toLowerCase();
      return haystack.includes(normalizedQuery);
    })
    .sort((left, right) => {
      const leftClass = classOptions.indexOf(left.className ?? "");
      const rightClass = classOptions.indexOf(right.className ?? "");
      return (leftClass < 0 ? Number.MAX_SAFE_INTEGER : leftClass) - (rightClass < 0 ? Number.MAX_SAFE_INTEGER : rightClass) || left.name.localeCompare(right.name);
    });

  function chooseStudent(id: string) {
    if (!setup.students.some(student => student.id === id)) return;
    setStudentId(id);
    setStudentQuery("");
    setStudentOpen(false);
    setActiveStudentIndex(0);
  }

  useEffect(() => {
    if (scopedStudentId) return;
    if (pickerStudents.length > 0 && !pickerStudents.some(student => student.id === studentId)) {
      // Keep the selected account inside the active class filter.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setStudentId(pickerStudents[0].id);
    }
  }, [pickerStudents, studentId, scopedStudentId]);

  return (
    <div className="space-y-6">
      <section className="rounded-xl border bg-card p-5">
        <div className="grid gap-4 md:grid-cols-[1fr_1fr_1fr_auto] md:items-end">
          {scopedStudentId && selectedStudent ? (
            <div>
              <p className="mb-2 text-sm font-medium">Student</p>
              <p>{formatStudent(selectedStudent)}</p>
            </div>
          ) : <>
          <div className="relative">
            <label className="mb-2 block text-sm font-medium">
              Student
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input
                role="combobox"
                aria-expanded={studentOpen}
                aria-controls="student-picker-options"
                aria-autocomplete="list"
                value={studentOpen ? studentQuery : selectedStudent ? formatStudent(selectedStudent) : ""}
                onFocus={() => setStudentOpen(true)}
                onChange={event => { setStudentQuery(event.target.value); setStudentOpen(true); setActiveStudentIndex(0); }}
                onKeyDown={event => {
                  if (event.key === "ArrowDown") { event.preventDefault(); setStudentOpen(true); setActiveStudentIndex(index => Math.min(index + 1, Math.max(pickerStudents.length - 1, 0))); }
                  if (event.key === "ArrowUp") { event.preventDefault(); setActiveStudentIndex(index => Math.max(index - 1, 0)); }
                  if (event.key === "Enter" && studentOpen && pickerStudents[activeStudentIndex]) { event.preventDefault(); chooseStudent(pickerStudents[activeStudentIndex].id); }
                  if (event.key === "Escape") { setStudentOpen(false); setStudentQuery(""); }
                }}
                placeholder="Search students by name, class or number"
                className={`${inputClass} pl-9 pr-9`}
              />
              <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            </div>
            {studentOpen && <div id="student-picker-options" role="listbox" className="absolute z-20 mt-1 max-h-80 w-full overflow-auto rounded-md border bg-popover p-1 shadow-lg">
              {pickerStudents.length === 0 && <p className="px-3 py-4 text-sm text-muted-foreground">No students found</p>}
              {pickerStudents.map((student, index) => <div key={student.id} role="option" aria-selected={student.id === studentId} onMouseDown={event => { event.preventDefault(); chooseStudent(student.id); }} className={`cursor-pointer rounded px-3 py-2 text-sm ${index === activeStudentIndex ? "bg-muted" : "hover:bg-muted/70"}`}>
                {index === 0 || pickerStudents[index - 1]?.className !== student.className ? <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{student.className ?? "Unassigned class"}</div> : null}
                <div className="font-medium">{formatStudent(student)}</div>
              </div>)}
            </div>}
          </div>

          <div>
            <label className="mb-2 block text-sm font-medium">Class</label>
            <select
              value={classFilter}
              onChange={event => setClassFilter(event.target.value)}
              className={inputClass}
            >
              <option value="">All classes</option>
              {classOptions.map(option => (
                <option key={option} value={option}>{option}</option>
              ))}
            </select>
          </div>

          </>}

          <div>
            <label className="mb-2 block text-sm font-medium">
              Term
            </label>

            <select
              value={
                academicTermId
              }
              onChange={event =>
                setAcademicTermId(
                  event.target.value
                )
              }
              className={inputClass}
            >
              {setup.terms.map(
                term => (
                  <option
                    key={term.id}
                    value={term.id}
                  >
                    {term.name}
                  </option>
                )
              )}
            </select>
          </div>

          <Button
            onClick={loadAccount}
            disabled={loading}
          >
            {loading && (
              <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />
            )}

            View Account
          </Button>
        </div>
      </section>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {error}
        </div>
      )}

      {account && <StudentBill key={`${studentId}:${academicTermId}`} studentId={studentId} termId={academicTermId} canIssue={canConfigure} />}
      {account && (
        <>
          <div className="grid gap-4 sm:grid-cols-4">
            <Metric
              label="Total Charges"
              value={money(
                account.totalCharges
              )}
            />

            <Metric
              label="Paid"
              value={money(
                account.appliedPayments
              )}
            />

            <Metric
              label="Outstanding"
              value={money(
                account.outstandingBalance
              )}
            />

            <Metric
              label="Credit"
              value={money(
                account.creditBalance
              )}
            />
          </div>

          <section className="rounded-xl border bg-card p-5">
            <h2 className="font-semibold">Account breakdown</h2>
            <div className="mt-4 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
              <Breakdown label="Discounts" value={money(account.discounts ?? 0)} />
              <Breakdown label="Debit adjustments" value={money(account.debitAdjustments ?? 0)} />
              <Breakdown label="Credit adjustments" value={money(account.creditAdjustments ?? 0)} />
              <Breakdown label="Unallocated payment credit" value={money(account.unallocatedPaymentCredit ?? account.creditBalance)} />
            </div>
            {account.ledger && account.ledger.length > 0 && <div className="mt-5 overflow-x-auto"><table className="w-full text-sm"><thead className="border-b text-left"><tr><th className="py-2">Activity</th><th className="py-2">Description</th><th className="py-2 text-right">Debit</th><th className="py-2 text-right">Credit</th></tr></thead><tbody className="divide-y">{account.ledger.map((entry, index) => <tr key={`${entry.type}-${entry.occurredAtUtc}-${index}`}><td className="py-2 capitalize">{entry.type}</td><td className="py-2">{entry.description}</td><td className="py-2 text-right">{entry.debit ? money(entry.debit) : "—"}</td><td className="py-2 text-right">{entry.credit ? money(entry.credit) : "—"}</td></tr>)}</tbody></table></div>}
            <div className="mt-4 flex flex-wrap gap-2"><Button size="sm" onClick={() => void applyStudentDiscount()} disabled={discountSaving}>{discountSaving && <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />}Add discount</Button><Button size="sm" variant="outline" onClick={() => void addPreviousBalance()}>Add previous balance</Button></div>
            {account.discountsApplied?.map(discount => <div data-testid="applied-discount" className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded border p-2 text-sm" key={discount.id}><span>{discount.name} — {money(discount.amount)}{discount.isReversed ? <span className="ml-2 text-xs text-muted-foreground">Cancelled · retained in history</span> : <span className="ml-2 text-xs text-emerald-700">Active</span>}{discount.reason && <span className="ml-2 text-xs text-muted-foreground">Reason: {discount.reason}</span>}{discount.createdAtUtc && <time className="ml-2 text-xs text-muted-foreground" dateTime={discount.createdAtUtc}>{new Date(discount.createdAtUtc).toLocaleDateString()}</time>}</span>{!discount.isReversed && <span className="flex gap-3"><button disabled={discountSaving} className="text-primary hover:underline disabled:opacity-50" onClick={() => void editAppliedDiscount(discount)}>Edit amount</button><button disabled={discountSaving} className="text-red-700 hover:underline disabled:opacity-50" onClick={() => void reverseAppliedDiscount(discount)}>Cancel discount</button></span>}</div>)}
          </section>

          <section className="rounded-xl border bg-card p-5">
            <div className="flex items-center justify-between gap-3">
              <div><h2 className="font-semibold">Add Optional Fee Component</h2><p className="mt-1 text-xs text-muted-foreground">Add an assigned optional component with a student-specific amount.</p></div>
              <Plus className="h-5 w-5 text-muted-foreground" />
            </div>
            <div className="mt-4 grid gap-3 md:grid-cols-[1fr_180px_auto] md:items-end">
              <label className="text-sm font-medium">Component<select value={optionalLineId} onChange={event => { const value = event.target.value; setOptionalLineId(value); const item = optionalComponents.find(component => component.feeStructureLineId === value); setOptionalAmount(item ? String(item.templateAmount) : ""); }} className={inputClass}>
                <option value="">Select optional component</option>
                {optionalComponents.map(component => <option key={component.feeStructureLineId} value={component.feeStructureLineId} disabled={component.alreadyAdded}>{component.feeItemName} — {component.feeStructureName}{component.alreadyAdded ? " (already added)" : ""}</option>)}
              </select></label>
              <label className="text-sm font-medium">Charge amount<input type="number" min="0.01" value={optionalAmount} onChange={event => setOptionalAmount(event.target.value)} className={inputClass} /></label>
              <Button onClick={addOptionalComponent} disabled={optionalSaving || !optionalLineId}>{optionalSaving && <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />}Add to Account</Button>
            </div>
            {optionalMessage && <p className="mt-3 text-sm text-muted-foreground">{optionalMessage}</p>}
            <div className="mt-4 border-t pt-4"><div className="text-sm font-medium">Add Manual Charge</div><div className="mt-2 grid gap-3 md:grid-cols-[1fr_180px_180px_auto] md:items-end"><input value={manualDescription} onChange={event => setManualDescription(event.target.value)} placeholder="Description" className={inputClass} /><select value={manualFeeItemId} onChange={event => setManualFeeItemId(event.target.value)} className={inputClass}>{setup.feeItems.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select><input type="number" min="0.01" value={manualAmount} onChange={event => setManualAmount(event.target.value)} placeholder="Amount" className={inputClass} /><Button type="button" variant="outline" onClick={addManualCharge} disabled={optionalSaving}>Add Charge</Button></div></div>
          </section>

          <section className="overflow-hidden rounded-xl border bg-card">
            <div className="flex items-center gap-3 border-b p-5">
              <UserRound className="h-5 w-5" />

              <div>
                <h2 className="font-semibold">
                  {account.studentName}
                </h2>

                <p className="text-xs text-muted-foreground">
                  {
                    account.admissionNumber
                  }
                </p>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[700px] text-sm">
                <thead className="border-b bg-muted/30 text-left">
                  <tr>
                    <th className="px-4 py-3">
                      Charge
                    </th>
                    <th className="px-4 py-3">
                      Fee Structure
                    </th>
                    <th className="px-4 py-3 text-right">
                      Amount
                    </th>
                    <th className="px-4 py-3 text-right">
                      Paid
                    </th>
                    <th className="px-4 py-3 text-right">
                      Balance
                    </th>
                  </tr>
                </thead>

                <tbody className="divide-y">
                  {account.charges.map(
                    charge => (
                      <tr
                        key={
                          charge.id
                        }
                      >
                        <td className="px-4 py-3 font-medium">
                          {
                            charge.description
                          }
                        </td>

                        <td className="px-4 py-3">
                          <span className="rounded-full border px-2 py-1 text-xs">
                            {charge.feeStructureName ??
                              (charge.feeStructureId
                                ? "Legacy / Unlinked"
                                : "Manual charge")}
                            {charge.feeStructureId && <span className="ml-1 text-[10px]">· {charge.isRequired === false ? "Optional" : "Required"}</span>}
                          </span>
                        </td>

                        <td className="px-4 py-3 text-right">
                          {money(
                            charge.amount
                          )}
                        </td>

                        <td className="px-4 py-3 text-right">
                          {money(
                            charge.amountPaid
                          )}
                        </td>

                        <td className="px-4 py-3 text-right font-semibold">
                          {money(
                            charge.balance
                          )}
                          <span className="ml-2 rounded-full border px-2 py-1 text-[10px] font-normal">
                            {charge.amountPaid <= 0 ? "Unpaid" : charge.balance <= 0 ? "Paid" : "Partially Paid"}
                          </span>
                          {canConfigure && <>
                            <button type="button" disabled={optionalSaving} onClick={() => void correctCharge(charge, "Adjust")} className="ml-2 text-xs font-medium text-tenant-primary hover:underline">Adjust</button>
                            {charge.amountPaid === 0 && <>
                              <button type="button" disabled={optionalSaving} onClick={() => void correctCharge(charge, "Waive")} className="ml-2 text-xs font-medium text-tenant-primary hover:underline">Waive</button>
                              <button type="button" disabled={optionalSaving} onClick={() => void correctCharge(charge, "Void")} className="ml-2 text-xs font-medium text-red-700 hover:underline">Void</button>
                            </>}
                          </>}
                        </td>
                      </tr>
                    )
                  )}
                </tbody>
              </table>
            </div>
          </section>

          <section className="rounded-xl border bg-card p-5">
            <h2 className="font-semibold">Charge Correction History</h2>
            {!account.chargeCorrections?.length ? <p className="mt-2 text-sm text-muted-foreground">No recorded charge corrections for this term.</p> : (
              <ul className="mt-2 divide-y">
                {account.chargeCorrections.map(entry => (
                  <li key={entry.id} className="space-y-1 py-3 text-sm">
                    <p className="font-medium">{entry.description} · {entry.action.split(".").pop()} · {money(entry.previousAmount)} → {money(entry.effectiveAmount)}</p>
                    <p>{entry.reason}</p>
                    <p className="break-all text-xs text-muted-foreground"><time dateTime={entry.occurredAtUtc}>{new Date(entry.occurredAtUtc).toLocaleString()}</time> · User: {entry.actorId ?? "Not recorded"}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="overflow-hidden rounded-xl border bg-card">
            <div className="border-b p-5">
              <h2 className="font-semibold">Payment History</h2>
              <p className="mt-1 text-xs text-muted-foreground">Recorded payments and their persisted allocations for this term.</p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-sm">
                <thead className="border-b bg-muted/30 text-left">
                  <tr>
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3">Receipt</th>
                    <th className="px-4 py-3 text-right">Received</th>
                    <th className="px-4 py-3 text-right">Allocated</th>
                    <th className="px-4 py-3 text-right">Credit</th>
                    <th className="px-4 py-3">Method</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3" />
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {account.payments.map(payment => (
                    <tr key={payment.id}>
                      <td className="px-4 py-3">{new Date(payment.createdAtUtc).toLocaleDateString()}</td>
                      <td className="px-4 py-3 font-medium">{payment.receiptNumber}</td>
                      <td className="px-4 py-3 text-right">{money(payment.amount)}</td>
                      <td className="px-4 py-3 text-right">{money(payment.allocatedAmount)}</td>
                      <td className="px-4 py-3 text-right">{money(payment.creditAmount)}</td>
                      <td className="px-4 py-3">{payment.paymentMethod}</td>
                      <td className="px-4 py-3">
                        <span className={`rounded-full border px-2 py-1 text-xs ${payment.isReversed ? "text-red-700" : "text-green-700"}`}>
                          {payment.isReversed ? "Voided" : "Completed"}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        {!payment.isReversed && <button type="button" onClick={() => void voidPayment(payment)} className="text-xs font-medium text-red-700 hover:underline">Void Payment</button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {account.payments.map(payment => (
              payment.allocations.length > 0 && (
                <div key={`${payment.id}-allocations`} className="border-t px-5 py-3 text-xs text-muted-foreground">
                  <span className="font-medium text-foreground">{payment.receiptNumber} allocations:</span>{" "}
                  {payment.allocations.map((allocation, index) => (
                    <span key={allocation.studentFeeChargeId}>
                      {index > 0 ? ", " : ""}{allocation.description} ({allocation.chargeType}) {money(allocation.amountAllocated)}
                    </span>
                  ))}
                </div>
              )
            ))}
            {account.payments.length === 0 && <p className="p-5 text-sm text-muted-foreground">No payments recorded for this term.</p>}
          </section>
        </>
      )}
    </div>
  );
}

const inputClass =
  "h-10 w-full rounded-md border bg-background px-3 text-sm";

function Metric({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  return (
    <div className="rounded-xl border bg-card p-5" data-testid={`metric-${label.toLowerCase().replace(/\s+/g, "-")}`}>
      <div className="text-xs text-muted-foreground">
        {label}
      </div>

      <div className="mt-2 text-xl font-bold">
        {value}
      </div>
    </div>
  );
}

function Breakdown({ label, value }: { label: string; value: string }) {
  return <div className="rounded-lg bg-muted/40 p-3"><p className="text-muted-foreground">{label}</p><p className="mt-1 font-semibold">{value}</p></div>;
}

function money(
  value: number
) {
  return new Intl.NumberFormat(
    "en-NG",
    {
      style: "currency",
      currency: "NGN",
      maximumFractionDigits:
        0,
    }
  ).format(value);
}

function displayAdmissionNumber(value: string) {
  return /^ARC\//i.test(value) ? value.slice(4) : value;
}

function formatStudent(student: { name: string; className: string | null; admissionNumber: string }) {
  return `${student.name} · ${student.className ?? "Unassigned"} · ${displayAdmissionNumber(student.admissionNumber)}`;
}
