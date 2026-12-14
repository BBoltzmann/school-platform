"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type ResultState = {
  status: string;
  message: string;
};

type PersonalDetailsFormProps = {
  initialFirstName: string;
  initialLastName: string;
};

function messageFor(status: string, fallback: string): string {
  if (status === "unauthenticated") return "You need to sign in again.";
  if (status === "not_found") return "This account could not be found.";
  return fallback;
}

export function PersonalDetailsForm({ initialFirstName, initialLastName }: PersonalDetailsFormProps) {
  const [firstName, setFirstName] = useState(initialFirstName);
  const [lastName, setLastName] = useState(initialLastName);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<ResultState | null>(null);
  const [networkError, setNetworkError] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setNetworkError(false);
    setResult(null);
    try {
      const response = await fetch("/api/profile/self", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ firstName, lastName }),
      });
      const payload = await response.json().catch(() => ({}));
      const status = typeof payload?.status === "string" ? payload.status : "unavailable";
      setResult({
        status,
        message: messageFor(
          status,
          typeof payload?.message === "string"
            ? payload.message
            : "The update did not complete. Please try again."
        ),
      });
    } catch {
      setNetworkError(true);
    } finally {
      setSaving(false);
    }
  }

  const tone =
    result?.status === "updated"
      ? "border-green-200 bg-green-50 text-green-800"
      : "border-red-200 bg-red-50 text-red-800";

  const title =
    result?.status === "updated" ? "Profile updated" : "Could not update";

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block">
          <span className="text-sm font-medium">First name</span>
          <Input
            name="firstName"
            value={firstName}
            onChange={event => setFirstName(event.target.value)}
            autoComplete="given-name"
            maxLength={100}
            required
            className="mt-1.5"
          />
        </label>
        <label className="block">
          <span className="text-sm font-medium">Last name</span>
          <Input
            name="lastName"
            value={lastName}
            onChange={event => setLastName(event.target.value)}
            autoComplete="family-name"
            maxLength={100}
            required
            className="mt-1.5"
          />
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="sm" disabled={saving}>
          {saving ? "Saving…" : "Save changes"}
        </Button>
        <p className="text-xs text-muted-foreground">
          You can only change your own personal details. Roles, permissions
          and school settings are managed by school administrators.
        </p>
      </div>

      {networkError && (
        <p role="alert" className="text-sm text-red-700">
          The profile service is unreachable. Please try again later.
        </p>
      )}

      {result && (
        <div
          role={result.status === "updated" ? "status" : "alert"}
          className={`rounded-md border p-3 text-sm ${tone}`}
        >
          <div className="font-medium">{title}</div>
          <div className="mt-1">{result.message}</div>
        </div>
      )}
    </form>
  );
}
