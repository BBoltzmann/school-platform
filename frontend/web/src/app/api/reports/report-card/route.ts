import { authenticatedBackendFetch } from "@/lib/api/authenticated-backend";
import { getSessionContext } from "@/lib/auth/session";
import { renderReportCards } from "@/lib/reports/report-card";
import { toReportCard, type Preview } from "@/lib/reports/report-card-data";
import { isCompatibleReportPreview, REPORT_API_MISMATCH } from "@/lib/reports/report-api-compatibility";
import { reportPositions } from "@/lib/reports/report-ranking";

const guid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const error = (message: string, status: number) => Response.json({error:message}, {status,headers});

// Reject malformed or duplicate rosters rather than inflating class counts or
// generating duplicate report pages. Failed optional rosters remain unavailable.
async function readRoster(response: Response): Promise<string[] | null> {
  try {
    const value: unknown = await response.json();
    if (!Array.isArray(value) || !value.every(id => typeof id === "string" && guid.test(id))) return null;
    const ids = value.map(id => id.toLowerCase());
    return new Set(ids).size === ids.length ? value : null;
  } catch {
    return null;
  }
}

export async function GET(request: Request) {
  const session = await getSessionContext();
  if (!session) return error("Sign in to view reports.",401);
  const q = new URL(request.url).searchParams;
  const student = q.get("studentId"), classId = q.get("classId"), term = q.get("academicTermId") ?? "";
  if (!guid.test(term) || Boolean(student) === Boolean(classId) || !guid.test(student ?? classId ?? ""))
    return error("Select one student or class and a reporting term.",400);
  const fetchReport = (id:string, termId:string) => authenticatedBackendFetch(`/api/students/${id}/report-preview?academicTermId=${termId}`);
  let ids: string[] = student ? [student] : [];
  if (classId) {
    const roster = await authenticatedBackendFetch(`/api/reports/classes/${classId}/roster?academicTermId=${term}`);
    if (!roster?.ok) return error("Unable to access class roster.",roster?.status ?? 401);
    const exportIds = await readRoster(roster);
    if (!exportIds) return error("Invalid class roster. Refresh and try again.",502);
    ids = exportIds;
    if (!ids.length) return error("No students found for this class and term.",404);
  }
  const previews: Preview[] = [];
  for (const id of ids) {
    const result = await fetchReport(id,term);
    if (!result?.ok) return error("Unable to access a report for this term.",result?.status ?? 401);
    const report: Preview = await result.json();
    if (!isCompatibleReportPreview(report)) return error(REPORT_API_MISMATCH,503);
    if (report.studentId !== id || report.academicTermId !== term || (classId && report.classGroupId !== classId))
      return error("Report placement changed. Refresh and try again.",409);
    previews.push(report);
  }
  const targetClass = previews[0].classGroupId;
  // Historical exports retain all statuses. Class count and position share
  // the Active + Suspended roster; other statuses do not count. Use one read
  // so the two population figures cannot disagree between roster requests.
  let rankingIds: string[] | null = null;
  if (session.permissions.includes("students.read")) {
    const roster = await authenticatedBackendFetch(`/api/reports/classes/${targetClass}/ranking-roster?academicTermId=${term}`);
    if (roster?.ok) rankingIds = await readRoster(roster);
  }
  const eligibleIds = new Set(rankingIds ?? []);
  const eligibleStatus = (status: unknown) => typeof status === "string" && ["active", "suspended"].includes(status.trim().toLowerCase());
  const cohort = previews.filter(p => eligibleIds.has(p.studentId));
  let cohortComplete = rankingIds !== null && eligibleIds.size === rankingIds.length;
  if (cohortComplete && cohort.some(p => !eligibleStatus(p.status))) cohortComplete = false;
  if (cohortComplete && rankingIds) {
    const loaded = new Set(cohort.map(p=>p.studentId));
    for (const id of rankingIds.filter(id=>!loaded.has(id))) {
      const response = await fetchReport(id,term);
      if (!response?.ok) { cohortComplete = false; break; }
      const peer: Preview = await response.json();
      if (!isCompatibleReportPreview(peer) || peer.studentId !== id || peer.academicTermId !== term ||
          peer.classGroupId !== targetClass || !eligibleStatus(peer.status)) { cohortComplete = false; break; }
      cohort.push(peer);
    }
  }
  const cohortCards = cohort.map(report=>({studentId:report.studentId, ...toReportCard(report)}));
  // Subject-selection warnings must not suppress positions derived from the
  // displayed totals. Keep blocking unsafe data or unavailable history.
  if (cohortCards.some(card=>card.invalidMarks || card.historicalMembershipUnconfirmed)) cohortComplete = false;
  const positions = cohortComplete ? reportPositions(cohortCards) : new Map<string, number | null>();
  // Separate reads are not transactional, so every published position is provisional.
  const positionProvisional = cohortComplete;
  const cards = [];
  for (const report of previews) {
    const hasPreviousColumn = report.academicTermSortOrder === 2 || report.academicTermSortOrder === 3;
    const previous = hasPreviousColumn && report.previousTermId ? await fetchReport(report.studentId,report.previousTermId) : null;
    const previousReport = previous?.ok ? await previous.json() : undefined;
    if (previousReport && !isCompatibleReportPreview(previousReport)) return error(REPORT_API_MISMATCH,503);
    cards.push({...toReportCard(report, previousReport),
      classCount:rankingIds?.length, rankingCount:rankingIds?.length, positionInClass:positions.get(report.studentId) ?? null,
      positionProvisional: positionProvisional && positions.get(report.studentId) != null});
  }
  const pdf = await renderReportCards(cards, { logoDataUrl:session.tenantBranding.logoDataUrl,
    schoolName:session.tenantName, address:session.tenantBranding.address,
    phone:session.tenantBranding.contactPhone, email:session.tenantBranding.contactEmail });
  return new Response(new Uint8Array(pdf), { headers: { ...headers, "Content-Type":"application/pdf",
    "Content-Disposition":`${q.has("download") ? "attachment" : "inline"}; filename="${classId ? "class-report-cards" : "student-report-card"}.pdf"` } });
}
