"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronRight } from "lucide-react";

import { adminNavigation } from "./admin-navigation";
import { teacherNavigation } from "./teacher-navigation";

type AdminSidebarProps = {
  tenantSlug: string;
  roles?: string[];
  permissions?: string[];
};

/** One navigation tree for the fixed desktop sidebar and the mobile drawer. */
export function SidebarNavigation({
  tenantSlug,
  roles = [],
  permissions = [],
  onNavigate,
}: AdminSidebarProps & { onNavigate?: () => void }) {
  const pathname = usePathname();

  const groups = (roles.includes("Teacher") ? teacherNavigation : adminNavigation)
    .map(({ label, items }) => ({ label, items: items.filter((item) =>
      !("permission" in item) || typeof item.permission !== "string" || permissions.includes(item.permission)) }))
    .filter(({ items }) => items.length > 0);

  return (
      <nav aria-label="School portal" className="space-y-6 px-4 py-6">
        {groups.map((group) => (
          <section key={group.label}>
            <div className="mb-2 px-3 text-[11px] font-bold tracking-wider text-tenant-primary">
              {group.label}
            </div>

            <div className="space-y-1">
              {group.items.map((item) => {
                const href =
                  `/app/${tenantSlug}/${item.href}`;

                const active =
                  pathname === href ||
                  (pathname.startsWith(`${href}/`) && !group.items.some(other => other.href !== item.href &&
                    other.href.startsWith(`${item.href}/`) && (pathname === `/app/${tenantSlug}/${other.href}` ||
                      pathname.startsWith(`/app/${tenantSlug}/${other.href}/`))));

                const Icon = item.icon;

                return (
                  <Link
                    key={item.title}
                    href={href}
                    onClick={onNavigate}
                    aria-current={active ? "page" : undefined}
                    className={[
                      "group flex h-11 items-center gap-3 rounded-md px-3 text-sm font-medium transition",
                      active
                        ? "bg-sidebar-primary text-sidebar-primary-foreground"
                        : "text-sidebar-foreground/75 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                    ].join(" ")}
                  >
                    <Icon className="h-[18px] w-[18px] shrink-0" />

                    <span className="flex-1">
                      {item.title}
                    </span>

                    {item.title !== "Dashboard" && (
                      <ChevronRight className="h-4 w-4 opacity-60" />
                    )}
                  </Link>
                );
              })}
            </div>
          </section>
        ))}
      </nav>
  );
}

export function AdminSidebar({ tenantSlug, roles = [], permissions = [] }: AdminSidebarProps) {
  return (
    <aside className="fixed bottom-0 left-0 top-16 z-30 hidden w-64 overflow-y-auto border-r border-sidebar-border bg-sidebar lg:block">
      <SidebarNavigation tenantSlug={tenantSlug} roles={roles} permissions={permissions} />
    </aside>
  );
}
