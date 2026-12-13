"use client";

import { type FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { Eye, EyeOff } from "lucide-react";

import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { PASSWORD_DESCRIPTION, validPassword } from "@/lib/auth/recovery";

function PasswordInput({
  id,
  label,
  autoComplete,
  helpText,
  value,
  onChange,
  show,
  onToggleShow,
  required = true,
}: {
  id: string;
  label: string;
  autoComplete: string;
  helpText?: string;
  value: string;
  onChange: (value: string) => void;
  show: boolean;
  onToggleShow: () => void;
  required?: boolean;
}) {
  return (
    <span className="block space-y-2">
      <label htmlFor={id} className="text-sm font-medium">{label}</label>
      <span className="relative block">
        <Input
          id={id}
          type={show ? "text" : "password"}
          autoComplete={autoComplete}
          minLength={12}
          maxLength={128}
          required={required}
          value={value}
          onChange={event => onChange(event.target.value)}
          aria-describedby={helpText ? `${id}-hint` : undefined}
          className="pr-12"
        />
        <button
          type="button"
          onClick={onToggleShow}
          aria-label={show ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
          className="absolute right-1.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-tenant-primary"
        >
          {show ? <EyeOff aria-hidden="true" className="h-4 w-4" /> : <Eye aria-hidden="true" className="h-4 w-4" />}
        </button>
      </span>
      {helpText ? (
        <span id={`${id}-hint`} className="text-xs text-muted-foreground">{helpText}</span>
      ) : null}
    </span>
  );
}


export function ChangePasswordForm({ tenantSlug, portal }: { tenantSlug: string; portal: "admin" | "staff" }) {
  const router = useRouter();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSuccess("");

    if (!currentPassword) {
      setError("Enter your current password to continue.");
      return;
    }
    if (!validPassword(newPassword)) {
      setError(PASSWORD_DESCRIPTION);
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("The new password and confirmation do not match.");
      return;
    }

    setLoading(true);
    try {
      const response = await fetch("/api/auth/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword, confirmPassword }),
      });
      const payload = await response.json().catch(() => ({}));
      if (response.ok) {
        setSuccess("Your password has been changed. Signing you out…");
        // The change rotates the security stamp, so the current session is
        // already dead. Drop the cookie and return to sign-in.
        await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
        router.replace(`/schools/${encodeURIComponent(tenantSlug)}/${portal}/login?setup=success`);
        router.refresh();
        return;
      }
      if (response.status === 429) {
        setError("Too many attempts. Please try again later.");
        return;
      }
      if (response.status === 401) {
        setError("You need to sign in again.");
        return;
      }
      setError(payload?.message ?? "Unable to change your password. Please try again.");
    } catch {
      setError("The authentication service is unavailable. Please try again later.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={event => void submit(event)} className="space-y-4">
      <PasswordInput
        id="current-password"
        label="Current password"
        autoComplete="current-password"
        value={currentPassword}
        onChange={setCurrentPassword}
        show={showCurrent}
        onToggleShow={() => setShowCurrent(shown => !shown)}
      />

      <PasswordInput
        id="new-password"
        label="New password"
        autoComplete="new-password"
        value={newPassword}
        onChange={setNewPassword}
        show={showNew}
        onToggleShow={() => setShowNew(shown => !shown)}
        helpText={PASSWORD_DESCRIPTION}
      />

      <PasswordInput
        id="confirm-password"
        label="Confirm new password"
        autoComplete="new-password"
        value={confirmPassword}
        onChange={setConfirmPassword}
        show={showConfirm}
        onToggleShow={() => setShowConfirm(shown => !shown)}
      />

      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {success && <p role="status" className="rounded-md bg-green-50 p-3 text-sm text-green-800">{success}</p>}

      <Button type="submit" disabled={loading}>
        {loading ? "Changing password…" : "Change password"}
      </Button>

      <p className="text-xs text-muted-foreground">
        Changing your password signs out all active sessions. Sign in again with the new password.
      </p>
    </form>
  );
}
