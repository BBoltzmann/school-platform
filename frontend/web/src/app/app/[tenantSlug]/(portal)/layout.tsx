import type { ReactNode } from "react";
import { redirect } from "next/navigation";

import { AdminShell } from "@/components/layout/admin-shell";
import { getSessionContext } from "@/lib/auth/session";

type TenantLayoutProps = {
  children: ReactNode;
  params: Promise<{
    tenantSlug: string;
  }>;
};

export default async function TenantLayout({
  children,
  params,
}: TenantLayoutProps) {
  const { tenantSlug } = await params;

  const session = await getSessionContext();

  if (!session) {
    redirect(`/schools/${encodeURIComponent(tenantSlug)}/admin/login`);
  }

  if (session.tenantSlug !== tenantSlug) {
    redirect(`/schools/${encodeURIComponent(tenantSlug)}`);
  }

  return (
    <AdminShell
      tenantSlug={session.tenantSlug}
      tenantName={session.tenantName}
      email={session.email}
      roles={session.roles}
      permissions={session.permissions}
      branding={session.tenantBranding}
    >
      {children}
    </AdminShell>
  );
}
