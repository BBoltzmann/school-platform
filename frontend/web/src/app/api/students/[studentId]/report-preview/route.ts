import { NextResponse } from "next/server";
import { isCompatibleReportPreview, REPORT_API_MISMATCH } from "@/lib/reports/report-api-compatibility";
import { authenticatedBackendFetch } from "@/lib/api/authenticated-backend";

type Context = { params: Promise<{ studentId: string }> };

export async function GET(request: Request, context: Context) {
  const { studentId } = await context.params;
  const { searchParams } = new URL(request.url);
  const term = searchParams.get("academicTermId");
  const query = term ? `?academicTermId=${encodeURIComponent(term)}` : "";
  const response = await authenticatedBackendFetch(
    `/api/students/${encodeURIComponent(studentId)}/report-preview${query}`
  );
  if (!response) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  const body = await response.json().catch(() => ({ error: "Unable to read report response." }));
  if (response.ok && !isCompatibleReportPreview(body))
    return NextResponse.json({ error: REPORT_API_MISMATCH, code: "REPORT_API_MISMATCH" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  return NextResponse.json(body, { status: response.status, headers: { "Cache-Control": "no-store" } });
}

export async function PUT(request: Request, context: Context) {
  const { studentId } = await context.params;
  const term = new URL(request.url).searchParams.get("academicTermId") ?? "";
  const path = `/api/students/${encodeURIComponent(studentId)}/report-preview?academicTermId=${encodeURIComponent(term)}`;
  // Old APIs ignore revision tokens; refuse a save rather than let them silently
  // replace newer attendance, ratings or comments. Mixed replicas still need
  // a coordinated backend rollout: this preflight is not a database lock.
  const preflight = await authenticatedBackendFetch(path);
  if (!preflight) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  if (!preflight.ok) return NextResponse.json({ error: "Unable to verify report service compatibility." }, { status: preflight.status });
  if (!isCompatibleReportPreview(await preflight.json().catch(() => null)))
    return NextResponse.json({ error: REPORT_API_MISMATCH, code: "REPORT_API_MISMATCH" }, { status: 503 });
  const response = await authenticatedBackendFetch(path, {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: await request.text(),
  });
  if (!response) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  return new Response(response.body, { status: response.status, headers: { "Cache-Control": "no-store", "Content-Type": "application/json" } });
}
