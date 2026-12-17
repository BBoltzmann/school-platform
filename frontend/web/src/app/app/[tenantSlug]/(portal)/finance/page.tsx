import { SchoolCashWorkspace } from "@/components/fees/school-cash-workspace";
import { FeesOverviewWorkspace } from "@/components/fees/fees-overview";
import { getFeesSetup } from "@/lib/api/fees";
import { requireFinanceAccess } from "@/lib/auth/finance-access";

type PageProps = {
  params: Promise<{
    tenantSlug: string;
  }>;
};

export default async function FinancePage({ params }: PageProps) {
  const { tenantSlug } = await params;
  const session = await requireFinanceAccess(tenantSlug);
  const setup = await getFeesSetup();

  return (
    <main className="space-y-6">
      <header className="rounded-xl border bg-card p-5 shadow-sm">
        <h1 className="text-xl font-semibold">Finance Dashboard</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Track school income, expenditure, and fee collections. Use Fees Management for student billing actions.
        </p>
      </header>
      <SchoolCashWorkspace canConfigure={session.permissions.includes("finance.configure")} today={new Date().toISOString().slice(0, 10)} />
      <FeesOverviewWorkspace setup={setup} />
    </main>
  );
}
