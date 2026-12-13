import { NextResponse } from "next/server";
import { authenticatedBackendFetch } from "@/lib/api/authenticated-backend";

const EMPTY_CONFIRM = "The new password and confirmation do not match.";
const INVALID_PASSWORD = "Use 12–128 characters, including a letter and a number.";

export async function POST(request: Request) {
  let body: {
    currentPassword?: unknown;
    newPassword?: unknown;
    confirmPassword?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  const currentPassword = typeof body.currentPassword === "string" ? body.currentPassword : "";
  const newPassword = typeof body.newPassword === "string" ? body.newPassword : "";
  const confirmPassword = typeof body.confirmPassword === "string" ? body.confirmPassword : "";

  const hasLetter = /[a-zA-Z]/.test(newPassword);
  const hasDigit = /[0-9]/.test(newPassword);
  if (newPassword.length < 12 || newPassword.length > 128 || !hasLetter || !hasDigit) {
    return NextResponse.json({ error: INVALID_PASSWORD }, { status: 400 });
  }
  if (newPassword !== confirmPassword) {
    return NextResponse.json({ error: EMPTY_CONFIRM }, { status: 400 });
  }
  if (!currentPassword) {
    return NextResponse.json({ error: "Enter your current password to continue." }, { status: 400 });
  }

  const response = await authenticatedBackendFetch(
    "/api/auth/change-password",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ currentPassword, newPassword, confirmPassword }),
      cache: "no-store",
    }
  );

  if (!response) {
    return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  }

  const payload = await response.json().catch(() => ({}));
  if (response.status === 401) {
    return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  }
  if (response.status === 429) {
    return NextResponse.json(
      { error: "Too many attempts. Please try again later." },
      { status: 429 }
    );
  }

  const status = typeof payload?.status === "string" ? payload.status : "unavailable";
  const message = typeof payload?.message === "string" ? payload.message : "Unable to change your password.";
  return NextResponse.json({ status, message }, { status: response.status });
}
