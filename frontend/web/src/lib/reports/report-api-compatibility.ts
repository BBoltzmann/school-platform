// The browser and PDF renderer require the revision-aware, five-point report API.
// Older APIs can ignore revision tokens and silently overwrite newer data, and
// don't support the term closing-date endpoint. Do not infer capability from a
// successful HTTP response or fall back to the old write contract.
export function isCompatibleReportPreview(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const report = value as Record<string, unknown>;
  const nullableRevision = (key: string) => Object.hasOwn(report, key) &&
    (report[key] === null || typeof report[key] === "string");
  return nullableRevision("teacherRevision") && nullableRevision("detailsRevision") &&
    nullableRevision("principalRevision") && nullableRevision("gradeRevision") &&
    nullableRevision("closingDateRevision") && typeof report.academicTermSortOrder === "number" &&
    typeof report.historyUnconfirmed === "boolean" && Array.isArray(report.subjects);
}

export const REPORT_API_MISMATCH = "The report service is running an older version. An administrator must update the backend before reports can be edited or generated. No report data was changed.";
