import { authenticatedBackendFetch } from "@/lib/api/authenticated-backend";
import { getSessionContext } from "@/lib/auth/session";
import { renderReportCards } from "@/lib/reports/report-card";
import { toReportCard, type Preview } from "@/lib/reports/report-card-data";

const guid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const error = (message: string, status: number) => Response.json({error:message}, {status,headers});

export async function GET(request: Request) {
  const session = await getSessionContext();
  if (!session) return error("Sign in to view reports.",401);
  const q = new URL(request.url).searchParams;
  const student = q.get("studentId"), classId = q.get("classId"), term = q.get("academicTermId") ?? "";
  if (!guid.test(term) || Boolean(student) === Boolean(classId) || !guid.test(student ?? classId ?? ""))
    return error("Select one student or class and a reporting term.",400);
  let ids: string[] = student ? [student] : [];
  if (classId) {
    const roster = await authenticatedBackendFetch(`/api/reports/classes/${classId}/roster?academicTermId=${term}`);
    if (!roster?.ok) return error("Unable to access class roster.",roster?.status ?? 401);
    ids = await roster.json();
    if (!ids.length) return error("No students found for this class and term.",404);
  }
  const cards = [];
  for (const id of ids) {
    const fetchReport = (termId:string) => authenticatedBackendFetch(`/api/students/${id}/report-preview?academicTermId=${termId}`);
    const result = await fetchReport(term);
    if (!result?.ok) return error("Unable to access a report for this term.",result?.status ?? 401);
    const report: Preview = await result.json();
    if (report.studentId !== id || report.academicTermId !== term || (classId && report.classGroupId !== classId))
      return error("Report placement changed. Refresh and try again.",409);
    const previous = report.previousTermId ? await fetchReport(report.previousTermId) : null;
    let classCount = classId ? ids.length : undefined;
    if (!classId && session.permissions.includes("students.read")) {
      const roster = await authenticatedBackendFetch(`/api/reports/classes/${report.classGroupId}/roster?academicTermId=${term}`);
      if (roster?.ok) classCount = (await roster.json() as string[]).length;
    }
    cards.push({...toReportCard(report, previous?.ok ? await previous.json() : undefined), classCount});
  }
  const targetSchool = session.tenantSlug === "antioch-college";
  const pdf = await renderReportCards(cards, { logoDataUrl:session.tenantBranding.logoDataUrl,
    schoolName:targetSchool ? "ANTIOCH ROYAL COLLEGE" : session.tenantName, locality:targetSchool ? "IKOTUN" : "" });
  return new Response(new Uint8Array(pdf), { headers: { ...headers, "Content-Type":"application/pdf",
    "Content-Disposition":`${q.has("download") ? "attachment" : "inline"}; filename="${classId ? "class-report-cards" : "student-report-card"}.pdf"` } });
}
