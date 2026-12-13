import { redirect } from "next/navigation";

import { requireFinanceAccess } from "@/lib/auth/finance-access";

type PageProps = {
  params: Promise<{
    tenantSlug: string;
  }>;
};

/**
 * Preserves the older Finance URL (/app/<tenant>/finance) for links and
 * bookmarks still in use. The intended finance destination is Fees
 * Management; the finance permission and school context are enforced
 * before redirecting.
 */
export default async function FinancePage({ params }: PageProps) {
  const { tenantSlug } = await params;
  const session = await requireFinanceAccess(tenantSlug);
  redirect(`/app/${session.tenantSlug}/fees-management`);
}
