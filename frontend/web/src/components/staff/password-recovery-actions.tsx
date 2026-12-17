"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  ADMIN_RECOVERY_MESSAGES,
  ADMIN_RECOVERY_CLIENT_TIMEOUT_MS,
  adminRecoveryOutcome,
  isAbortLike,
} from "@/lib/auth/admin-recovery";

type RecoveryResult = {
  status: string;
  success: boolean;
  message: string;
  warning: string | null;
};

function titleFor(status: string, success: boolean): string {
  if (success) return "Instructions sent";
  if (status === "cooldown") return "Not sent right now";
  return "Could not send";
}

export function PasswordRecoveryActions({ staffId }: { staffId: string }) {
  const [result, setResult] = useState<RecoveryResult | null>(null);
  const [sending, setSending] = useState(false);
  const [networkError, setNetworkError] = useState<null | "timeout" | "unreachable">(null);

  async function send() {
    setSending(true);
    setNetworkError(null);
    setResult(null);
    try {
      const response = await fetch(`/api/staff/${staffId}/password-recovery`, {
        method: "POST",
        // Bounded wait: a stalled provider or backend must not hang the card
        // in "Sending…" forever. The backend's own send is already capped.
        signal: AbortSignal.timeout(ADMIN_RECOVERY_CLIENT_TIMEOUT_MS),
      });
      const payload = await response.json().catch(() => null);
      const outcome = adminRecoveryOutcome(payload, response.ok);
      setResult({
        status: outcome.status,
        success: outcome.success,
        message: outcome.message,
        warning: outcome.warning,
      });
    } catch (error) {
      setNetworkError(isAbortLike(error) ? "timeout" : "unreachable");
    } finally {
      setSending(false);
    }
  }

  const tone = result?.success
    ? "border-green-200 bg-green-50 text-green-800"
    : result?.status === "cooldown"
      ? "border-amber-200 bg-amber-50 text-amber-800"
      : "border-red-200 bg-red-50 text-red-800";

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

      {networkError === "timeout" && (
        <p role="alert" className="mt-3 text-sm text-red-700">{ADMIN_RECOVERY_MESSAGES.timeout}</p>
      )}
      {networkError === "unreachable" && (
        <p role="alert" className="mt-3 text-sm text-red-700">{ADMIN_RECOVERY_MESSAGES.unreachable}</p>
      )}

      {result && (
        <div
          role={result.success ? "status" : "alert"}
          className={`mt-3 rounded-md border p-3 text-sm ${tone}`}
        >
          <div className="font-medium">{titleFor(result.status, result.success)}</div>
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
