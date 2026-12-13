"use client";

import { FormEvent, useState } from "react";
import Link from "next/link";
import {
  Eye,
  EyeOff,
  LoaderCircle,
  LockKeyhole,
  Mail,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { schoolHomeForRoles } from "@/lib/portal-routes";

export function LoginForm({ initialTenantSlug = "", tenantLocked = false, portal = "admin", showResetLink = true, }: { initialTenantSlug?: string; tenantLocked?: boolean; portal?: "admin" | "staff"; showResetLink?: boolean; successPath?: string }) {
  const [tenantSlug, setTenantSlug] = useState(initialTenantSlug);

  const [email, setEmail] = useState("");

  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] =
    useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] =
    useState<string | null>(null);

  async function handleSubmit(
    event: FormEvent<HTMLFormElement>
  ) {
    event.preventDefault();

    setLoading(true);
    setError(null);

    try {
      const response = await fetch(
        "/api/auth/login",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            email,
            password,
            tenantSlug: tenantSlug.trim().toLowerCase(),
          }),
        }
      );

      const result = await response.json();

      if (!response.ok) {
        setError(
          result.error ??
            "Unable to sign in."
        );
        return;
      }

      const roles: string[] = Array.isArray(result.roles) ? result.roles.map((role: unknown) => String(role)) : [];
      const destination = schoolHomeForRoles(tenantSlug.trim().toLowerCase(), roles);
      if (!destination) {
        setError("Your account does not have an active school portal role. Contact your school administrator.");
        return;
      }
      // Reload with the newly issued httpOnly cookie; do not reuse a cached
      // React Server Component tree from a previous teacher/admin session.
      window.location.replace(destination);
    } catch {
      setError(
        "Unable to connect to the server."
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="space-y-5"
    >
      {!tenantLocked && <label className="block space-y-2 text-sm font-medium">
        <span>School slug</span>
        <Input name="tenantSlug" value={tenantSlug} onChange={event => setTenantSlug(event.target.value)} minLength={3} maxLength={100} required />
      </label>}
      <div className="space-y-2">
        <label
          htmlFor="email"
          className="text-sm font-medium"
        >
          Email address
        </label>

        <div className="relative">
          <Mail className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />

          <Input
            id="email"
            type="email"
            value={email}
            onChange={(event) =>
              setEmail(event.target.value)
            }
            className="h-11 pl-10"
            autoComplete="email"
            required
          />
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <label
            htmlFor="password"
            className="text-sm font-medium"
          >
            Password
          </label>

          {showResetLink && <Link
            href={portal === "staff" && tenantSlug.trim()
              ? `/schools/${encodeURIComponent(tenantSlug.trim().toLowerCase())}/staff/reset-password`
              : `/forgot-password?${new URLSearchParams({ tenantSlug })}`}
            className="text-xs font-medium text-muted-foreground hover:text-foreground"
          >
            Forgot password?
          </Link>}
        </div>

        <div className="relative">
          <LockKeyhole className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />

          <Input
            id="password"
            type={
              showPassword
                ? "text"
                : "password"
            }
            value={password}
            onChange={(event) =>
              setPassword(event.target.value)
            }
            className="h-11 px-10"
            autoComplete="current-password"
            required
          />

          <button
            type="button"
            onClick={() =>
              setShowPassword(
                (current) => !current
              )
            }
            className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            aria-label={
              showPassword
                ? "Hide password"
                : "Show password"
            }
          >
            {showPassword ? (
              <EyeOff className="h-4 w-4" />
            ) : (
              <Eye className="h-4 w-4" />
            )}
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </div>
      )}

      <Button
        type="submit"
        disabled={loading}
        className="h-11 w-full bg-tenant-primary font-semibold text-black hover:bg-tenant-primary/90"
      >
        {loading ? (
          <>
            <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />
            Signing in...
          </>
        ) : (
          "Sign In"
        )}
      </Button>
    </form>
  );
}
