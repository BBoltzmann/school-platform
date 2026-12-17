import { notFound } from "next/navigation";

import { FeesPageHeader } from "@/components/fees/fees-page-header";
import { StudentAccountsWorkspace } from "@/components/fees/student-accounts-workspace";
import { getFeesSetup } from "@/lib/api/fees";
import { requireFinanceAccess } from "@/lib/auth/finance-access";

type PageProps = {
  searchParams: Promise<{ studentId?: string | string[] }>;
  params: Promise<{
    tenantSlug: string;
  }>;
};

export default async function StudentAccountsPage({
  params,
  searchParams,
}: PageProps) {
  const {
    tenantSlug,
  } = await params;

  const session = await requireFinanceAccess(tenantSlug);

  const setup =
    await getFeesSetup();

  const { studentId } = await searchParams;
  if (studentId !== undefined && (typeof studentId !== "string" || !setup.students.some(student => student.id === studentId))) {
    notFound();
  }

  return (
    <div className="space-y-6">
      <FeesPageHeader
        tenantSlug={tenantSlug}
        sessionName={
          setup.currentSession?.name
        }
      />

      <StudentAccountsWorkspace
        key={studentId ?? "all-students"}
        setup={setup}
        scopedStudentId={studentId}
        canConfigure={session.permissions.includes("finance.configure")}
      />
    </div>
  );
}
