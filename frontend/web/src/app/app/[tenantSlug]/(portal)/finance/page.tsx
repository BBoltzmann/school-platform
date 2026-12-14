import { FeesOverviewWorkspace } from "@/components/fees/fees-overview";
import { getFeesSetup } from "@/lib/api/fees";
import { requireFinanceAccess } from "@/lib/auth/finance-access";

type PageProps = {
  params: Promise<{
    tenantSlug: string;
  }>;
};

/** Read-only Finance dashboard; billing actions remain in Fees Management. */
export default async function FinancePage({ params }: PageProps) {
  const { tenantSlug } = await params;
  await requireFinanceAccess(tenantSlug);
  const setup = await getFeesSetup();

  return (
    <main className="space-y-6">
      <header className="rounded-xl border bg-card p-5 shadow-sm">
        <h1 className="text-xl font-semibold">Finance Dashboard</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Read-only billing and collections overview. Use Fees Management for billing actions.
        </p>
      </header>
      <FeesOverviewWorkspace setup={setup} />
    </main>
  );
}
