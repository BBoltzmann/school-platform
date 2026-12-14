"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, LoaderCircle, Search, X } from "lucide-react";

import { Button } from "@/components/ui/button";

type Discount = { id: string; name: string; description: string | null; defaultAmount: number; isActive: boolean };
type StudentOption = { id: string; name: string; admissionNumber: string; className: string | null };
type Setup = {
    currentSession: { id: string; name: string } | null;
    terms: { id: string; name: string }[];
    levels: { id: string; name: string }[];
    classes: { id: string; name: string }[];
    students: StudentOption[];
    structures?: { id: string; name: string }[];
};
type Preview = { studentCount: number; amountPerStudent: number; totalAmount: number; studentIds?: string[] };

type ApplyBody = Record<string, unknown> & { studentIds?: string[] | null };

const inputClass = "w-full rounded-md border bg-background px-3 py-2";

function displayAdmissionNumber(value: string) {
    return /^ARC\//i.test(value) ? value.slice(4) : value;
}

function formatStudent(student: StudentOption) {
    return `${student.name} · ${student.className ?? "Unassigned"} · ${displayAdmissionNumber(student.admissionNumber)}`;
}

export function DiscountsWorkspace({ setup, canConfigure = true }: { setup: Setup; canConfigure?: boolean }) {
    const [discounts, setDiscounts] = useState<Discount[]>([]);
    const [loadingDefinitions, setLoadingDefinitions] = useState(true);
    const [definitionsError, setDefinitionsError] = useState<string | null>(null);

    const [name, setName] = useState("");
    const [amount, setAmount] = useState("");
    const [description, setDescription] = useState("");
    const [creating, setCreating] = useState(false);
    const [editingId, setEditingId] = useState<string | null>(null);
    const [editingName, setEditingName] = useState("");
    const [editingAmount, setEditingAmount] = useState("");
    const [editingDescription, setEditingDescription] = useState("");
    const [savingEdit, setSavingEdit] = useState(false);
    const [confirmingEdit, setConfirmingEdit] = useState(false);
    const [deactivatingId, setDeactivatingId] = useState<string | null>(null);

    const [definitionId, setDefinitionId] = useState("");
    const [audience, setAudience] = useState("Student");
    const [termId, setTermId] = useState(setup.terms[0]?.id ?? "");
    const [levelId, setLevelId] = useState("");
    const [classId, setClassId] = useState("");
    const [structureId, setStructureId] = useState("");

    const [selectedStudentId, setSelectedStudentId] = useState("");
    const [studentQuery, setStudentQuery] = useState("");
    const [studentOpen, setStudentOpen] = useState(false);
    const [activeStudentIndex, setActiveStudentIndex] = useState(0);

    const [overrideInput, setOverrideInput] = useState("");

    const [message, setMessage] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [preview, setPreview] = useState<Preview | null>(null);
    const [previewBody, setPreviewBody] = useState<ApplyBody | null>(null);
    const [previewing, setPreviewing] = useState(false);
    const [applying, setApplying] = useState(false);

    const activeDiscounts = discounts.filter(item => item.isActive);
    const selectedDefinition = activeDiscounts.find(item => item.id === definitionId) ?? null;

    const normalizedQuery = studentQuery.trim().toLowerCase();
    const pickerStudents = useMemo(() => {
        return setup.students
            .filter(student => {
                if (!normalizedQuery) return true;
                const haystack = `${student.name} ${student.admissionNumber} ${displayAdmissionNumber(student.admissionNumber)} ${student.className ?? ""}`.toLowerCase();
                return haystack.includes(normalizedQuery);
            })
            .sort((left, right) => {
                const leftClass = left.className ?? "";
                const rightClass = right.className ?? "";
                return leftClass.localeCompare(rightClass) || left.name.localeCompare(right.name);
            });
    }, [setup.students, normalizedQuery]);

    const selectedStudent = setup.students.find(student => student.id === selectedStudentId) ?? null;

    const clearPreview = () => {
        setPreview(null);
        setPreviewBody(null);
    };

    // Any change to the discount inputs makes the previous preview stale.
    const skipFirstReset = useRef(true);
    useEffect(() => {
        if (skipFirstReset.current) {
            skipFirstReset.current = false;
            return;
        }
        // eslint-disable-next-line react-hooks/set-state-in-effect
        clearPreview();
    }, [definitionId, audience, termId, levelId, classId, structureId, selectedStudentId, overrideInput]);

    const load = async () => {
        setLoadingDefinitions(true);
        setDefinitionsError(null);
        try {
            const response = await fetch("/api/fees/discounts");
            const result = await response.json();
            if (response.ok) {
                setDiscounts(Array.isArray(result) ? result : []);
            } else {
                setDefinitionsError(result.error ?? "Unable to load discount definitions.");
            }
        } catch {
            setDefinitionsError("Unable to load discount definitions.");
        } finally {
            setLoadingDefinitions(false);
        }
    };

    // The initial request hydrates this client workspace from the authenticated API.
    useEffect(() => { // eslint-disable-next-line react-hooks/set-state-in-effect
        void load();
    }, []);

    async function create() {
        if (creating) return;
        const value = Number(amount);
        setMessage(null);
        if (!name.trim() || !Number.isFinite(value) || value <= 0) { setMessage("Enter a name and a positive fixed amount."); return; }
        setCreating(true);
        try {
            const response = await fetch("/api/fees/discounts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: name.trim(), description: description.trim() || null, defaultAmount: value }) });
            const result = await response.json();
            if (!response.ok) { setMessage(result.error ?? "Unable to create discount."); return; }
            setName(""); setAmount(""); setDescription(""); setMessage("Discount definition created."); await load();
        } catch {
            setMessage("Unable to create discount.");
        } finally {
            setCreating(false);
        }
    }

    async function saveEdit(item: Discount) {
        const value = Number(editingAmount);
        if (!editingName.trim() || !Number.isFinite(value) || value <= 0) { setError("Enter a name and a positive fixed amount."); return; }
        setSavingEdit(true); setError(null); setMessage(null); setConfirmingEdit(false);
        try {
            const response = await fetch(`/api/fees/discounts/${item.id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: editingName.trim(), description: editingDescription.trim() || null, defaultAmount: value }) });
            const result = await response.json();
            if (!response.ok) { setError(result.error ?? "Unable to update discount."); return; }
            setMessage("Discount definition updated. Previously applied amounts are unchanged."); setEditingId(null); await load();
        } catch { setError("Unable to update discount."); }
        finally { setSavingEdit(false); }
    }

    async function deactivate(item: Discount) {
        if (deactivatingId) return;
        if (!window.confirm(`Deactivate ${item.name}? Existing applications and their history will remain unchanged.`)) return;
        setDeactivatingId(item.id);
        setError(null);
        setMessage(null);
        try {
            const response = await fetch(`/api/fees/discounts/${item.id}`, { method: "POST" });
            const result = await response.json();
            if (!response.ok) { setError(result.error ?? "Unable to deactivate discount."); return; }
            setMessage("Discount definition deactivated. Existing applications and history were preserved.");
            await load();
        } catch {
            setError("Unable to deactivate discount.");
        } finally {
            setDeactivatingId(null);
        }
    }

    function overrideAmount(): number | null {
        if (overrideInput.trim() === "") return null;
        const parsed = Number(overrideInput.trim());
        return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
    }

    function requestBody(studentIdsOverride?: string[] | null): ApplyBody {
        const studentIds = audience === "Student"
            ? (selectedStudentId ? [selectedStudentId] : [])
            : (studentIdsOverride ?? null);
        const amountOverride = overrideAmount();
        return {
            discountDefinitionId: definitionId,
            academicSessionId: setup.currentSession?.id,
            academicTermId: termId || null,
            audienceType: audience === "Student" ? "SelectedStudents" : audience,
            academicLevelId: audience === "Level" ? levelId : null,
            classGroupId: audience === "Class" ? classId : null,
            studentIds,
            amountOverride,
            idempotencyKey: `${definitionId}:${setup.currentSession?.id ?? "session-missing"}:${termId || "session-wide"}:${audience}:${levelId}:${classId}:${structureId}:${selectedStudentId}:${amountOverride ?? "default"}:${crypto.randomUUID()}`
        };
    }

    function chooseStudent(id: string) {
        if (!setup.students.some(student => student.id === id)) return;
        setSelectedStudentId(id);
        setStudentQuery("");
        setStudentOpen(false);
        setActiveStudentIndex(0);
    }

    function clearStudent() {
        setSelectedStudentId("");
        setStudentQuery("");
        setStudentOpen(false);
    }

    async function prepare() {
        if (previewing || applying) return;
        setError(null);
        setMessage(null);
        if (!definitionId || !setup.currentSession) { setError("Choose a discount and current session."); return; }
        if (audience === "Student" && !selectedStudentId) { setError("Choose a student."); return; }
        if (audience === "FeeStructure" && !structureId) { setError("Choose a fee structure."); return; }
        if (audience === "Level" && !levelId) { setError("Choose a level."); return; }
        if (audience === "Class" && !classId) { setError("Choose a class."); return; }

        if (overrideInput.trim() !== "" && overrideAmount() === null) { setError("Enter a positive fixed amount, or leave the field empty to use the configured amount."); return; }

        let body = requestBody();
        if (audience === "FeeStructure") {
            const assigned = await fetch(`/api/fees/structures/${structureId}/students`);
            if (!assigned.ok) { setError("Unable to load assigned students."); return; }
            const students = (await assigned.json()).map((item: { studentId: string }) => item.studentId) as string[];
            if (!Array.isArray(students) || students.length === 0) { setError("This fee structure has no assigned students."); return; }
            body = requestBody(students);
        }

        setPreviewing(true);
        try {
            const response = await fetch("/api/fees/discounts/preview", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
            const value = await response.json();
            if (!response.ok) { setError(value.error ?? "Unable to prepare preview."); setPreview(null); setPreviewBody(null); return; }
            setPreview(value);
            setPreviewBody(body);
        } catch {
            setError("Unable to prepare preview.");
            setPreview(null);
            setPreviewBody(null);
        } finally {
            setPreviewing(false);
        }
    }

    async function apply() {
        if (!previewBody || applying) return;
        setApplying(true);
        setError(null);
        setMessage(null);
        try {
            const response = await fetch("/api/fees/discounts/apply", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(previewBody) });
            const value = await response.json();
            if (response.ok) {
                setMessage(`Discount applied to ${value.studentCount} student${value.studentCount === 1 ? "" : "s"}.`);
                setPreview(null);
                setPreviewBody(null);
            } else {
                setError(value.error ?? "Unable to apply discount.");
            }
        } catch {
            setError("Unable to apply discount.");
        } finally {
            setApplying(false);
        }
    }

    const effectiveAmount = overrideAmount() ?? selectedDefinition?.defaultAmount ?? null;

    return <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <section className="rounded-xl border bg-card p-5">
            <h2 className="text-lg font-semibold">Discount definitions</h2>
            <p className="mt-1 text-sm text-muted-foreground">Reusable fixed-amount discounts for this school.</p>
            {loadingDefinitions ? (
                <p className="mt-4 flex items-center gap-2 text-sm text-muted-foreground"><LoaderCircle className="h-4 w-4 animate-spin" /> Loading discount definitions…</p>
            ) : definitionsError ? (
                <div className="mt-4 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">{definitionsError}</div>
            ) : discounts.length === 0 ? (
                <p className="mt-4 text-sm text-muted-foreground">No discounts have been defined.</p>
            ) : discounts.map(item => <div className="border-b py-3 last:border-b-0" key={item.id}>
                {editingId === item.id ? <div className="grid gap-2 sm:grid-cols-2">
                    <input aria-label="Edit discount name" className={inputClass} value={editingName} onChange={event => setEditingName(event.target.value)} />
                    <input aria-label="Edit fixed amount" className={inputClass} inputMode="decimal" value={editingAmount} onChange={event => setEditingAmount(event.target.value)} />
                    <input aria-label="Edit discount description" className={inputClass} value={editingDescription} onChange={event => setEditingDescription(event.target.value)} />
                    <div className="flex flex-wrap gap-2"><button type="button" className="rounded-md bg-primary px-3 py-2 text-sm text-primary-foreground disabled:opacity-50" onClick={() => confirmingEdit ? void saveEdit(item) : setConfirmingEdit(true)} disabled={savingEdit}>{savingEdit ? "Saving…" : confirmingEdit ? "Confirm discount update" : "Save changes"}</button><button type="button" className="rounded-md border px-3 py-2 text-sm" onClick={() => { setEditingId(null); setConfirmingEdit(false); }}>Cancel</button></div>{confirmingEdit && <p role="alert" className="text-sm text-amber-800 sm:col-span-2">Confirm updating {item.name} to {Number(editingAmount).toLocaleString()}. Existing applied discounts will remain unchanged.</p>}
                </div> : <div className="flex items-center justify-between gap-4"><div><p className="font-medium">{item.name}{!item.isActive ? <span className="ml-2 text-xs uppercase tracking-wide text-muted-foreground">Inactive</span> : null}</p><p className="text-sm text-muted-foreground">{item.description ?? "Fixed amount"}</p></div><div className="flex items-center gap-3"><span className="font-medium">{item.defaultAmount.toLocaleString()}</span>{canConfigure && item.isActive && <><Button variant="outline" onClick={() => { setEditingId(item.id); setEditingName(item.name); setEditingDescription(item.description ?? ""); setEditingAmount(String(item.defaultAmount)); }}>Edit</Button><Button variant="outline" disabled={deactivatingId !== null} onClick={() => void deactivate(item)}>{deactivatingId === item.id ? "Deactivating…" : "Deactivate"}</Button></>}</div></div>}
            </div>)}
        </section>

        <section className="space-y-6">
            <div className="rounded-xl border bg-card p-5">
                <h2 className="text-lg font-semibold">Add discount</h2>
                <div className="mt-4 space-y-3">
                    <input className={inputClass} placeholder="Name" value={name} onChange={event => setName(event.target.value)} />
                    <input className={inputClass} placeholder="Fixed amount" inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)} />
                    <textarea className="min-h-20 w-full rounded-md border bg-background px-3 py-2" placeholder="Description (optional)" value={description} onChange={event => setDescription(event.target.value)} />
                    <Button onClick={create} disabled={creating}>{creating ? "Creating…" : "Create discount"}</Button>
                </div>
            </div>

            <div className="rounded-xl border bg-card p-5">
                <h2 className="text-lg font-semibold">Apply to students</h2>
                <div className="mt-4 space-y-3">
                    <select className={inputClass} value={definitionId} onChange={event => setDefinitionId(event.target.value)}>
                        <option value="">Choose discount</option>
                        {activeDiscounts.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                    </select>

                    <select className={inputClass} value={audience} onChange={event => setAudience(event.target.value)}>
                        <option value="Student">Student</option>
                        <option value="Class">Class</option>
                        <option value="FeeStructure">FeeStructure</option>
                        <option value="School">School</option>
                        <option value="Level">Level</option>
                    </select>

                    {audience === "Student" && <div className="relative">
                        <label className="mb-1 block text-sm font-medium">Eligible students ({setup.students.length})</label>
                        <div className="relative">
                            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                            <input
                                role="combobox"
                                aria-expanded={studentOpen}
                                aria-controls="discount-picker-options"
                                aria-autocomplete="list"
                                placeholder="Search by name or admission number"
                                value={studentOpen ? studentQuery : selectedStudent ? formatStudent(selectedStudent) : ""}
                                onFocus={() => setStudentOpen(true)}
                                onChange={event => { setStudentQuery(event.target.value); setStudentOpen(true); setActiveStudentIndex(0); }}
                                onKeyDown={event => {
                                    if (event.key === "ArrowDown") { event.preventDefault(); setStudentOpen(true); setActiveStudentIndex(index => Math.min(index + 1, Math.max(pickerStudents.length - 1, 0))); }
                                    if (event.key === "ArrowUp") { event.preventDefault(); setActiveStudentIndex(index => Math.max(index - 1, 0)); }
                                    if (event.key === "Enter" && studentOpen && pickerStudents[activeStudentIndex]) { event.preventDefault(); chooseStudent(pickerStudents[activeStudentIndex].id); }
                                    if (event.key === "Escape") { setStudentOpen(false); setStudentQuery(""); }
                                }}
                                className="w-full rounded-md border bg-background px-9 py-2"
                            />
                            <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                        </div>
                        {selectedStudentId && <button type="button" aria-label="Clear student selection" onClick={clearStudent} className="mt-1 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"><X className="h-3 w-3" />Clear selection</button>}
                        {studentOpen && <div id="discount-picker-options" role="listbox" className="absolute z-20 mt-1 max-h-72 w-full overflow-auto rounded-md border bg-popover p-1 shadow-lg">
                            {pickerStudents.length === 0 && <p className="px-3 py-4 text-sm text-muted-foreground">No students found</p>}
                            {pickerStudents.map((student, index) => <div key={student.id} role="option" aria-selected={student.id === selectedStudentId} onMouseDown={event => { event.preventDefault(); chooseStudent(student.id); }} className={`cursor-pointer rounded px-3 py-2 text-sm ${index === activeStudentIndex ? "bg-muted" : "hover:bg-muted/70"}`}>
                                {index === 0 || pickerStudents[index - 1]?.className !== student.className ? <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{student.className ?? "Unassigned class"}</div> : null}
                                <div className="font-medium">{formatStudent(student)}</div>
                            </div>)}
                        </div>}
                        <p className="mt-2 text-xs text-muted-foreground">{pickerStudents.length} of {setup.students.length} eligible students shown · same-name students are disambiguated by class and admission number.</p>
                    </div>}

                    {audience === "FeeStructure" && <select className={inputClass} value={structureId} onChange={event => setStructureId(event.target.value)}><option value="">Choose fee structure</option>{(setup.structures ?? []).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select>}
                    {audience === "Level" && <select className={inputClass} value={levelId} onChange={event => setLevelId(event.target.value)}><option value="">Choose level</option>{setup.levels.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select>}
                    {audience === "Class" && <select className={inputClass} value={classId} onChange={event => setClassId(event.target.value)}><option value="">Choose class</option>{setup.classes.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select>}

                    <select className={inputClass} value={termId} onChange={event => setTermId(event.target.value)}><option value="">Session-wide</option>{setup.terms.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select>

                    {selectedDefinition ? <div className="rounded-lg bg-muted p-3 text-sm">Configured fixed amount: <span className="font-semibold">{selectedDefinition.defaultAmount.toLocaleString()}</span> per student{overrideInput.trim() !== "" && overrideAmount() !== null ? <span> · override active: <span className="font-semibold">{overrideAmount()?.toLocaleString()}</span></span> : null}</div> : null}

                    {canConfigure && <div className="text-xs text-muted-foreground">
                        <label htmlFor="discount-amount-override" className="mb-1 block font-medium text-foreground">Override amount (optional)</label>
                        <input id="discount-amount-override" className={inputClass} inputMode="decimal" placeholder={selectedDefinition ? `Configured: ${selectedDefinition.defaultAmount.toLocaleString()}` : "Configured"} value={overrideInput} onChange={event => setOverrideInput(event.target.value)} />
                        <p className="mt-1">Leave empty to use the configured fixed amount. Available to users with the finance.configure permission.</p>
                    </div>}

                    <Button onClick={prepare} disabled={previewing || applying}>
                        {previewing ? <span className="inline-flex items-center gap-2"><LoaderCircle className="h-4 w-4 animate-spin" />Previewing…</span> : "Preview"}
                    </Button>

                    {preview && (
                        <div className="rounded-lg bg-muted p-3 text-sm">
                            <p><span className="font-semibold">{preview.studentCount}</span> students · <span className="font-semibold">{preview.amountPerStudent.toLocaleString()}</span> each{effectiveAmount !== null && effectiveAmount !== selectedDefinition?.defaultAmount ? " (override)" : null} · <span className="font-semibold">{preview.totalAmount.toLocaleString()}</span> total</p>
                            <p className="mt-1 text-xs text-muted-foreground">Actual amount per student will be applied exactly as shown here.</p>
                            <div className="mt-2">
                                <Button size="sm" onClick={apply} disabled={applying || !previewBody}>{applying ? <span className="inline-flex items-center gap-2"><LoaderCircle className="h-4 w-4 animate-spin" />Applying…</span> : "Confirm and apply"}</Button>
                            </div>
                        </div>
                    )}
                </div>
            </div>

            {error ? <p className="text-sm text-destructive" role="alert">{error}</p> : null}
            {message ? <p className="text-sm text-muted-foreground">{message}</p> : null}
        </section>
    </div>;
}
