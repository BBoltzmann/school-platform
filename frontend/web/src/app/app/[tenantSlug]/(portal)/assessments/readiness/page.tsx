import { redirect } from "next/navigation";
import { getSessionContext } from "@/lib/auth/session";
import { getAssessmentSetup } from "@/lib/api/assessments";
import { AssessmentReadinessWorkspace } from "@/components/assessments/assessment-readiness-workspace";
export default async function ReadinessPage({ params }: { params: Promise<{ tenantSlug: string }> }) {
  const { tenantSlug } = await params;
  const session = await getSessionContext();
  if (!session?.permissions.includes("academics.configure")) redirect(`/app/${tenantSlug}/dashboard`);
  return <AssessmentReadinessWorkspace setup={await getAssessmentSetup()} tenantSlug={tenantSlug} />;
}
