"use client";

import {
  ChevronDown,
  LogOut,
  Menu,
  X,
  UserRound,
} from "lucide-react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { TenantBrand } from "@/components/tenant/tenant-brand";
import { SidebarNavigation } from "@/components/navigation/admin-sidebar";
import { Sheet, SheetClose, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";

type AdminHeaderProps = {
  tenantSlug: string;
  tenantName: string;
  logoDataUrl?: string | null;
  secondaryColor: string;
  email: string;
  role: string;
  roles: string[];
  permissions: string[];
};

export function AdminHeader({
  tenantSlug,
  tenantName,
  logoDataUrl,
  secondaryColor,
  email,
  role,
  roles,
  permissions,
}: AdminHeaderProps) {
  const router = useRouter();

  const [loggingOut, setLoggingOut] =
    useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const profileMenuRef = useRef<HTMLDivElement>(null);
  const profileTriggerRef = useRef<HTMLButtonElement>(null);
  const profileMenuItemsRef = useRef<(HTMLButtonElement | HTMLAnchorElement | null)[]>([]);

  async function logout() {
    setLoggingOut(true);
    setProfileMenuOpen(false);

    try {
      await fetch("/api/auth/logout", {
        method: "POST",
      });
    } finally {
      const portal = role.toLowerCase().includes("teacher") ? "staff" : "admin";
      router.replace(`/schools/${encodeURIComponent(tenantSlug)}/${portal}/login`);
      router.refresh();
    }
  }

  function closeProfileMenu(focusBack = true) {
    setProfileMenuOpen(false);
    if (focusBack) profileTriggerRef.current?.focus();
  }

  // Escape closes the menu and returns focus to the trigger.
  useEffect(() => {
    if (!profileMenuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeProfileMenu(true);
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const items = profileMenuItemsRef.current.filter(Boolean) as HTMLElement[];
        if (items.length === 0) return;
        const current = document.activeElement as HTMLElement | null;
        const index = items.indexOf(current as HTMLElement);
        const next = event.key === "ArrowDown"
          ? (index + 1) % items.length
          : (index - 1 + items.length) % items.length;
        items[next].focus();
      }
    };
    const onPointerDown = (event: MouseEvent) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(event.target as Node)) {
        setProfileMenuOpen(false);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, [profileMenuOpen]);

  const initial =
    email.charAt(0).toUpperCase();

  return (
    <header className="fixed inset-x-0 top-0 z-40 flex h-16 items-center border-b border-white/10 px-4 text-white lg:px-6" style={{ backgroundColor: secondaryColor }}>
      <div className="flex w-full items-center justify-between">
        <div className="flex min-w-0 items-center gap-2 sm:gap-4">
          <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
            <SheetTrigger
              type="button"
              aria-label="Open navigation"
              aria-controls="school-mobile-navigation"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-white transition hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white lg:hidden"
            >
              <Menu aria-hidden="true" className="h-6 w-6" />
            </SheetTrigger>
            <SheetContent
              side="left"
              showCloseButton={false}
              className="w-[min(20rem,88vw)] gap-0 bg-sidebar text-sidebar-foreground lg:hidden"
            >
              <div className="flex shrink-0 items-center justify-between border-b border-sidebar-border px-5 py-4">
                <SheetTitle className="font-semibold text-sidebar-foreground">Navigation</SheetTitle>
                <SheetClose
                  aria-label="Close navigation"
                  className="flex h-10 w-10 items-center justify-center rounded-md hover:bg-sidebar-accent focus-visible:outline-2 focus-visible:outline-tenant-primary"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </SheetClose>
              </div>
              <div id="school-mobile-navigation" className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-6">
                <SidebarNavigation
                  tenantSlug={tenantSlug}
                  roles={roles} permissions={permissions}
                  onNavigate={() => setMobileMenuOpen(false)}
                />
              </div>
            </SheetContent>
          </Sheet>
          <div className="min-w-0">
            <TenantBrand name={tenantName} logoDataUrl={logoDataUrl} />
          </div>
        </div>

        <div className="flex items-center gap-2 sm:gap-4">
          <div className="mx-1 h-8 w-px bg-white/15" />

          <div className="relative" ref={profileMenuRef}>
            <button
              ref={profileTriggerRef}
              type="button"
              aria-haspopup="menu"
              aria-expanded={profileMenuOpen}
              aria-controls="profile-menu"
              onClick={() => setProfileMenuOpen(open => !open)}
              className="flex items-center gap-3 rounded-md px-2 py-1.5 transition hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            >
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-tenant-primary font-bold text-black" aria-hidden="true">
                {initial}
              </span>

              <span className="hidden max-w-48 text-left md:block">
                <span className="block truncate text-sm font-semibold">
                  {email}
                </span>

                <span className="block text-xs text-white/60">
                  {role}
                </span>
              </span>

              <ChevronDown aria-hidden="true" className={`hidden h-4 w-4 text-white/60 transition-transform md:block ${profileMenuOpen ? "rotate-180" : ""}`} />
            </button>

            {profileMenuOpen && (
              <div
                id="profile-menu"
                role="menu"
                aria-label="Account"
                className="absolute right-0 top-full z-50 mt-2 w-60 origin-top-right rounded-md border border-border bg-white py-1 text-foreground shadow-lg"
              >
                <div className="border-b border-border px-4 py-3 md:hidden">
                  <div className="text-sm font-semibold text-foreground">{email}</div>
                  <div className="text-xs text-muted-foreground">{role}</div>
                </div>

                <Link
                  role="menuitem"
                  ref={node => { profileMenuItemsRef.current[0] = node; }}
                  href={`/app/${encodeURIComponent(tenantSlug)}/profile`}
                  onClick={() => setProfileMenuOpen(false)}
                  className="flex items-center gap-2.5 px-4 py-2 text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-tenant-primary"
                >
                  <UserRound className="h-4 w-4 text-muted-foreground" />
                  View profile
                </Link>

                <button
                  ref={node => { profileMenuItemsRef.current[1] = node; }}
                  role="menuitem"
                  type="button"
                  onClick={() => void logout()}
                  disabled={loggingOut}
                  className="flex w-full items-center gap-2.5 px-4 py-2 text-sm text-left hover:bg-muted focus-visible:outline-2 focus-visible:outline-tenant-primary disabled:opacity-50"
                >
                  <LogOut className="h-4 w-4 text-muted-foreground" />
                  {loggingOut ? "Signing out…" : "Sign out"}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
