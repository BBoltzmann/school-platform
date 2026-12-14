import { NextResponse } from "next/server";
import { authenticatedBackendFetch } from "@/lib/api/authenticated-backend";
export async function GET(request: Request) {
  const response = await authenticatedBackendFetch(`/api/assessments/readiness/report${new URL(request.url).search}`);
  if (!response) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  return NextResponse.json(await response.json().catch(() => ({ error: "Invalid server response." })), { status: response.status });
}
