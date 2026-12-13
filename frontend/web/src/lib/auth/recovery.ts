export const RECOVERY_MESSAGE = "If an account exists, a password reset link has been sent.";
export const ONE_TIME_CODE_MESSAGE = "If an account exists, a one-time code has been sent.";
export const PASSWORD_DESCRIPTION = "Use 12–128 characters, including a letter and a number.";
export const SIGNUP_MESSAGE = "If these details are eligible, your school has been created. Sign in with your school slug and password. If you cannot sign in, contact support or your school administrator.";

export function validPassword(password: string): boolean {
  return password.length >= 12 && password.length <= 128 && /[a-zA-Z]/.test(password) && /[0-9]/.test(password);
}

export function loginDestination(tenantSlug: string, reset = false): string {
  const query = reset ? "?setup=success" : "";
  return `/schools/${encodeURIComponent(tenantSlug)}/admin/login${query}`;
}

export function directResetPayload(data: FormData):
  { error: string } | { body: { email: string; tenantSlug: string; recoveryCode: string; newPassword: string } } {
  const newPassword = String(data.get("newPassword") ?? "");
  const recoveryCode = String(data.get("recoveryCode") ?? "");
  if (!recoveryCode || recoveryCode.length > 256) return { error: "Enter your recovery code." };
  if (!validPassword(newPassword)) return { error: PASSWORD_DESCRIPTION };
  if (newPassword !== data.get("confirmPassword")) return { error: "Passwords do not match." };
  return { body: {
    email: String(data.get("email") ?? "").trim().toLowerCase(),
    tenantSlug: String(data.get("tenantSlug") ?? "").trim().toLowerCase(),
    recoveryCode, newPassword,
  } };
}

export function oneTimeCodeRequestPayload(data: FormData):
  { error: string } | { body: { email: string; tenantSlug: string } } {
  const email = String(data.get("email") ?? "").trim().toLowerCase();
  const tenantSlug = String(data.get("tenantSlug") ?? "").trim().toLowerCase();
  if (!email || email.length > 320 || !/^[^\s@]{1,64}@[^\s@]+\.[^\s@]+$/.test(email)) return { error: "Enter a valid email address." };
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(tenantSlug) || tenantSlug.length < 3 || tenantSlug.length > 100) return { error: "Invalid school slug." };
  return { body: { email, tenantSlug } };
}

export function oneTimeCodeResetPayload(data: FormData):
  { error: string } | { body: { email: string; tenantSlug: string; code: string; newPassword: string } } {
  const code = String(data.get("code") ?? "").trim().toUpperCase();
  const newPassword = String(data.get("newPassword") ?? "");
  const email = String(data.get("email") ?? "").trim().toLowerCase();
  const tenantSlug = String(data.get("tenantSlug") ?? "").trim().toLowerCase();
  if (!/^[A-F0-9]{64}$/.test(code)) return { error: "Enter the one-time code from your email." };
  if (!validPassword(newPassword)) return { error: PASSWORD_DESCRIPTION };
  if (newPassword !== data.get("confirmPassword")) return { error: "Passwords do not match." };
  if (!email || email.length > 320 || !/^[^\s@]{1,64}@[^\s@]+\.[^\s@]+$/.test(email)) return { error: "Enter a valid email address." };
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(tenantSlug) || tenantSlug.length < 3 || tenantSlug.length > 100) return { error: "Invalid school slug." };
  return { body: { email, tenantSlug, code, newPassword } };
}
