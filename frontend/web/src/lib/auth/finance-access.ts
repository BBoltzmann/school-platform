import { cache } from "react";
import { redirect } from "next/navigation";

import { getSessionContext } from "@/lib/auth/session";

/**
 * Gates fees-management pages behind the finance.read permission.
 *
 * The portal layout already resolves the session and school context; this
 * helper keeps the finance pages consistent by redirecting users who are
 * not authorised for finance to the dashboard instead of rendering the
 * workspace. The backend still enforces permissions independently.
 */
export const requireFinanceAccess = cache(
  async (tenantSlug?: string) => {
    const session = await getSessionContext();
    if (!session) {
      redirect("/login");
    }
    if ((tenantSlug && tenantSlug !== session.tenantSlug) || !session.permissions.includes("finance.read")) {
      redirect(`/app/${encodeURIComponent(session.tenantSlug)}/dashboard`);
    }
    return session;
  },
);
