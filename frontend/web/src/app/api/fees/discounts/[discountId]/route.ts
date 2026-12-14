import { NextResponse } from "next/server";
import { authenticatedBackendFetch } from "@/lib/api/authenticated-backend";

export async function POST(_request: Request, { params }: { params: Promise<{ discountId: string }> }) {
  const { discountId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(discountId)) return NextResponse.json({ error: "Invalid discount id." }, { status: 400 });
  const response = await authenticatedBackendFetch(`/api/fees/discounts/${discountId}/deactivate`, { method: "POST" });
  if (!response) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  return NextResponse.json(await response.json(), { status: response.status });
}

export async function PUT(request: Request, { params }: { params: Promise<{ discountId: string }> }) {
  const { discountId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(discountId)) return NextResponse.json({ error: "Invalid discount id." }, { status: 400 });
  const response = await authenticatedBackendFetch(`/api/fees/discounts/${discountId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: await request.text(),
  });
  if (!response) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  return NextResponse.json(await response.json(), { status: response.status });
}
