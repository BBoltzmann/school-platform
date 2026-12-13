"use client";

import { type FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { PASSWORD_DESCRIPTION, ONE_TIME_CODE_MESSAGE, oneTimeCodeRequestPayload, oneTimeCodeResetPayload } from "@/lib/auth/recovery";

// Staff recovery form: the school is carried from the staff login page, and the
// staff member enters their own email. The form never asks for a shared operator
// code and never hard-codes an email address.
export function OneTimeCodeForm({ schoolSlug }: { schoolSlug: string }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [stage, setStage] = useState<"request" | "reset">("request");
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function requestCode() {
    const input = new FormData();
    input.set("email", email);
    input.set("tenantSlug", schoolSlug);
    const payload = oneTimeCodeRequestPayload(input);
    if ("error" in payload) { setError(payload.error); return; }
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/auth/staff-password-reset/request", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload.body),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(result.error ?? "Unable to send the one-time code. Please try again later.");
        return;
      }
      setMessage(ONE_TIME_CODE_MESSAGE);
      setStage("reset");
    } catch { setError("The authentication service is unavailable. Please try again later."); }
    finally { setLoading(false); }
  }

  function submitRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void requestCode();
  }

  async function resetSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const payload = oneTimeCodeResetPayload(new FormData(event.currentTarget));
    if ("error" in payload) { setError(payload.error); return; }
    setLoading(true);
    try {
      const response = await fetch("/api/auth/staff-password-reset/reset", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload.body),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(result.error ?? "Unable to reset the password. Check the code and password requirements.");
        return;
      }
      router.replace(`/schools/${encodeURIComponent(result.tenantSlug)}/staff/login?setup=success`);
    } catch { setError("The authentication service is unavailable. Please try again later."); }
    finally { setLoading(false); }
  }

  return <form onSubmit={stage === "request" ? submitRequest : resetSubmit} className="space-y-5">
    <label className="block space-y-2"><span>School</span>
      <Input name="tenantSlug" value={schoolSlug} readOnly minLength={3} maxLength={100} pattern="[a-z0-9]+(-[a-z0-9]+)*" required aria-describedby="school-hint" />
      <span id="school-hint" className="text-xs text-muted-foreground">Carried from your staff login.</span>
    </label>
    <label className="block space-y-2"><span>Your email address</span>
      <Input name="email" type="email" autoComplete="email" maxLength={320} required
        value={email} onChange={event => setEmail(event.target.value)} />
      <span className="text-xs text-muted-foreground">Enter the email for your {schoolSlug} staff account.</span>
    </label>
    {stage === "reset" && <>
      <p role="status" className="rounded-md bg-muted p-4 text-sm">{message}</p>
      <label className="block space-y-2"><span>One-time code</span>
        <Input name="code" type="text" inputMode="numeric" pattern="[0-9]{6}" autoComplete="one-time-code" maxLength={6} placeholder="123456" required />
        <span className="text-xs text-muted-foreground">Enter the six-digit code from the reset email sent to your staff account. It expires in 10 minutes and can be used once.</span>
      </label>
      <label className="block space-y-2"><span>New password</span>
        <Input name="newPassword" type="password" autoComplete="new-password" minLength={12} maxLength={128} required aria-describedby="one-time-code-password-requirements" />
      </label>
      <label className="block space-y-2"><span>Confirm new password</span>
        <Input name="confirmPassword" type="password" autoComplete="new-password" minLength={12} maxLength={128} required />
      </label>
      <p id="one-time-code-password-requirements" className="text-sm text-muted-foreground">{PASSWORD_DESCRIPTION}</p>
    </>}
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {stage === "request" ? (
      <Button type="submit" disabled={loading} className="w-full">{loading ? "Sending code…" : "Email one-time code"}</Button>
    ) : (
      <>
        <Button type="submit" disabled={loading} className="w-full">{loading ? "Resetting password…" : "Reset password"}</Button>
        <button type="button" disabled={loading} onClick={() => void requestCode()}
          className="w-full text-sm font-medium underline underline-offset-4 disabled:opacity-50">Send another code</button>
      </>
    )}
  </form>;
}
