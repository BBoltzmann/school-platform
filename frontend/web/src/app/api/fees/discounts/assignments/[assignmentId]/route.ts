import { NextResponse } from "next/server";
import { authenticatedBackendFetch } from "@/lib/api/authenticated-backend";

const validId = /^[0-9a-f-]{36}$/i;

export async function PUT(request: Request, { params }: { params: Promise<{ assignmentId: string }> }) {
  const { assignmentId } = await params;
  if (!validId.test(assignmentId)) return NextResponse.json({ error: "Invalid discount assignment id." }, { status: 400 });
  const response = await authenticatedBackendFetch(`/api/fees/discounts/assignments/${assignmentId}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: await request.text() });
  if (!response) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  return NextResponse.json(await response.json(), { status: response.status });
}

export async function POST(request: Request, { params }: { params: Promise<{ assignmentId: string }> }) {
  const { assignmentId } = await params;
  if (!validId.test(assignmentId)) return NextResponse.json({ error: "Invalid discount assignment id." }, { status: 400 });
  const response = await authenticatedBackendFetch(`/api/fees/discounts/assignments/${assignmentId}/reverse`, { method: "POST", headers: { "Content-Type": "application/json" }, body: await request.text() });
  if (!response) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  return NextResponse.json(await response.json(), { status: response.status });
}
