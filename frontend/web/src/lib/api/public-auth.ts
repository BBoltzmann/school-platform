import { NextResponse } from "next/server";
import { getBackendUrl } from "@/lib/api/backend-url";
import { RECOVERY_MESSAGE, ONE_TIME_CODE_MESSAGE, SIGNUP_MESSAGE } from "@/lib/auth/recovery";

type Action = "direct-password-reset" | "forgot-password" | "reset-password" | "setup" | "signup" | "one-time-code-request" | "one-time-code-reset";
const errors: Record<Action, string> = {
  "direct-password-reset": "Unable to change password. Check the recovery details and password requirements.",
  "forgot-password": "Check your email address and school slug.",
  "reset-password": "This reset link is invalid or expired, or the password does not meet the requirements. Request a new link if needed.",
  setup: "This administrator setup link is invalid or expired. Request a new invitation.",
  signup: "Check the school details and password requirements.",
  "one-time-code-request": "Check your email address and school slug.",
  "one-time-code-reset": "This one-time code is invalid or expired, or the password does not meet the requirements. Request a new code if needed.",
};

// Action → backend route. The staff one-time-code flow has its own backend pair
// and is never the shared operator code path.
const backendRoutes: Record<Action, string> = {
  "direct-password-reset": "direct-password-reset",
  "forgot-password": "forgot-password",
  "reset-password": "reset-password",
  setup: "setup",
  signup: "signup",
  "one-time-code-request": "one-time-code/request",
  "one-time-code-reset": "one-time-code/reset",
};

export async function publicAuthPost(request: Request, action: Action) {
  if (action === "signup" && process.env.ALLOW_PUBLIC_SCHOOL_SIGNUP !== "true") {
    return NextResponse.json({ error: "Public school creation is unavailable." }, { status: 404 });
  }
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }
  let body;
  try {
    body = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Invalid request");
    // The staff one-time-code flow forwards only the fields it licenses; unknown
    // fields (including any shared operator code) are dropped before the backend is called.
    if (action === "one-time-code-request") {
      body = { email: body.email, tenantSlug: body.tenantSlug };
    } else if (action === "one-time-code-reset") {
      body = { email: body.email, tenantSlug: body.tenantSlug, code: body.code, newPassword: body.newPassword };
    }
  } catch {
    return NextResponse.json({ error: errors[action] }, { status: 400 });
  }
  let apiUrl;
  try {
    apiUrl = getBackendUrl();
  } catch {
    console.error("Authentication configuration error: check SCHOOL_PLATFORM_API_URL.");
    return NextResponse.json({ error: "The authentication service is unavailable. Please try again later." }, { status: 503 });
  }
  try {
    const response = await fetch(`${apiUrl}/api/auth/${backendRoutes[action]}`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body), cache: "no-store", signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
      const status = [400, 404, 409, 429].includes(response.status) ? response.status : 502;
      const error = status === 429 ? "Too many attempts. Please try again later."
        : status === 409 && action === "signup" ? "This school slug is unavailable. Choose a different slug."
        : status === 404 && action === "direct-password-reset" ? "Password recovery is currently unavailable. Contact your administrator."
        : status === 404 && action === "signup" ? "Public school creation is unavailable."
        : status === 400 ? errors[action]
        : "The authentication service is unavailable. Please try again later.";
      return NextResponse.json({ error }, { status });
    }
    if (action === "reset-password" || action === "direct-password-reset" || action === "setup" || action === "one-time-code-reset") {
      const result = await response.json();
      if (typeof result?.tenantSlug !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(result.tenantSlug)) {
        throw new Error("Invalid reset response");
      }
      const nextResponse = NextResponse.json({ tenantSlug: result.tenantSlug });
      // Require a fresh login after recovery, including when another user was signed in.
      nextResponse.cookies.set("school_platform_token", "", {
        httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 0,
      });
      return nextResponse;
    }
    const message = action === "forgot-password" ? RECOVERY_MESSAGE : action === "one-time-code-request" ? ONE_TIME_CODE_MESSAGE : SIGNUP_MESSAGE;
    return NextResponse.json({ message });
  } catch {
    console.error("Authentication backend request failed", { action });
    return NextResponse.json({ error: "The authentication service is unavailable. Please try again later." }, { status: 502 });
  }
}
