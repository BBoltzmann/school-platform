import { redirect } from "next/navigation";
import { NextSessionBilling } from "@/components/fees/next-session-billing";
import { FeesPageHeader } from "@/components/fees/fees-page-header";
import { getFeesSetup } from "@/lib/api/fees";
import { requireFinanceAccess } from "@/lib/auth/finance-access";

export default async function NextSessionPage({ params }: { params: Promise<{ tenantSlug: string }> }) {
  const { tenantSlug } = await params;
  const session = await requireFinanceAccess(tenantSlug);
  if (!session.permissions.includes("finance.configure")) redirect(`/app/${encodeURIComponent(session.tenantSlug)}/fees-management`);
  const setup = await getFeesSetup();
  return <div className="space-y-5"><FeesPageHeader tenantSlug={tenantSlug} sessionName={setup.currentSession?.name} /><h2 className="text-xl font-semibold">Next Session Billing</h2><NextSessionBilling setup={setup} /></div>;
}
