import { CarryForwardWorkspace } from "@/components/fees/carry-forward-workspace";
import { FeesPageHeader } from "@/components/fees/fees-page-header";
import { getFeesSetup } from "@/lib/api/fees";
import { requireFinanceAccess } from "@/lib/auth/finance-access";

export default async function CarryForwardPage({ params }: { params: Promise<{ tenantSlug: string }> }) {
  const { tenantSlug } = await params;
  await requireFinanceAccess(tenantSlug);
  const setup = await getFeesSetup();
  return <div className="space-y-6"><FeesPageHeader tenantSlug={tenantSlug} sessionName={setup.currentSession?.name} /><CarryForwardWorkspace sessionId={setup.currentSession?.id} sessionName={setup.currentSession?.name} termId={setup.terms[0]?.id} terms={setup.terms} students={setup.students} /></div>;
}
