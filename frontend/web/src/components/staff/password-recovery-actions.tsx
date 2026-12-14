"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";

type RecoveryResult = {
  status: string;
  message: string;
  warning?: string | null;
};

function messageFor(status: string, fallback: string): string {
  if (status === "unauthenticated") return "You need to sign in again.";
  if (status === "forbidden") return "Your account does not have permission to send recovery instructions.";
  if (status === "not_found") return "Staff member was not found.";
  if (status === "cooldown") return "Recovery instructions were sent recently. Try again shortly.";
  return fallback;
}

export function PasswordRecoveryActions({ staffId }: { staffId: string }) {
  const [result, setResult] = useState<RecoveryResult | null>(null);
  const [sending, setSending] = useState(false);
  const [networkError, setNetworkError] = useState(false);

  async function send() {
    setSending(true);
    setNetworkError(false);
    setResult(null);
    try {
      const response = await fetch(`/api/staff/${staffId}/password-recovery`, {
        method: "POST",
      });
      const payload = await response.json().catch(() => ({}));
      const status = typeof payload?.status === "string" ? payload.status : "unavailable";
      setResult({
        status,
        message: messageFor(status, typeof payload?.message === "string" ? payload.message : "The authentication service is unavailable. Please try again later."),
        warning: typeof payload?.warning === "string" ? payload.warning : null,
      });
    } catch {
      setNetworkError(true);
    } finally {
      setSending(false);
    }
  }

  const tone =
    result?.status === "sent"
      ? "border-green-200 bg-green-50 text-green-800"
      : result?.status === "cooldown"
        ? "border-amber-200 bg-amber-50 text-amber-800"
        : "border-red-200 bg-red-50 text-red-800";

  const title =
    result?.status === "sent"
      ? "Instructions sent"
      : result?.status === "cooldown"
        ? "Not sent right now"
        : "Could not send";

  return (
    <section className="rounded-xl border bg-card p-5 shadow-sm">
      <div className="mb-3">
        <h2 className="font-semibold">Password Recovery</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Email this staff member a one-time code to reset their password. The
          code goes to the staff member&apos;s registered email and is never
          shown here.
        </p>
      </div>

      <Button type="button" size="sm" onClick={() => void send()} disabled={sending}>
        {sending ? "Sending…" : "Send recovery instructions"}
      </Button>

      {networkError && (
        <p role="alert" className="mt-3 text-sm text-red-700">
          The authentication service is unreachable. Please try again later.
        </p>
      )}

      {result && (
        <div role={result.status === "sent" ? "status" : "alert"} className={`mt-3 rounded-md border p-3 text-sm ${tone}`}>
          <div className="font-medium">{title}</div>
          <div className="mt-1">{result.message}</div>
          {result.warning && (
            <div className="mt-2 border-t pt-2 text-xs">{result.warning}</div>
          )}
        </div>
      )}

      <p className="mt-3 text-xs text-muted-foreground">
        Staff members can also self-service a reset from the staff login page.
        Administrators never see staff passwords or recovery codes.
      </p>
    </section>
  );
}
