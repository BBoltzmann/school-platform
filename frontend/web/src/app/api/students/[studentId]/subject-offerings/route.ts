import { NextResponse } from "next/server";
import { authenticatedBackendFetch } from "@/lib/api/authenticated-backend";

type Context = { params: Promise<{ studentId: string }> };

export async function GET(request: Request, context: Context) {
  const { studentId } = await context.params;
  const query = new URL(request.url).searchParams;
  return await authenticatedBackendFetch(`/api/students/${encodeURIComponent(studentId)}/subject-offerings?${query}`) ??
    NextResponse.json({ error: "Not authenticated." }, { status: 401 });
}

export async function POST(request: Request, context: Context) {
  const { studentId } = await context.params;
  return await authenticatedBackendFetch(`/api/students/${encodeURIComponent(studentId)}/subject-offerings`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: await request.text(),
  }) ?? NextResponse.json({ error: "Not authenticated." }, { status: 401 });
}
