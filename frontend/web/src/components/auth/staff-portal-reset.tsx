import Image from "next/image";
import type { CSSProperties } from "react";
import { OneTimeCodeForm } from "@/components/auth/one-time-code-form";
import type { SchoolBranding } from "@/lib/school-branding";

export function StaffPortalReset({ schoolSlug, branding }: { schoolSlug: string; branding: SchoolBranding }) {
  const primary = branding.primaryColor ?? "#F5D900";
  const secondary = branding.secondaryColor ?? "#0B0B0B";
  const accent = branding.accentColor ?? "#FFF8C9";
  const schoolName = branding.name ?? schoolSlug;
  const initials = schoolName.trim().split(/\s+/).filter(Boolean).slice(0, 3).map(word => word[0]).join("").toUpperCase() || "SCH";
  return <main className="grid min-h-screen bg-background lg:grid-cols-[1.05fr_0.95fr]" style={{ "--tenant-primary": primary, "--tenant-secondary": secondary, "--accent": accent } as CSSProperties}>
    {branding.iconDataUrl && <link rel="icon" href={branding.iconDataUrl} />}
    <section className="relative hidden overflow-hidden p-12 text-white lg:flex lg:flex-col lg:justify-between" style={{ backgroundColor: secondary }}>
      <div className="relative z-10 flex items-center gap-4">{branding.logoDataUrl ? <Image unoptimized width={56} height={56} src={branding.logoDataUrl} alt={`${schoolName} logo`} className="h-14 w-14 rounded-lg object-contain" /> : <div className="flex h-14 w-14 items-center justify-center rounded-lg bg-tenant-primary font-black text-black">{initials}</div>}<div><div className="text-xl font-bold">{schoolName}</div><div className="mt-1 text-sm text-white/60">Staff portal</div></div></div>
      <div className="relative z-10 max-w-xl"><div className="mb-5 text-sm font-bold uppercase tracking-[0.18em] text-tenant-primary">{branding.motto ?? "School platform"}</div><h1 className="text-4xl font-bold leading-tight">Reset your password<br />with one-time code.</h1></div>
      <div className="relative z-10 text-xs text-white/40">{schoolName}</div>
    </section>
    <section className="flex items-center justify-center px-6 py-12 sm:px-10"><div className="w-full max-w-md"><div className="mb-8 flex items-center gap-3 lg:hidden">{branding.logoDataUrl ? <Image unoptimized width={44} height={44} src={branding.logoDataUrl} alt={`${schoolName} logo`} className="h-11 w-11 rounded-md object-contain" /> : <div className="flex h-11 w-11 items-center justify-center rounded-md bg-tenant-primary font-black text-black">{initials}</div>}<div><div className="font-bold">{schoolName}</div><div className="text-xs text-muted-foreground">Staff portal</div></div></div><h1 className="text-3xl font-bold tracking-tight">Reset your password</h1><p className="mt-2 text-sm text-muted-foreground">We will email you a one-time code. Enter it with a new password to finish.</p><div className="mt-8"><OneTimeCodeForm schoolSlug={schoolSlug} /></div><p className="mt-6 text-center text-sm text-muted-foreground"><a href={`/schools/${encodeURIComponent(schoolSlug)}/staff/login`} className="underline">Back to staff login</a></p></div></section>
  </main>;
}
