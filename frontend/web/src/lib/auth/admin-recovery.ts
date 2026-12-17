// Shared, pure decision logic for the admin staff-recovery card. The BFF route
// and the client form both consume this so a "sent" outcome is only ever shown
// when the provider accepted the message.

/** Hard bound for the backend call inside the BFF route. The backend's own
 *  send is bounded by its own limit (EMAIL_SEND_TIMEOUT_SECONDS, default 20s,
 *  ceiling 25s); this is the honest 504 that keeps a stalled backend from
 *  hanging the page. */
export const ADMIN_RECOVERY_TIMEOUT_MS = 30_000;

/** Client-side safety net. The BFF route's bound is 30s; the form allows the
 *  route's honest 504 to arrive first, then aborts as a backstop. */
export const ADMIN_RECOVERY_CLIENT_TIMEOUT_MS = ADMIN_RECOVERY_TIMEOUT_MS + 5_000;

export type AdminRecoveryStatus =
  | "sent"
  | "cooldown"
  | "not_eligible"
  | "unavailable"
  | "not_found"
  | "forbidden"
  | "unauthenticated"
  | "timeout"
  | "unreachable";

export const ADMIN_RECOVERY_MESSAGES: Record<AdminRecoveryStatus, string> = {
  sent: "Recovery instructions were emailed to the registered email for this staff member. The staff member should enter the six-digit code at the staff reset page.",
  cooldown: "Recovery instructions were sent recently. Try again shortly.",
  not_eligible: "Recovery instructions could not be sent right now.",
  unavailable: "Recovery instructions could not be delivered. Check the email provider configuration and try again.",
  not_found: "Staff member was not found.",
  forbidden: "Your account does not have permission to send recovery instructions.",
  unauthenticated: "You need to sign in again.",
  timeout: "The send took too long. Please try again shortly.",
  unreachable: "The authentication service is unreachable. Please try again later.",
};

/** True for the abort/timeout signals raised by AbortSignal.timeout and the
 *  fetch that carries them, which are distinct from a genuine network failure. */
export function isAbortLike(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error.name === "TimeoutError" || error.name === "AbortError")
  );
}

export type AdminRecoveryOutcome = {
  /** The honest status to display. "sent" is only ever returned when success
   *  is genuine — i.e. the provider accepted the message. */
  status: AdminRecoveryStatus;
  /** Success — the provider accepted the message. Never inferred. */
  success: boolean;
  message: string;
  warning: string | null;
};

/**
 * Decides what the admin card may show. The success message is only trusted
 * when the backend answered 2xx with an explicit status: "sent"; anything else
 * is a failure or an honest non-success status, and the backend's own message
 * (which is already sanitized) is preserved when present.
 */
export function adminRecoveryOutcome(
  payload: Record<string, unknown> | null | undefined,
  responseOk: boolean
): AdminRecoveryOutcome {
  if (!payload || typeof payload !== "object" || typeof payload.status !== "string") {
    return {
      status: "unavailable",
      success: false,
      message: ADMIN_RECOVERY_MESSAGES.unavailable,
      warning: null,
    };
  }
  const status = payload.status as AdminRecoveryStatus;
  const success = responseOk === true && status === "sent";
  const backendMessage = typeof payload.message === "string" ? payload.message : undefined;
  return {
    status: success ? "sent" : status,
    success,
    message:
      success
        ? (backendMessage ?? ADMIN_RECOVERY_MESSAGES.sent)
        : (backendMessage ?? ADMIN_RECOVERY_MESSAGES[status] ?? ADMIN_RECOVERY_MESSAGES.unavailable),
    warning: typeof payload.warning === "string" ? payload.warning : null,
  };
}
