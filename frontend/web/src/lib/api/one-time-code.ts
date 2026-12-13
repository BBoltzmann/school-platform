import { getBackendUrl } from "@/lib/api/backend-url";

/**
 * Backend feature gate for the staff one-time-code recovery flow.
 *
 * Vercel applies master automatically while Railway may not have the updated
 * API deployed yet. The staff login page uses this check to hide the reset
 * link until the backend answers 200; the reset page must never advertise a
 * flow that its API cannot serve.
 */
export async function oneTimeCodeAvailable(): Promise<boolean> {
  try {
    const response = await fetch(`${getBackendUrl()}/api/auth/one-time-code/health`, {
      cache: "no-store",
      signal: AbortSignal.timeout(5_000),
    });
    return response.ok;
  } catch {
    return false;
  }
}
