import { notFound } from "next/navigation";
import { SchoolPortalLogin } from "@/components/auth/school-portal-login";
import { getSchoolBranding } from "@/lib/school-branding";
import { oneTimeCodeAvailable } from "@/lib/api/one-time-code";

export default async function SchoolStaffLoginPage({ params, searchParams }: { params: Promise<{ schoolSlug: string }>; searchParams: Promise<{ setup?: string }> }) {
  const { schoolSlug } = await params;
  const setup = (await searchParams).setup;
  const [branding, showResetLink] = await Promise.all([
    getSchoolBranding(schoolSlug),
    oneTimeCodeAvailable(),
  ]);
  if (!branding) notFound();
  return <SchoolPortalLogin schoolSlug={schoolSlug} portal="staff" branding={branding} setup={setup} showResetLink={showResetLink} />;
}
