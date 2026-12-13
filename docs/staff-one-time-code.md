# Staff one-time-code password recovery

Staff members now reset a forgotten password through a school-scoped, emailed
one-time-code flow. The staff form carries the school from the staff login page
and asks the staff member to enter their own email. The staff form never asks for
the shared operator code and never hard-codes an email address.

This flow is distinct from:
- the **temporary operator recovery flow** (`/forgot-password`,
  `DirectRecoveryForm`, `TEMP_PASSWORD_RESET_*`) for the operator/admin portal, and
- the **SMTP reset-link flow** (`/reset-password?token=...` / queued worker) for
  administrator setup and legacy token resets.

Each flow serves its intended users. Staff, admins, and operators must not
cross-route.

## Flow

1. Staff login page (`/schools/[schoolSlug]/staff/login`) renders `LoginForm`
   with `portal="staff"`. Its **Forgot password?** link goes to
   `/schools/[schoolSlug]/staff/reset-password`.
2. The reset page renders `StaffPortalReset`, which carries the school slug from
   the page path (from staff login) and renders `OneTimeCodeForm`. The school is
   shown as a locked, carried value; the staff member enters their own email.
3. The staff form posts to `/api/auth/staff-password-reset/request` with
   `{ email, tenantSlug }`. The BFF forwards only those two fields to the
   backend — it strips any other field (including any operator code, which the
   form never contains).
4. The backend endpoint validates the shape and routes to the recovery service.
   The service validates a single active user/tenant/membership **in that
   school** and, if the user is eligible, creates a hash-only one-time token
   (32 random bytes, 30-minute expiry, single use, never stored in plaintext,
   never stored in any queue, never logged) and emails it to the staff member's
   own mailbox via the configured SMTP provider. Service failures are caught and
   swallowed so the response is always the generic, enumeration-safe message:
   `If an account exists, a one-time code has been sent.` A one-minute per-user
   delivery cooldown bounds repeated sends. Delivery is best-effort and immediate
   (not durable retry), so the staff member can simply resend.
5. The staff member pastes the emailed code into the same form, along with a new
   password. The form posts `{ email, tenantSlug, code, newPassword }` to
   `/api/auth/staff-password-reset/reset`.
6. The backend validates the password policy, normalizes/upper-cases the code,
   and uses a serializable transaction that: finds the hash-only token, checks
   the staff email **matches the account that owns the code**, checks the
   tenant/membership/school, hashes the password, rotates the security stamp,
   and invalidates all outstanding reset tokens for the user. On success it
   returns only the authenticated recovery tenant slug.
7. The BFF clears the old HttpOnly session cookie and returns `{ tenantSlug }`.
   The form redirects to `/schools/[schoolSlug]/staff/login?setup=success`.
8. The next login uses the new password and a fresh session. Old JWTs carry the
   retired security stamp and fail validation.

Codes never leave the service layer in logs or responses; emails contain the raw
code (32 random bytes, base-16 hex, 64 characters) and nothing else. The same
hash-only token store is shared with the retained reset-link/setup flows, so a
token consumed by either flow is invalid for the other too. That is intentional:
both flows are password resets for the same account.

## Security & isolation

- Codes are scoped to one school: a code issued in one school cannot reset an
  account that is not an active member of that school.
- Unknown, inactive, wrong-tenant, and already-expired users/codes all return the
  same generic response shape; the email is never sent and no code is issued.
- The frontend never contains a shared recovery secret; the staff form renders no
  shared operator code input and no pre-filled email.
- The shared `AuthAccountLimiter` `recovery` quota (3 per 15 minutes per
  email/school pair) applies. The `auth` route ceiling (120/minute) also applies.
- SMTP delivery configuration remains environment-only (`EMAIL_PROVIDER`,
  `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM`, `SMTP_USERNAME`, `SMTP_PASSWORD`,
  `SMTP_ENABLE_TLS`). No new Vercel or Railway environment variables are required;
  the existing SMTP variables are reused.

## Rollback / disable

Disable by removing the staff reset page routes and the `staff-password-reset/*`
BFF routes. The backend endpoints are additive and can be left deployed (they are
reachable but unused). The operator and reset-link flows are unaffected.

## Changed files

Paths are relative to the repository root.

| File | Change |
| --- | --- |
| `backend/src/SchoolPlatform.Application/Authentication/RecoveryContracts.cs` | Adds `OneTimeCodeResetRequest` and `IPasswordRecoveryService` one-time-code methods. |
| `backend/src/SchoolPlatform.Application/Email/IEmailSender.cs` | Adds `SendOneTimeCodeAsync` (code in body, never a shared operator credential). |
| `backend/src/SchoolPlatform.Infrastructure/Authentication/PasswordRecoveryService.cs` | Implements school-scoped code issuance, transactional code reset, and shared password/token/stamp update. |
| `backend/src/SchoolPlatform.Api/Services/SmtpEmailSender.cs` | Adds the one-time-code email template; extracts shared SMTP config/send path (existing reset-link behavior unchanged). |
| `backend/src/SchoolPlatform.Api/Endpoints/AuthenticationRecoveryEndpoints.cs` | Adds `POST /api/auth/one-time-code/request` and `POST /api/auth/one-time-code/reset`. |
| `backend/tests/SchoolPlatform.IntegrationTests/AuthenticationFactory.cs` | Test email sender records one-time-code messages. |
| `backend/tests/SchoolPlatform.IntegrationTests/OneTimeCodeResetTests.cs` | Covers identical generic responses, issuance, delivery failure, expiry, single-use, cross-school rejection, rate limiting and session revocation. |
| `frontend/web/src/components/auth/one-time-code-form.tsx` | Staff form: carried school, own email, code + new password, staff-login redirect. |
| `frontend/web/src/components/auth/staff-portal-reset.tsx` | Branded staff reset page shell. |
| `frontend/web/src/app/schools/[schoolSlug]/staff/reset-password/page.tsx` | Server-rendered staff reset page (school from path). |
| `frontend/web/src/components/auth/login-form.tsx` | `portal` prop; staff **Forgot password?** link goes to the staff reset page. |
| `frontend/web/src/components/auth/school-portal-login.tsx` | Passes `portal` through to `LoginForm`. |
| `frontend/web/src/app/schools/[schoolSlug]/staff/login/page.tsx` | Accepts `setup=success` so the post-reset banner renders. |
| `frontend/web/src/app/api/auth/staff-password-reset/request/route.ts` | Same-origin BFF entry point. |
| `frontend/web/src/app/api/auth/staff-password-reset/reset/route.ts` | Same-origin BFF entry point. |
| `frontend/web/src/lib/api/public-auth.ts` | Maps the two actions, strips non-allowlisted fields, handles the generic response and cookie clearing on reset. |
| `frontend/web/src/lib/auth/recovery.ts` | Adds one-time-code message, request/reset payload validation, and normalization. |
| `frontend/web/tests/staff-one-time-code.mjs` | Tests the staff form (no shared code, no hard-coded email, carried school), payload validation, BFF forwarding/sanitization and link routing. |
| `docs/staff-one-time-code.md` | This file. |
