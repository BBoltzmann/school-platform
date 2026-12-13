import Link from "next/link";
import { ArrowLeft, KeyRound } from "lucide-react";

import { ChangePasswordForm } from "@/components/auth/change-password-form";
import { getSessionContext } from "@/lib/auth/session";

type SettingsPageProps = {
  params: Promise<{
    tenantSlug: string;
  }>;
};

export default async function SettingsPage({ params }: SettingsPageProps) {
  const { tenantSlug } = await params;
  const session = await getSessionContext();

  if (!session) {
    return null; // The portal layout performs the sign-in redirect.
  }

  const portal = session.roles.some(role => role.toLowerCase().includes("teacher"))
    ? "staff"
    : "admin";

  return (
    <div className="space-y-6">
      <Link
        href={`/app/${tenantSlug}/dashboard`}
        className="inline-flex items-center gap-2 text-sm font-medium hover:underline"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to Dashboard
      </Link>

      <section className="rounded-xl border bg-card p-6 shadow-sm">
        <div className="mb-1 flex items-center gap-2">
          <KeyRound className="h-5 w-5" />
          <h1 className="text-xl font-semibold tracking-tight">Change password</h1>
        </div>
        <p className="text-sm text-muted-foreground">
          Update the password for {session.email}. Every active session is
          signed out after a change; sign in again with the new password.
        </p>

        <div className="mt-5 max-w-md">
          <ChangePasswordForm tenantSlug={tenantSlug} portal={portal} />
        </div>
      </section>

      <section className="rounded-xl border bg-card p-6 shadow-sm">
        <h2 className="font-semibold">Account</h2>
        <dl className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <dt className="text-xs text-muted-foreground">Signed in as</dt>
            <dd className="mt-1 text-sm font-medium">{session.email}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Roles</dt>
            <dd className="mt-1 text-sm font-medium">{session.roles.join(", ") || "No roles"}</dd>
          </div>
        </dl>
      </section>
    </div>
  );
}
