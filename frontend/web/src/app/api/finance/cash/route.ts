import { NextResponse } from "next/server";
import { authenticatedBackendFetch } from "@/lib/api/authenticated-backend";

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const response = await authenticatedBackendFetch(`/api/finance/cash?${query}`);
  return response ?? NextResponse.json({ error: "Not authenticated." }, { status: 401 });
}

export async function POST(request: Request) {
  const response = await authenticatedBackendFetch("/api/finance/cash", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: await request.text(),
  });
  return response ?? NextResponse.json({ error: "Not authenticated." }, { status: 401 });
}
