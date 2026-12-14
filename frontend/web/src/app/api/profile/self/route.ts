import { NextResponse } from "next/server";
import { authenticatedBackendFetch } from "@/lib/api/authenticated-backend";

const UNAVAILABLE = "Unable to reach the profile service. Please try again later.";

async function handleJson(response: Response) {
  const text = await response.text();
  if (!text) {
    return null;
  }
  try {
    const payload = JSON.parse(text);
    return payload && typeof payload === "object" ? payload : null;
  } catch {
    return null;
  }
}

export async function GET() {
  try {
    const response = await authenticatedBackendFetch("/api/profile/self");
    if (!response) {
      return NextResponse.json(
        { status: "unauthenticated", message: "Not authenticated. Sign in again." },
        { status: 401 }
      );
    }
    const payload = await handleJson(response);
    if (payload) {
      return NextResponse.json(payload, { status: response.status });
    }
    if (response.status === 404) {
      return NextResponse.json(
        { status: "not_found", message: "Profile not found." },
        { status: 404 }
      );
    }
    return NextResponse.json(
      { status: "unavailable", message: UNAVAILABLE },
      { status: response.status >= 400 ? response.status : 502 }
    );
  } catch {
    return NextResponse.json(
      { status: "unavailable", message: UNAVAILABLE },
      { status: 503 }
    );
  }
}

export async function PATCH(request: Request) {
  const text = await request.text();
  try {
    const response = await authenticatedBackendFetch("/api/profile/self", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: text || undefined,
    });
    if (!response) {
      return NextResponse.json(
        { status: "unauthenticated", message: "Not authenticated. Sign in again." },
        { status: 401 }
      );
    }
    const payload = await handleJson(response);
    if (payload) {
      return NextResponse.json(payload, { status: response.status });
    }
    // The backend answered without a JSON body. Map the known failure shapes
    // to honest statuses instead of masking them as connectivity problems.
    if (response.status === 400) {
      return NextResponse.json(
        { status: "invalid", message: "Enter both a first name and a last name." },
        { status: 400 }
      );
    }
    if (response.status === 404) {
      return NextResponse.json(
        { status: "not_found", message: "This account could not be found." },
        { status: 404 }
      );
    }
    return NextResponse.json(
      { status: "unavailable", message: UNAVAILABLE },
      { status: response.status >= 400 ? response.status : 502 }
    );
  } catch {
    return NextResponse.json(
      { status: "unavailable", message: UNAVAILABLE },
      { status: 503 }
    );
  }
}
