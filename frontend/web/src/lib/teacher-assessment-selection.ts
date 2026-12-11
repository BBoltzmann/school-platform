import type { AssessmentSetup } from "@/types/assessments";

type Pair = { classGroupId: string; subjectId: string };
type Query = { classGroupId?: string | string[]; subjectId?: string | string[] };

// Only use an exact pair returned by the authenticated setup endpoint. A stale
// or tampered URL must not silently open another class's gradebook.
export function resolveTeacherAssessmentSelection(query: Query, allowed: ReadonlyArray<Pair>, setup: AssessmentSetup):
  { kind: "default" } | { kind: "invalid" } | { kind: "selected"; pair: Pair } {
  if (query.classGroupId === undefined && query.subjectId === undefined) return { kind: "default" };
  if (typeof query.classGroupId !== "string" || typeof query.subjectId !== "string") return { kind: "invalid" };
  const pair = allowed.find(item => item.classGroupId === query.classGroupId && item.subjectId === query.subjectId);
  if (!pair || !setup.classes.some(item => item.id === pair.classGroupId) || !setup.subjects.some(item => item.id === pair.subjectId)) return { kind: "invalid" };
  return { kind: "selected", pair };
}
