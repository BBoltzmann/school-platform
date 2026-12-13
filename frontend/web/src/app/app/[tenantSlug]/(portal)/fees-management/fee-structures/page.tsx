import { FeeStructuresWorkspace } from "@/components/fees/fee-structures-workspace";
import { FeesPageHeader } from "@/components/fees/fees-page-header";
import { getFeesSetup } from "@/lib/api/fees";
import { requireFinanceAccess } from "@/lib/auth/finance-access";

type PageProps = {
  params: Promise<{
    tenantSlug: string;
  }>;
};

export default async function FeeStructuresPage({
  params,
}: PageProps) {
  const {
    tenantSlug,
  } = await params;

  await requireFinanceAccess(tenantSlug);

  const setup =
    await getFeesSetup();

  return (
    <div className="space-y-6">
      <FeesPageHeader
        tenantSlug={tenantSlug}
        sessionName={
          setup.currentSession
            ?.name
        }
      />

      <FeeStructuresWorkspace
        setup={setup}
      />
    </div>
  );
}
