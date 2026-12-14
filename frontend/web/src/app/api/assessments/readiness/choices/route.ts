import { NextResponse } from "next/server";
import { authenticatedBackendFetch } from "@/lib/api/authenticated-backend";
export async function PUT(request: Request) {
  const response = await authenticatedBackendFetch(`/api/assessments/readiness/choices${new URL(request.url).search}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(await request.json()) });
  if (!response) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  return NextResponse.json(await response.json().catch(() => ({ error: "Invalid server response." })), { status: response.status });
}
