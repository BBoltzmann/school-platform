"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  BookOpenCheck,
  CheckCircle2,
  ClipboardList,
  Download,
  LoaderCircle,
  Plus,
  Save,
  Trash2,
  X,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { TermScheduleNotice } from "@/components/academics/term-schedule-notice";

import type {
  Assessment,
  AssessmentGradebook,
  AssessmentScoreSheet,
  AssessmentSetup,
  AssessmentReadiness,
} from "@/types/assessments";

const ASSESSMENT_TYPES = [
  "Test",
  "Assignment",
  "Homework",
  "Project",
  "Quiz",
  "Exam",
  "Other",
];

export function AssessmentWorkspace({
  setup,
  allowedPairs,
  initialSelection,
  initialTermId,
  allowDelete = true,
}: {
  setup: AssessmentSetup;
  allowedPairs?: ReadonlyArray<{ classGroupId: string; subjectId: string }>;
  initialSelection?: { classGroupId: string; subjectId: string };
  allowDelete?: boolean;
  initialTermId?: string;
}) {
  const [
    academicTermId,
    setAcademicTermId,
  ] = useState(
    initialTermId ?? setup.terms[0]?.id ?? ""
  );

  const [
    classGroupId,
    setClassGroupId,
  ] = useState(
    initialSelection?.classGroupId ?? setup.classes[0]?.id ?? ""
  );

  const [
    subjectId,
    setSubjectId,
  ] = useState(
    initialSelection?.subjectId ?? (allowedPairs
      ? allowedPairs.find((pair) => pair.classGroupId === setup.classes[0]?.id)?.subjectId
      : setup.subjects[0]?.id) ?? ""
  );

  const [readiness, setReadiness] = useState<AssessmentReadiness | null>(null);

  const [
    assessments,
    setAssessments,
  ] = useState<Assessment[]>([]);

  const [
    gradebook,
    setGradebook,
  ] = useState<
    AssessmentGradebook | null
  >(null);

  const [
    scoreSheet,
    setScoreSheet,
  ] = useState<
    AssessmentScoreSheet | null
  >(null);

  const [
    scores,
    setScores,
  ] = useState<
    Record<string, string>
  >({});

  const [
    showCreate,
    setShowCreate,
  ] = useState(false);

  const [
    loading,
    setLoading,
  ] = useState(false);

  // A failed fetch must never be displayed as an empty gradebook.
  const [loadStatus, setLoadStatus] = useState<
    "idle" | "loading" | "ready" | "error"
  >("idle");
  const loadRequest = useRef(0);

  const [
    saving,
    setSaving,
  ] = useState(false);

  const [
    error,
    setError,
  ] = useState<
    string | null
  >(null);

  const [
    notice,
    setNotice,
  ] = useState<
    string | null
  >(null);

  const [
    assessmentType,
    setAssessmentType,
  ] = useState("Test");

  const [
    assessmentTitle,
    setAssessmentTitle,
  ] = useState("");

  const [
    maximumScore,
    setMaximumScore,
  ] = useState("20");

  const [
    weightPercentage,
    setWeightPercentage,
  ] = useState("10");

  const visibleSubjects = allowedPairs
    ? setup.subjects.filter((subject) =>
        allowedPairs.some((pair) =>
          pair.classGroupId === classGroupId && pair.subjectId === subject.id))
    : setup.subjects;

  const selectionComplete = Boolean(
    academicTermId && classGroupId && subjectId &&
    (!allowedPairs || allowedPairs.some((pair) =>
      pair.classGroupId === classGroupId && pair.subjectId === subjectId))
  );

  useEffect(() => {
    // Coalesce selection updates within the same turn and ignore obsolete work.
    const selectionRequest = ++loadRequest.current;
    queueMicrotask(() => {
      if (selectionRequest !== loadRequest.current) return;
      if (!selectionComplete) {
        setAssessments([]);
        setGradebook(null);
        setScoreSheet(null);
        setLoadStatus("idle");
        setError(null);
        setLoading(false);
        return;
      }
      void loadWorkspace();
    });
    return () => { loadRequest.current += 1; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [academicTermId, classGroupId, subjectId]);

  async function loadWorkspace() {
    const requestId = ++loadRequest.current;
    setLoading(true);
    setLoadStatus("loading");
    setError(null);
    setNotice(null);
    setScoreSheet(null);
    setReadiness(null);
    setAssessments([]);
    setGradebook(null);

    try {
      const query = new URLSearchParams({
        academicTermId,
        classGroupId,
        subjectId,
      });

      const assessmentResponse = await fetch(
        `/api/assessments?${query}`,
        { cache: "no-store" },
      );
      const assessmentResult: unknown = await assessmentResponse.json().catch(() => null);

      if (requestId !== loadRequest.current) return;
      if (!assessmentResponse.ok) {
        throw new Error(assessmentFetchError(assessmentResponse.status, "assessments", assessmentResult));
      }
      if (!Array.isArray(assessmentResult)) {
        throw new Error("The server returned an invalid assessment list. Try again or contact the school administrator.");
      }

      const readinessResponse = await fetch(`/api/assessments/readiness?${query}`, { cache: "no-store" });
      const readinessResult = await readinessResponse.json().catch(() => null);
      if (requestId !== loadRequest.current) return;
      if (!readinessResponse.ok) throw new Error(assessmentFetchError(readinessResponse.status, "assessment readiness", readinessResult));
      if (readinessResult && Array.isArray(readinessResult.reasons)) setReadiness(readinessResult);

      // No configured assessments is a valid, successful response.
      if (assessmentResult.length === 0) {
        setLoadStatus("ready");
        return;
      }

      const gradebookResponse = await fetch(
        `/api/assessments/gradebook?${query}`,
        { cache: "no-store" },
      );
      const gradebookResult: unknown = await gradebookResponse.json().catch(() => null);
      if (requestId !== loadRequest.current) return;
      if (!gradebookResponse.ok) {
        throw new Error(assessmentFetchError(gradebookResponse.status, "gradebook", gradebookResult));
      }
      if (!isGradebookResponse(gradebookResult)) {
        throw new Error("The server returned an invalid gradebook. Try again or contact the school administrator.");
      }

      // Publish the list and counts together: never show partial/stale totals.
      setAssessments(assessmentResult as Assessment[]);
      setGradebook(gradebookResult);
      setLoadStatus("ready");
    } catch (exception) {
      if (requestId !== loadRequest.current) return;
      setLoadStatus("error");
      setAssessments([]);
      setGradebook(null);
      setError(
        exception instanceof TypeError
          ? "Could not reach the assessment service. Check your connection and try again."
          : exception instanceof Error
            ? exception.message
            : "Unable to load assessments. Please try again.",
      );
    } finally {
      if (requestId === loadRequest.current) setLoading(false);
    }
  }

  async function createAssessment() {
    const max =
      Number(maximumScore);

    const weight =
      Number(weightPercentage);

    if (
      !assessmentTitle.trim()
    ) {
      setError(
        "Enter an assessment title."
      );
      return;
    }

    if (
      !Number.isFinite(max) ||
      max <= 0
    ) {
      setError(
        "Maximum score must be greater than zero."
      );
      return;
    }

    if (
      !Number.isFinite(weight) ||
      weight <= 0 ||
      weight > 100
    ) {
      setError(
        "Weight must be between 0 and 100%."
      );
      return;
    }

    setSaving(true);
    setError(null);
    setNotice(null);

    try {
      const response =
        await fetch(
          "/api/assessments",
          {
            method: "POST",
            headers: {
              "Content-Type":
                "application/json",
            },
            body: JSON.stringify({
              academicTermId,
              classGroupId,
              subjectId,
              type:
                assessmentType,
              title:
                assessmentTitle.trim(),
              maximumScore: max,
              weightPercentage:
                weight,
            }),
          }
        );

      const result =
        await response.json();

      if (!response.ok) {
        throw new Error(
          result.error ??
            "Unable to create assessment."
        );
      }

      setAssessmentTitle("");
      setMaximumScore("20");
      setWeightPercentage("10");
      setAssessmentType("Test");
      setShowCreate(false);

      setNotice(
        "Assessment created."
      );

      await loadWorkspace();

      await openScoreSheet(
        result.id
      );
    } catch (exception) {
      setError(
        exception instanceof Error
          ? exception.message
          : "Unable to create assessment."
      );
    } finally {
      setSaving(false);
    }
  }

  async function openScoreSheet(
    assessmentId: string
  ) {
    setLoading(true);
    setError(null);
    setNotice(null);

    try {
      const response =
        await fetch(
          `/api/assessments/${assessmentId}/scores`
        );

      const result =
        await response.json();

      if (!response.ok) {
        throw new Error(
          result.error ??
            "Unable to load score sheet."
        );
      }

      const sheet =
        result as AssessmentScoreSheet;

      setScoreSheet(sheet);

      const initialScores:
        Record<string, string> =
        {};

      for (
        const student
        of sheet.students
      ) {
        initialScores[
          student.studentId
        ] =
          student.rawScore ===
          null
            ? ""
            : String(
                student.rawScore
              );
      }

      setScores(
        initialScores
      );
    } catch (exception) {
      setError(
        exception instanceof Error
          ? exception.message
          : "Unable to load score sheet."
      );
    } finally {
      setLoading(false);
    }
  }

  function updateScore(studentId: string, value: string) {
    setScores((current) => ({ ...current, [studentId]: value }));
  }

  async function saveScores() {
    if (!scoreSheet) {
      return;
    }

    const max =
      scoreSheet.assessment
        .maximumScore;

    for (
      const student
      of scoreSheet.students
    ) {
      const value =
        scores[
          student.studentId
        ] ?? "";

      if (
        value.trim() === ""
      ) {
        continue;
      }

      const numeric =
        Number(value);

      if (
        !Number.isFinite(
          numeric
        ) ||
        numeric < 0 ||
        numeric > max
      ) {
        setError(
          `${student.studentName}: score must be between 0 and ${max}.`
        );
        return;
      }
    }

    setSaving(true);
    setError(null);
    setNotice(null);

    try {
      const response =
        await fetch(
          `/api/assessments/${scoreSheet.assessment.id}/scores`,
          {
            method: "PUT",
            headers: {
              "Content-Type":
                "application/json",
            },
            body: JSON.stringify({
              expectedRevision: scoreSheet.revision,
              scores:
                scoreSheet.students.map(
                  (student) => {
                    const value =
                      scores[
                        student
                          .studentId
                      ] ?? "";

                    return {
                      studentId:
                        student.studentId,
                      rawScore:
                        value.trim() ===
                        ""
                          ? null
                          : Number(
                              value
                            ),
                    };
                  }
                ),
            }),
          }
        );

      const result =
        await response.json();

      if (!response.ok) {
        throw new Error(
          result.error ??
            "Unable to save scores."
        );
      }

      setScoreSheet(
        result
      );
      setScores(Object.fromEntries((result as AssessmentScoreSheet).students.map(student =>
        [student.studentId, student.rawScore === null ? "" : String(student.rawScore)])));

      setNotice(
        "Scores saved."
      );

      await refreshGradebook();
    } catch (exception) {
      setError(
        exception instanceof Error
          ? exception.message
          : "Unable to save scores."
      );
    } finally {
      setSaving(false);
    }
  }

  async function deleteAssessment(
    assessment: Assessment
  ) {
    const confirmed =
      window.confirm(
        `Delete "${assessment.title}"? Existing scores for this assessment will no longer contribute to the result.`
      );

    if (!confirmed) {
      return;
    }

    setSaving(true);
    setError(null);

    try {
      const response =
        await fetch(
          `/api/assessments/${assessment.id}`,
          {
            method: "DELETE",
          }
        );

      if (!response.ok) {
        let result:
          | {
              error?: string;
            }
          | undefined;

        try {
          result =
            await response.json();
        } catch {
          // No JSON.
        }

        throw new Error(
          result?.error ??
            "Unable to delete assessment."
        );
      }

      if (
        scoreSheet
          ?.assessment.id ===
        assessment.id
      ) {
        setScoreSheet(null);
      }

      setNotice(
        "Assessment removed."
      );

      await loadWorkspace();
    } catch (exception) {
      setError(
        exception instanceof Error
          ? exception.message
          : "Unable to delete assessment."
      );
    } finally {
      setSaving(false);
    }
  }

  async function refreshGradebook() {
    const query =
      new URLSearchParams({
        academicTermId,
        classGroupId,
        subjectId,
      });

    const response =
      await fetch(
        `/api/assessments/gradebook?${query}`
      );

    const result =
      await response.json();

    if (response.ok && isGradebookResponse(result)) {
      setGradebook(result);
    } else {
      setError("Scores were saved, but the updated gradebook could not be reloaded. Refresh the page to verify the totals.");
    }
  }

  const enteredScores = gradebook
    ? gradebook.students.reduce(
        (sum, student) =>
          sum + student.scores.filter((score) => score.rawScore !== null && score.rawScore !== undefined).length,
        0,
      )
    : 0;
  const expectedScores = gradebook
    ? gradebook.students.length * gradebook.assessments.length
    : 0;
  const missingScores = Math.max(0, expectedScores - enteredScores);

  const configuredWeight =
    assessments.reduce(
      (sum, item) =>
        sum +
        Number(
          item.weightPercentage
        ),
      0
    );

  const selectedClass =
    setup.classes.find(
      (item) =>
        item.id ===
        classGroupId
    );

  const selectedSubject =
    setup.subjects.find(
      (item) =>
        item.id === subjectId
    );

  const currentContribution =
    useMemo(() => {
      if (!scoreSheet) {
        return {};
      }

      const result: Record<
        string,
        {
          percentage:
            number | null;
          contribution:
            number | null;
        }
      > = {};

      const max =
        scoreSheet.assessment
          .maximumScore;

      const weight =
        scoreSheet.assessment
          .weightPercentage;

      for (
        const student
        of scoreSheet.students
      ) {
        const value =
          scores[
            student.studentId
          ] ?? "";

        if (
          value.trim() === ""
        ) {
          result[
            student.studentId
          ] = {
            percentage: null,
            contribution: null,
          };

          continue;
        }

        const raw =
          Number(value);

        if (
          !Number.isFinite(raw)
        ) {
          result[
            student.studentId
          ] = {
            percentage: null,
            contribution: null,
          };

          continue;
        }

        result[
          student.studentId
        ] = {
          percentage:
            round2(
              (raw / max) *
                100
            ),
          contribution:
            round2(
              (raw / max) *
                weight
            ),
        };
      }

      return result;
    }, [
      scoreSheet,
      scores,
    ]);

  return (
    <div className="space-y-6">
      {academicTermId && <TermScheduleNotice termId={academicTermId} />}
      <section className="rounded-xl border bg-card p-5 shadow-sm">
        <div className="grid gap-4 lg:grid-cols-3">
          <Field
            label="Academic Term"
          >
            <select
              value={
                academicTermId
              }
              onChange={(
                event
              ) =>
                setAcademicTermId(
                  event.target
                    .value
                )
              }
              className="h-10 w-full rounded-md border bg-background px-3 text-sm"
            >
              {setup.terms.map(
                (term) => (
                  <option
                    key={term.id}
                    value={
                      term.id
                    }
                  >
                    {term.name}
                  </option>
                )
              )}
            </select>
          </Field>

          <Field label="Class">
            <select
              value={
                classGroupId
              }
              onChange={(event) => {
                const nextClassId = event.target.value;
                setClassGroupId(nextClassId);
                if (allowedPairs) {
                  setSubjectId(allowedPairs.find(
                    (pair) => pair.classGroupId === nextClassId)?.subjectId ?? "");
                }
              }}
              className="h-10 w-full rounded-md border bg-background px-3 text-sm"
            >
              {setup.classes.map(
                (item) => (
                  <option
                    key={item.id}
                    value={
                      item.id
                    }
                  >
                    {
                      item.academicLevelName
                    }{" "}
                    —{" "}
                    {item.name}
                  </option>
                )
              )}
            </select>
          </Field>

          <Field label="Subject">
            <select
              value={subjectId}
              onChange={(
                event
              ) =>
                setSubjectId(
                  event.target
                    .value
                )
              }
              className="h-10 w-full rounded-md border bg-background px-3 text-sm"
            >
              {visibleSubjects.map(
                (item) => (
                  <option
                    key={item.id}
                    value={
                      item.id
                    }
                  >
                    {item.name}
                  </option>
                )
              )}
            </select>
          </Field>
        </div>
      </section>

      {allowedPairs && allowedPairs.length === 0 && (
        <p className="rounded-lg border bg-muted/20 p-4 text-sm text-muted-foreground">
          No active teaching assignments were found for the current academic session.
          Ask your school administrator to assign you to a class and subject.
        </p>
      )}

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {error}
        </div>
      )}

      {notice && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 p-4 text-sm text-green-700">
          <CheckCircle2 className="h-4 w-4" />
          {notice}
        </div>
      )}

      <section className="overflow-hidden rounded-xl border bg-card shadow-sm">
        <div className="flex flex-col gap-3 border-b p-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-semibold">
              Assessments
            </h2>

            <p className="mt-1 text-xs text-muted-foreground">
              {selectedClass
                ? `${selectedClass.academicLevelName} — ${selectedClass.name}`
                : "Select class"}
              {selectedSubject
                ? ` · ${selectedSubject.name}`
                : ""}
            </p>
          </div>

          <Button
            type="button"
            onClick={() =>
              setShowCreate(
                true
              )
            }
            disabled={
              !selectionComplete || loadStatus !== "ready" || loading
            }
            className="bg-tenant-primary text-black hover:bg-tenant-primary/90"
          >
            <Plus className="mr-2 h-4 w-4" />
            Add Assessment
          </Button>
        </div>

        <div className="grid gap-3 border-b p-5 sm:grid-cols-4" aria-label="Assessment completion overview">
          <Metric label="Assessments configured" value={loadStatus === "ready" ? String(assessments.length) : "—"} />
          <Metric label="Weight configured" value={loadStatus === "ready" ? `${formatNumber(configuredWeight)}%` : "—"} />
          <Metric label="Scores entered" value={loadStatus === "ready" && gradebook ? `${enteredScores}/${expectedScores}` : "—"} />
          <Metric label="Scores missing" value={loadStatus === "ready" && gradebook ? String(missingScores) : "—"} />
        </div>
        {loadStatus === "ready" && assessments.length > 0 && (
          <p className="border-b px-5 py-3 text-sm text-muted-foreground">
            {configuredWeight === 100
              ? "Assessment weights total 100%. Check that every student has a recorded mark before treating results as complete."
              : `${formatNumber(Math.max(0, 100 - configuredWeight))}% of assessment weight remains unconfigured.`}
            {gradebook && ` ${missingScores} score entr${missingScores === 1 ? "y" : "ies"} still missing for this class and subject.`}
          </p>
        )}
        {loadStatus === "error" && (
          <div className="space-y-3 px-5 py-10 text-center" role="status">
            <p className="font-medium">Assessment data could not be loaded.</p>
            <p className="text-sm text-muted-foreground">No assessment or score totals are shown until the request succeeds. This does not mean saved data has been deleted.</p>
            <Button type="button" variant="outline" onClick={() => void loadWorkspace()}>
              Retry loading assessments
            </Button>
          </div>
        )}
        {loadStatus === "idle" && (
          <p className="px-5 py-8 text-center text-sm text-muted-foreground">Select an academic term, class and subject to load assessments.</p>
        )}

        {showCreate && (
          <div className="border-b bg-muted/20 p-5">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h3 className="font-medium">
                  New Assessment
                </h3>

                <p className="mt-1 text-xs text-muted-foreground">
                  Maximum score is
                  what the work is
                  marked over. Weight
                  is how much it
                  contributes to the
                  final result.
                </p>
              </div>

              <button
                type="button"
                onClick={() =>
                  setShowCreate(
                    false
                  )
                }
                className="rounded-md p-2 hover:bg-muted"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
              <Field label="Type">
                <select
                  value={
                    assessmentType
                  }
                  onChange={(
                    event
                  ) =>
                    setAssessmentType(
                      event.target
                        .value
                    )
                  }
                  className="h-10 w-full rounded-md border bg-background px-3 text-sm"
                >
                  {ASSESSMENT_TYPES.map(
                    (type) => (
                      <option
                        key={
                          type
                        }
                        value={
                          type
                        }
                      >
                        {type}
                      </option>
                    )
                  )}
                </select>
              </Field>

              <Field label="Title">
                <input
                  value={
                    assessmentTitle
                  }
                  onChange={(
                    event
                  ) =>
                    setAssessmentTitle(
                      event.target
                        .value
                    )
                  }
                  placeholder="e.g. Test 1"
                  className="h-10 w-full rounded-md border bg-background px-3 text-sm"
                />
              </Field>

              <Field label="Maximum Score">
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={
                    maximumScore
                  }
                  onChange={(
                    event
                  ) =>
                    setMaximumScore(
                      event.target
                        .value
                    )
                  }
                  className="h-10 w-full rounded-md border bg-background px-3 text-sm"
                />
              </Field>

              <Field label="Weight (%)">
                <input
                  type="number"
                  min="0.01"
                  max="100"
                  step="0.01"
                  value={
                    weightPercentage
                  }
                  onChange={(
                    event
                  ) =>
                    setWeightPercentage(
                      event.target
                        .value
                    )
                  }
                  className="h-10 w-full rounded-md border bg-background px-3 text-sm"
                />
              </Field>
            </div>

            <div className="mt-4">
              <Button
                type="button"
                onClick={
                  createAssessment
                }
                disabled={saving}
              >
                {saving ? (
                  <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Plus className="mr-2 h-4 w-4" />
                )}

                Create Score Sheet
              </Button>
            </div>
          </div>
        )}

        {loadStatus === "loading" ? (
          <div className="flex justify-center gap-3 py-12" role="status">
            <LoaderCircle className="h-6 w-6 animate-spin text-muted-foreground" />
            <span className="text-sm text-muted-foreground">Loading saved assessments and marks…</span>
          </div>
        ) : loadStatus !== "ready" ? null : assessments.length ===
          0 ? (
          <div className="py-12 text-center">
            <ClipboardList className="mx-auto h-9 w-9 text-muted-foreground" />

            <h3 className="mt-3 font-medium">
              No assessment components have been configured for this class and subject.
            </h3>

            <p className="mt-1 text-sm text-muted-foreground">
              Add a test,
              assignment, project,
              quiz or final exam.
            </p>
          </div>
        ) : (
          <div className="divide-y">
            {assessments.map(
              (assessment) => (
                <div
                  key={
                    assessment.id
                  }
                  className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">
                        {
                          assessment.title
                        }
                      </span>

                      <span className="rounded-full bg-muted px-2 py-1 text-xs text-muted-foreground">
                        {
                          assessment.type
                        }
                      </span>
                    </div>

                    {gradebook && (() => {
                      const entered = gradebook.students.filter((student) =>
                        student.scores.some((score) =>
                          score.assessmentId === assessment.id && score.rawScore !== null && score.rawScore !== undefined,
                        ),
                      ).length;
                      return (
                        <p className="mt-2 text-sm font-medium">
                          {entered} of {gradebook.students.length} students scored · {gradebook.students.length - entered} pending
                        </p>
                      );
                    })()}
                    <div className="mt-2 text-xs text-muted-foreground">
                      Marked over{" "}
                      {formatNumber(
                        assessment.maximumScore
                      )}
                      {" · "}
                      Weight{" "}
                      {formatNumber(
                        assessment.weightPercentage
                      )}
                      %
                    </div>
                  </div>

                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={loading}
                      onClick={() =>
                        openScoreSheet(
                          assessment.id
                        )
                      }
                    >
                      Enter Scores
                    </Button>

                    {allowDelete && (
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => deleteAssessment(assessment)}
                        aria-label={`Delete ${assessment.title}`}
                      >
                        <Trash2 className="h-4 w-4 text-red-500" />
                      </Button>
                    )}
                  </div>
                </div>
              )
            )}
          </div>
        )}
      </section>

      {readiness && readiness.reasons.some(reason => ["no_active_students", "missing_parallel_choices", "conflicting_choices", "parallel_group_draft"].includes(reason)) && (
        <div role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
          {readiness.activeStudents === 0 ? "There are no active enrolled students in this class and session." :
            readiness.reasons.includes("missing_parallel_choices") ?
              `${readiness.unresolvedStudents} student choice(s) need administrator review. Existing marks are preserved, but unconfirmed subjects cannot be edited.` :
              readiness.reasons.includes("conflicting_choices") ? "Some parallel-subject choices conflict with saved marks. Ask your school administrator to review them." :
              readiness.reasons.includes("parallel_group_draft") ? "This parallel group is a draft. Your school administrator must confirm all student choices before activation." : null}
        </div>
      )}
      {scoreSheet && scoreSheet.students.length === 0 && (
        <div role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm">
          {scoreSheet.readiness?.reasons.includes("no_active_students")
            ? "There are no active enrolled students in this class and session."
            : scoreSheet.readiness?.reasons.includes("missing_parallel_choices")
              ? "No students are currently assigned to this subject alternative. Your school administrator must complete the class’s parallel-subject choices."
              : "No students are currently assigned to this subject alternative. Ask your school administrator to review the recorded choices."}
        </div>
      )}
      {scoreSheet && (
        <section className="overflow-hidden rounded-xl border bg-card shadow-sm">
          <div className="flex flex-col gap-3 border-b p-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="font-semibold">
                {
                  scoreSheet
                    .assessment
                    .title
                }{" "}
                Score Sheet
              </h2>

              <p className="mt-1 text-xs text-muted-foreground">
                Maximum{" "}
                {formatNumber(
                  scoreSheet
                    .assessment
                    .maximumScore
                )}
                {" · "}
                Weight{" "}
                {formatNumber(
                  scoreSheet
                    .assessment
                    .weightPercentage
                )}
                %
              </p>
            </div>

            <Button
              type="button"
              onClick={
                saveScores
              }
              disabled={saving || !scoreSheet.students.length}
              className="bg-tenant-primary text-black hover:bg-tenant-primary/90"
            >
              {saving ? (
                <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Save className="mr-2 h-4 w-4" />
              )}

              Save Scores
            </Button>
          </div>

          {/* On phones, entering one score per student is easier than scrolling a wide table. */}
          <div className="divide-y md:hidden">
            {scoreSheet.students.map((student) => {
              const calculated = currentContribution[student.studentId];
              return (
                <div key={student.studentId} className="space-y-3 p-4">
                  <div>
                    <div className="font-medium">{student.studentName}</div>
                    <div className="text-xs text-muted-foreground">{student.admissionNumber}</div>
                  </div>
                  <label className="block text-sm font-medium" htmlFor={`mobile-score-${student.studentId}`}>
                    Raw score (maximum {formatNumber(scoreSheet.assessment.maximumScore)})
                  </label>
                  <input
                    id={`mobile-score-${student.studentId}`}
                    type="number"
                    inputMode="decimal"
                    min="0"
                    max={scoreSheet.assessment.maximumScore}
                    step="0.01"
                    value={scores[student.studentId] ?? ""}
                    onChange={(event) => updateScore(student.studentId, event.target.value)}
                    className="h-11 w-full rounded-md border bg-background px-3 text-base"
                  />
                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div className="rounded-md bg-muted/40 p-2">
                      <span className="block text-muted-foreground">Percentage</span>
                      <strong className="mt-1 block text-sm">
                        {calculated?.percentage == null ? "—" : `${formatNumber(calculated.percentage)}%`}
                      </strong>
                    </div>
                    <div className="rounded-md bg-muted/40 p-2">
                      <span className="block text-muted-foreground">Weighted mark</span>
                      <strong className="mt-1 block text-sm">
                        {calculated?.contribution == null ? "—" : `${formatNumber(calculated.contribution)} / ${formatNumber(scoreSheet.assessment.weightPercentage)}`}
                      </strong>
                    </div>
                  </div>
                </div>
              );
            })}
            <div className="p-4">
              <Button
                type="button"
                onClick={saveScores}
                disabled={saving || !scoreSheet.students.length}
                className="w-full bg-tenant-primary text-black hover:bg-tenant-primary/90"
              >
                {saving ? <LoaderCircle className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                Save Scores
              </Button>
            </div>
          </div>
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[780px] text-sm">
              <thead className="border-b bg-muted/30 text-left">
                <tr>
                  <th className="px-4 py-3 font-medium">
                    Student
                  </th>

                  <th className="px-4 py-3 font-medium">
                    Admission No.
                  </th>

                  <th className="px-4 py-3 font-medium">
                    Raw Score
                  </th>

                  <th className="px-4 py-3 font-medium">
                    Percentage
                  </th>

                  <th className="px-4 py-3 font-medium">
                    Contribution
                  </th>
                </tr>
              </thead>

              <tbody className="divide-y">
                {scoreSheet.students.map(
                  (student) => {
                    const calculated =
                      currentContribution[
                        student
                          .studentId
                      ];

                    return (
                      <tr
                        key={
                          student.studentId
                        }
                      >
                        <td className="px-4 py-3 font-medium">
                          {
                            student.studentName
                          }
                        </td>

                        <td className="px-4 py-3 text-muted-foreground">
                          {
                            student.admissionNumber
                          }
                        </td>

                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            <input
                              type="number"
                              min="0"
                              max={
                                scoreSheet
                                  .assessment
                                  .maximumScore
                              }
                              step="0.01"
                              value={
                                scores[
                                  student
                                    .studentId
                                ] ??
                                ""
                              }
                              onChange={(event) => updateScore(student.studentId, event.target.value)}
                              className="h-9 w-24 rounded-md border bg-background px-2"
                            />

                            <span className="text-xs text-muted-foreground">
                              /{" "}
                              {formatNumber(
                                scoreSheet
                                  .assessment
                                  .maximumScore
                              )}
                            </span>
                          </div>
                        </td>

                        <td className="px-4 py-3">
                          {calculated?.percentage ===
                          null
                            ? "—"
                            : `${formatNumber(
                                calculated?.percentage ??
                                  0
                              )}%`}
                        </td>

                        <td className="px-4 py-3 font-medium">
                          {calculated?.contribution ===
                          null
                            ? "—"
                            : `${formatNumber(
                                calculated?.contribution ??
                                  0
                              )} / ${formatNumber(
                                scoreSheet
                                  .assessment
                                  .weightPercentage
                              )}`}
                        </td>
                      </tr>
                    );
                  }
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <GradebookPanel
        gradebook={gradebook}
      />
    </div>
  );
}

function GradebookPanel({
  gradebook,
}: {
  gradebook:
    | AssessmentGradebook
    | null;
}) {
  if (!gradebook) {
    return null;
  }

  return (
    <section className="overflow-hidden rounded-xl border bg-card shadow-sm">
      <div className="flex flex-col gap-3 border-b p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <BookOpenCheck className="h-5 w-5" />

            <h2 className="font-semibold">
              Subject Gradebook
            </h2>
          </div>

          <p className="mt-1 text-xs text-muted-foreground">
            {
              gradebook.classGroupName
            }
            {" · "}
            {
              gradebook.subjectName
            }
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <a
            href={`/api/assessments/gradebook/export?${new URLSearchParams({
              academicTermId: gradebook.academicTermId,
              classGroupId: gradebook.classGroupId,
              subjectId: gradebook.subjectId,
            })}`}
            download="subject-gradebook.xlsx"
            className="inline-flex h-9 items-center gap-2 rounded-md border px-3 text-sm font-medium hover:bg-muted"
          >
            <Download className="h-4 w-4" />
            Export Excel (draft)
          </a>
        <div
          className={
            gradebook.isComplete
              ? "rounded-full bg-green-50 px-3 py-1.5 text-xs font-medium text-green-700"
              : "rounded-full bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-700"
          }
        >
          {formatNumber(
            gradebook.configuredWeightTotal
          )}
          /100% configured
        </div>
        </div>
      </div>

      {!gradebook.students.length && (
        <p role="status" className="p-5">No eligible students. Check active class enrolments and individual parallel-subject selections.</p>
      )}
      <p className="px-5 pt-3 text-xs text-muted-foreground">Subtotals are provisional weighted sums, not published final results. Missing marks are not zero.</p>
      {gradebook.assessments.length > 0 && !gradebook.assessments.some(a => a.type?.trim().toLowerCase() === "exam") && (
        <p role="status" className="px-5 pt-3 text-sm text-amber-700">No active Exam component is configured. Review this subject’s assessment types before treating any total as complete.</p>
      )}
      <p className="px-5 pt-3 text-xs text-muted-foreground md:hidden">Review each student’s scores below without horizontal scrolling.</p>
      {/* On phones the entire gradebook must be readable without sideways scrolling. */}
      <div className="divide-y md:hidden" aria-label="Subject gradebook by student">
        {gradebook.students.map((student) => {
          const completed = gradebook.assessments.filter((assessment) =>
            student.scores.some((score) =>
              score.assessmentId === assessment.assessmentId && score.rawScore != null
            )
          ).length;
          return (
            <article key={student.studentId} className="min-w-0 space-y-3 p-4">
              <div className="flex min-w-0 items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="break-words font-semibold">{student.studentName}</h3>
                  <p className="text-xs text-muted-foreground">{student.admissionNumber}</p>
                  {student.isEligible === false && <p className="text-xs text-amber-700">Historical marks — subject selection requires review</p>}
                </div>
                <div className="shrink-0 text-right">
                  <p className="text-xl font-bold tabular-nums">{formatNumber(student.totalWeightedScore)}</p>
                  <p className="text-[11px] text-muted-foreground">Weighted subtotal · draft</p>
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                {completed} of {gradebook.assessments.length} assessment scores entered
                {completed !== gradebook.assessments.length ? " · Incomplete" : ""}
              </p>
              <dl className="space-y-2">
                {gradebook.assessments.map((assessment) => {
                  const score = student.scores.find((item) => item.assessmentId === assessment.assessmentId);
                  const hasScore = score?.rawScore != null;
                  return (
                    <div key={assessment.assessmentId} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-3 rounded-lg border px-3 py-2">
                      <div className="min-w-0">
                        <dt className="break-words text-sm font-medium">{assessment.title}</dt>
                        <dd className="text-xs text-muted-foreground">
                          Weight {formatNumber(assessment.weightPercentage)}% · Maximum {formatNumber(assessment.maximumScore)}
                        </dd>
                      </div>
                      <div className="shrink-0 text-right tabular-nums">
                        <p className="text-sm font-semibold">
                          {score?.rawScore == null ? "Not entered" : `${formatNumber(score.rawScore)}/${formatNumber(assessment.maximumScore)}`}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {hasScore && score.weightedContribution != null
                            ? `${formatNumber(score.weightedContribution)} weighted`
                            : "Pending"}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </dl>
            </article>
          );
        })}
      </div>
      <div className="hidden max-w-full overflow-x-auto overscroll-x-contain md:block" role="region" aria-label="Scrollable subject gradebook" tabIndex={0}>
        <table className="w-full min-w-[900px] text-sm">
          <thead className="border-b bg-muted/30">
            <tr>
              <th className="sticky left-0 bg-muted/30 px-4 py-3 text-left font-medium">
                Student
              </th>

              {gradebook.assessments.map(
                (assessment) => (
                  <th
                    key={
                      assessment.assessmentId
                    }
                    className="px-4 py-3 text-center font-medium"
                  >
                    <div>
                      {
                        assessment.title
                      }
                    </div>

                    <div className="mt-1 text-[11px] font-normal text-muted-foreground">
                      {
                        assessment.weightPercentage
                      }
                      %
                    </div>
                  </th>
                )
              )}

              <th className="px-4 py-3 text-center font-semibold">
                Weighted subtotal (draft)
              </th>
            </tr>
          </thead>

          <tbody className="divide-y">
            {gradebook.students.map(
              (student) => (
                <tr
                  key={
                    student.studentId
                  }
                >
                  <td className="sticky left-0 bg-card px-4 py-3">
                    <div className="font-medium">
                      {
                        student.studentName
                      }
                    </div>

                    <div className="mt-1 text-xs text-muted-foreground">
                      {
                        student.admissionNumber
                      }
                    </div>
                    {student.isEligible === false && <div className="text-xs text-amber-700">Historical marks — selection requires review</div>}
                  </td>

                  {gradebook.assessments.map(
                    (assessment) => {
                      const score =
                        student.scores.find(
                          (
                            item
                          ) =>
                            item.assessmentId ===
                            assessment.assessmentId
                        );

                      return (
                        <td
                          key={
                            assessment.assessmentId
                          }
                          className="px-4 py-3 text-center"
                        >
                          {score?.weightedContribution ===
                            null ||
                          score?.weightedContribution ===
                            undefined
                            ? "—"
                            : formatNumber(
                                score.weightedContribution
                              )}
                        </td>
                      );
                    }
                  )}

                  <td className="px-4 py-3 text-center text-base font-bold">
                    {formatNumber(
                      student.totalWeightedScore
                    )}
                  </td>
                </tr>
              )
            )}
          </tbody>
        </table>
      </div>

      {!gradebook.isComplete && (
        <div className="border-t bg-amber-50 px-5 py-3 text-sm text-amber-700">
          The result is not yet
          complete. Assessment weights
          must total 100% before final
          term results can be
          published.
        </div>
      )}
    </section>
  );
}

function assessmentFetchError(status: number, resource: string, result: unknown): string {
  const detail = result && typeof result === "object" && "error" in result
    && typeof result.error === "string" ? ` ${result.error}` : "";
  if (status === 401) return `Cannot load ${resource} (HTTP 401). Your session may have expired; sign in again.`;
  if (status === 403) return `Cannot load ${resource} (HTTP 403). This account is not authorised for the selected class or subject.`;
  if (status === 404) return `Cannot load ${resource} (HTTP 404). The API route is unavailable in this deployment.`;
  if (status >= 500) return `Cannot load ${resource} (HTTP ${status}). The assessment service returned a server error; ask the administrator to check backend logs.`;
  return `Cannot load ${resource} (HTTP ${status}).${detail}`;
}

function isGradebookResponse(value: unknown): value is AssessmentGradebook {
  return Boolean(value && typeof value === "object" && "students" in value && Array.isArray(value.students)
    && value.students.every((student: unknown) => student && typeof student === "object" && "scores" in student && Array.isArray(student.scores))
    && "assessments" in value && Array.isArray(value.assessments));
}

function Field({
  label,
  children,
}: {
  label: string;
  children:
    React.ReactNode;
}) {
  return (
    <label className="block space-y-2">
      <span className="block text-sm font-medium">{label}</span>
      {children}
    </label>
  );
}

function Metric({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  return (
    <div className="rounded-lg border p-4">
      <div className="text-xs text-muted-foreground">
        {label}
      </div>

      <div className="mt-2 text-xl font-bold">
        {value}
      </div>
    </div>
  );
}

function round2(
  value: number
) {
  return Math.round(
    value * 100
  ) / 100;
}

function formatNumber(
  value: number
) {
  return new Intl.NumberFormat(
    "en-GB",
    {
      maximumFractionDigits:
        2,
    }
  ).format(value);
}
