import Link from "next/link";
import { ArrowLeft, Mail, ShieldCheck, UserRound } from "lucide-react";

import { getSelfProfile } from "@/lib/api/profile";
import { getSessionContext } from "@/lib/auth/session";
import { PersonalDetailsForm } from "@/components/profile/personal-details-form";

type ProfilePageProps = {
  params: Promise<{ tenantSlug: string }>;
};

export default async function ProfilePage({ params }: ProfilePageProps) {
  const { tenantSlug } = await params;
  const session = await getSessionContext();

  if (!session) {
    return null; // The portal layout performs the sign-in redirect.
  }

  const profile = await getSelfProfile();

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
          <UserRound className="h-5 w-5" />
          <h1 className="text-xl font-semibold tracking-tight">My Profile</h1>
        </div>
        <p className="text-sm text-muted-foreground">
          Personal details for {session.email}. You are signed in as{" "}
          {session.roles.join(", ") || "staff"}.
        </p>
      </section>

      <section className="rounded-xl border bg-card p-6 shadow-sm">
        <h2 className="font-semibold">Personal details</h2>

        {profile ? (
          <dl className="mt-4 grid gap-4 sm:grid-cols-2">
            <div>
              <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Mail className="h-3.5 w-3.5" /> Contact email
              </dt>
              <dd className="mt-1 text-sm font-medium">{profile.email}</dd>
              <p className="mt-1 text-xs text-muted-foreground">
                Email is school-managed and cannot be changed here.
              </p>
            </div>
            <div>
              <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <ShieldCheck className="h-3.5 w-3.5" /> Roles
              </dt>
              <dd className="mt-1 text-sm font-medium">{profile.roles.join(", ") || "No roles"}</dd>
              <p className="mt-1 text-xs text-muted-foreground">
                Roles and permissions are assigned by school administrators.
              </p>
            </div>
          </dl>
        ) : (
          <p role="alert" className="mt-4 text-sm text-amber-700">
            Could not load your profile details right now. Try the save form
            below — it re-syncs the name from the account.
          </p>
        )}

        <div className="mt-6 max-w-xl">
          <PersonalDetailsForm
            initialFirstName={profile?.firstName ?? ""}
            initialLastName={profile?.lastName ?? ""}
          />
        </div>
      </section>
    </div>
  );
}
