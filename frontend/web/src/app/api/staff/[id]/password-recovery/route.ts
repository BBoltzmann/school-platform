import { NextResponse } from "next/server";
import { authenticatedBackendFetch } from "@/lib/api/authenticated-backend";

const UNAVAILABLE = "Unable to reach the authentication service. Please try again later.";

async function handleParsed(response: Response) {
  const text = await response.text();
  let payload: Record<string, unknown> | null = null;
  if (text) {
    try { payload = JSON.parse(text); } catch { payload = null; }
  }
  if (payload && typeof payload === "object") {
    return NextResponse.json(payload, { status: response.status });
  }
  // The backend answered without a JSON body. Be honest about which failure that is,
  // rather than masking a forbidden/missing resource as a connectivity problem.
  if (response.status === 403) {
    return NextResponse.json(
      { status: "forbidden", message: "Your account does not have permission to send recovery instructions." },
      { status: 403 }
    );
  }
  if (response.status === 404) {
    return NextResponse.json(
      { status: "not_found", message: "Staff member was not found." },
      { status: 404 }
    );
  }
  if (response.status === 429) {
    return NextResponse.json(
      { status: "cooldown", message: "Recovery instructions were sent recently. Try again shortly." },
      { status: 429 }
    );
  }
  return NextResponse.json(
    { status: "unavailable", message: UNAVAILABLE },
    { status: response.status >= 400 ? response.status : 502 }
  );
}

export async function POST(
  _: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  try {
    const response = await authenticatedBackendFetch(
      `/api/staff/${id}/password-recovery`,
      { method: "POST", cache: "no-store" }
    );
    if (!response) {
      return NextResponse.json(
        { status: "unauthenticated", message: "Not authenticated. Sign in again." },
        { status: 401 }
      );
    }
    return await handleParsed(response);
  } catch {
    return NextResponse.json(
      { status: "unavailable", message: UNAVAILABLE },
      { status: 503 }
    );
  }
}
