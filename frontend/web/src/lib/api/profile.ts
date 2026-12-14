import { authenticatedBackendFetch } from "@/lib/api/authenticated-backend";

import type { SelfProfileView } from "@/types/profile";

/**
 * Fetches the personal profile of the signed-in user from the backend.
 * Returns null when the caller is unauthenticated or the profile cannot be
 * resolved — callers must surface that honestly rather than pretend it
 * loaded.
 */
export async function getSelfProfile(): Promise<SelfProfileView | null> {
  const response = await authenticatedBackendFetch("/api/profile/self");

  if (!response || !response.ok) {
    return null;
  }

  try {
    return (await response.json()) as SelfProfileView;
  } catch {
    return null;
  }
}
