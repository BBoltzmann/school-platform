import { notFound } from "next/navigation";
import { StaffPortalReset } from "@/components/auth/staff-portal-reset";
import { getSchoolBranding } from "@/lib/school-branding";

export default async function StaffResetPasswordPage({ params }: { params: Promise<{ schoolSlug: string }> }) {
  const { schoolSlug } = await params;
  const branding = await getSchoolBranding(schoolSlug);
  if (!branding) notFound();
  return <StaffPortalReset schoolSlug={schoolSlug} branding={branding} />;
}
