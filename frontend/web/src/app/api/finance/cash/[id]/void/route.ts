import { NextResponse } from "next/server";
import { authenticatedBackendFetch } from "@/lib/api/authenticated-backend";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const response = await authenticatedBackendFetch(`/api/finance/cash/${encodeURIComponent(id)}/void`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: await request.text(),
  });
  return response ?? NextResponse.json({ error: "Not authenticated." }, { status: 401 });
}
