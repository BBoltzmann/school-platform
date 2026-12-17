# Staff one-time-code password recovery

Staff members reset a forgotten password through a school-scoped, emailed
one-time-code flow. The staff form carries the school from the staff login page
and asks the staff member to enter their own email. The staff form never asks for
the shared operator recovery code and never hard-codes an email address.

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
   `/schools/[schoolSlug]/staff/reset-password`. The page first checks the
   backend feature gate (`GET /api/auth/one-time-code/health`, same origin, no
   credentials) and hides the Forgot-password link when the API is unavailable
   (fail-closed). The health endpoint answers `200 {available:true}` only when
   the one-time-code keyed protection is configured; otherwise it answers
   `503 {available:false}`. Vercel auto-deploys master while Railway may not
   have the updated API deployed yet, so the link must not appear before the
   API can serve the flow.
2. The reset page renders `StaffPortalReset`, which carries the school slug
   from the page path (from staff login) and renders `OneTimeCodeForm`. The
   school is shown as a locked, carried value; the staff member enters their own
   email.
3. The staff form posts to `/api/auth/staff-password-reset/request` with
   `{ email, tenantSlug }`. The BFF forwards only those two fields to the
   backend — it strips any other field (including any operator code, which the
   form never contains).
4. The backend endpoint validates the shape and routes to the recovery service.
   The service validates a single active user/tenant/membership **in that
   school** and, if the user is eligible, generates a **cryptographically
   random 6-digit numeric code** (`RandomNumberGenerator.GetInt32(100_000,
   1_000_000)` formatted to 6 digits). It stores only the **keyed,
   purpose-tagged HMAC-SHA256** of the code (never the raw code) scoped to the
   account, school, and purpose (`one-time-code`). It emails the code to the
   staff member's own mailbox via the configured SMTP provider. Service failures
   are caught and swallowed so the response is always the generic,
   enumeration-safe message:
   `If an account exists, a one-time code has been sent.` Delivery is
   best-effort and immediate (not durable retry), so the staff member can simply
   resend.
5. The staff member pastes the emailed code into the same form, along with a new
   password. The form posts `{ email, tenantSlug, code, newPassword }` to
   `/api/auth/staff-password-reset/reset`.
6. The backend validates the password policy, normalizes the code (exactly 6
   ASCII digits), and uses a serializable transaction that: finds the token,
   checks the staff email **matches the account that owns the code**, checks the
   tenant/membership/school, verifies the keyed hash with a constant-time
   comparison, rotates the security stamp (revokes pre-reset sessions),
   marks the token used (single use), invalidates all outstanding reset tokens
   for the user, and commits atomically. A wrong code burns one verification
   attempt (persisted and committed inside the same transaction). At 5
   attempts the token is retired. On success it returns only the authenticated
   recovery tenant slug.
7. The BFF clears the old HttpOnly session cookie and returns `{ tenantSlug }`.
   The form redirects to `/schools/[schoolSlug]/staff/login?setup=success`.
8. The next login uses the new password and a fresh session. Old JWTs carry the
   retired security stamp and fail validation.

The raw code travels once, in the emailed message, and is never persisted,
logged, or returned by any endpoint. Codes expire in 10 minutes and can be used
exactly once.

## Security & isolation

- **Keyed storage**: `ONE_TIME_CODE_HMAC_KEY` (required, 32–1024 characters). The
  database stores only `HMAC-SHA256(key, "one-time-code\0<code>")` — the purpose
  tag is part of the HMAC input so a reset-link token can never hash identically
  to a staff one-time code, and vice versa. The key is read from the environment
  only and is never logged. If the key is missing/invalid the issuance path is
  fail-closed (no token is issued, no email is sent) and the health endpoint
  answers 503.
- **Bound to account, school, and purpose**: a one-time token's `UserId`,
  `TenantId`, and `Purpose` are all required and are part of the lookup and
  verification. A code issued for one school cannot reset an account that is not
  an active member of that school; a code issued for the reset-link purpose
  cannot be used for the one-time-code purpose (and vice versa).
- **Cross-replica, cross-restart limits** (database-backed, not in-memory):
  - Resend cooldown: at most one live one-time-code token within 60 seconds
    (`ResendCooldownSeconds = 60`) — verified against the live pending row.
  - Issuance cap: at most `MaxSendsPerHour = 10` one-time codes per user per
    hour.
  - Verification attempts: at most `MaxAttempts = 5` wrong attempts before a
    token is retired. Attempts are persisted and committed inside the reset
    transaction, so they hold across replicas and restarts. The separate
    delivery limit covers resend only; the reset endpoint's attempt limit is
    independent.
- Codes are scoped to one school: a code issued in one school cannot reset an
  account that is not an active member of that school.
- Unknown, inactive, wrong-tenant, and already-expired users/codes all return the
  same generic response shape; no code is issued and nothing is sent.
- The frontend never contains a shared recovery secret; the staff form renders
  no shared operator code input and no pre-filled email.
- The shared `AuthAccountLimiter` `recovery` quota does not apply to the
  one-time-code path (the durable 60-second resend cooldown and the hourly per-
  user cap above are the strict controls). The instance-wide `auth` ceiling
  (120/minute) still applies.
- SMTP delivery configuration remains environment-only (`EMAIL_PROVIDER`,
  `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM`, `SMTP_USERNAME`, `SMTP_PASSWORD`,
  `SMTP_ENABLE_TLS`). No new Vercel and Railway environment variables besides the
  required `ONE_TIME_CODE_HMAC_KEY`; the existing SMTP variables are reused.
- Cross-replica note: issuance decisions read the database's pending tokens
  inside the same data source, so a burst of requests across replicas cannot
  exceed the hourly cap; the reset path reads and updates the same row inside a
  serializable transaction, and a stale attempt counter loses to the commit.

## Migration

- **Already required before PR #6**: `20260909194530_AddPasswordRecovery`
  (`SecurityStamp` on `users`; `password_recovery_jobs`; `password_reset_tokens`
  table with `UserId`, `TenantId`, `TokenHash`, `ExpiresAtUtc`, `CreatedAtUtc`,
  `UsedAtUtc`, shared indexes).
- **New in PR #6**: `20261213100000_AddPurposeAndAttemptsToPasswordResetTokens`
  (see `backend/src/SchoolPlatform.Infrastructure/Persistence/Migrations/`).
  It adds two columns to `password_reset_tokens` only:
  - `Purpose` (`character varying(64)`, **required**, backfilled with the default
    `'reset-link'` for existing rows — every prior token was a reset link),
  - `Attempts` (`integer`, **required**, default `0`).

  It does **not** touch `reset-link` or the operator flows. `Down` drops both
  columns. The table's unique `TokenHash` index and `(UserId, UsedAtUtc)` index
  are unchanged. A new lookup index on `(UserId, Purpose, UsedAtUtc)` is a
  deferred optimization and is intentionally not claimed as part of this PR.

The release procedure on the intended deployment database is:

```bash
dotnet ef database update \
  --project backend/src/SchoolPlatform.Infrastructure \
  --startup-project backend/src/SchoolPlatform.Api
```

(for Railway, run this via `railway run --service <backend-service>` with
environment-provided credentials; see the production release checklist below).
This applies `20261213100000_AddPurposeAndAttemptsToPasswordResetTokens` after the
pre-existing migrations. The API does **not** apply migrations at startup — the
migration is a separate, out-of-band operation and must complete before the new
API serves traffic. The e2e workflow runs the exact same command against a
disposable `postgres:17` service as part of the full-flow verification.

Server-side settings, by name only (no values, no secrets):

- `ONE_TIME_CODE_HMAC_KEY` — **new, required** (32–1024 characters). Absence is fail-closed.
- `EMAIL_PROVIDER` — `smtp`, `https` (`resend` also accepted) or `gmail` (`google` also accepted).
  `https` selects the HTTPS sender (Resend-style REST) and never needs `SMTP_*` variables.
  `gmail` selects the Gmail API sender and never needs `SMTP_*` variables.
- `EMAIL_HTTPS_ENDPOINT` — optional HTTPS endpoint (defaults to `https://api.resend.com/emails`;
  HTTP only on loopback).
- `EMAIL_API_KEY` — required when `EMAIL_PROVIDER=https`. Provider REST API key, environment only.
- `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN` — required when
  `EMAIL_PROVIDER=gmail`. OAuth2 client credentials + a refresh token minted once for the
  dedicated Gmail sender account (see `docs/authentication.md` → Gmail sender). Environment only.
- `GMAIL_TOKEN_ENDPOINT`, `GMAIL_API_ENDPOINT` — optional endpoint overrides; HTTPS absolute
  URLs (HTTP only on loopback). Defaults: `https://oauth2.googleapis.com/token` and
  `https://gmail.googleapis.com/gmail/v1/users/me/messages/send`.
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_ENABLE_TLS` —
  existing, reused for the SMTP sender (TLS + credential requirements apply in production).
- `SMTP_FROM` — reused as the sender address for the HTTPS and Gmail senders (for the Gmail
  sender it must be the dedicated Gmail sender account's address).
- `EMAIL_SEND_TIMEOUT_SECONDS` — optional bounded wait (1–25, default 20) so a slow
  or unreachable provider cannot outwait the frontend's 30-second BFF bound.
- `PASSWORD_RESET_BASE_URL` — existing, for the reset-link flow (unchanged).
- `ALLOW_PUBLIC_SCHOOL_SIGNUP` — existing, for public school signup (unchanged).
- `TEMP_PASSWORD_RESET_ENABLED` / `TEMP_PASSWORD_RESET_CODE` — existing, operator-only, unaffected.
- Frontend env (Vercel): `SCHOOL_PLATFORM_API_URL`, `ALLOW_PUBLIC_SCHOOL_SIGNUP`.

## Production release checklist (backend first)

The fail-closed gate makes a wrong order safe but never desirable: the staff
Forgot-password link is hidden until `GET /api/auth/one-time-code/health` answers
`200`, so verifier-visible behaviour degrades to a missing link, not a broken one.
Do it in this order:

1. Configure `ONE_TIME_CODE_HMAC_KEY` in Railway (new required setting; 32–1024
   characters). Restart the API process so the singleton-captured key is applied
   (reading the env var does not take effect in a running process).
2. Apply the migration to the production PostgreSQL. Railway **auto-deploy is
   unavailable/unverified in this repository** (there is no deploy workflow,
   `railway.toml`, or `.railway/` configuration; Vercel deploys master through its
   own GitHub integration), so the release must be run explicitly from a trusted
   workstation using environment-provided credentials — e.g.
   `railway run --service <backend-service> dotnet ef database update --project ... --startup-project ...`.
   Do this before any merge/deploy can route traffic to the new API: the new binary does not
   fail at startup on a missing migration — it fails on the recovery endpoints.
3. Deploy the migrated API via Railway (manual trigger — dashboard or `railway up`;
   do not rely on auto-deploy). Health verification — a clean 200 from
   `GET /api/auth/one-time-code/health` — is the gate: the frontend must not be
   expected to show the link before this answers 200.
4. Merge PR #6. Vercel deploys master automatically; the staff reset link only
   becomes visible once the Railway API health endpoint answers 200. If Vercel is
   somehow deployed first (e.g. an accidental merge), the link stays hidden until
   the API is ready — the fail-closed gate makes that order safe by construction.
5. Do not mark the migration applied or the flow released until a production
   end-to-end check (staff login → link → code request → reset → session invalidated)
   has been run with a test mailbox or a controlled staff account.

## Safe invalidation of outstanding one-time-code tokens

- **Rotate `ONE_TIME_CODE_HMAC_KEY`** (set it to a new random value in Railway and
  restart/redeploy the API). Outstanding codes were hashed with the previous key and
  can no longer be verified. This invalidates only one-time-code tokens — the old
  reset-link flow is unaffected (it uses bare SHA-256, keyed by nothing). Nothing is
  deleted; only hashes are unverifiable.
- Do this **without** touching `password_reset_tokens` or the old endpoints. Do not
  run the migration `Down()`, delete rows, or re-create the table.
- Rotating the key does not invalidate outstanding reset-link tokens; rotate/disable
  the legacy flow separately (it has no operator switch today).
- An empty key is an equally effective kill switch: issuance and verification both
  fail closed and the health endpoint answers 503 — but it also removes the ability
  to issue any future codes, so rotation is preferred when the flow should continue.

## Rollback / disable

1. Revert the Vercel-deployed frontend (or set `SCHOOL_PLATFORM_API_URL` back to the
   previous API so the frontend gate hides the link). The backend gate fails closed: with
   the API unavailable, staff login never shows the Forgot-password link.
2. On Railway, set `ONE_TIME_CODE_HMAC_KEY` to an empty value (or remove the health gate),
   then restart/redeploy so the singleton captures the new value; the health endpoint then
   answers 503 and the frontend hides the link everywhere. The old reset-link and operator
   flows are untouched and remain usable. Do NOT remove the `password_reset_tokens` columns,
   delete rows, or run the migration `Down()` — the old API and the in-flight legacy flow
   keep working against the migrated schema.
3. If outstanding one-time-code tokens must be invalidated without disabling the flow,
   rotate `ONE_TIME_CODE_HMAC_KEY` (see above).
4. Sessions: a pre-reset session is rejected by the stamp check before password change
   and after the rollback — the stamp is a database value, and both the old and new API
   read it on every token validation, so rollback does not resurrect them. Do not
   import/re-create a stamp into an old JWT.

## Changed files

Paths are relative to the repository root.

| File | Change |
| --- | --- |
| `backend/src/SchoolPlatform.Application/Authentication/OneTimeCodeContracts.cs` | New: `IOneTimeCodeProtection` (`IsConfigured`, `Protect`, `Verify`). |
| `backend/src/SchoolPlatform.Infrastructure/Authentication/OneTimeCodeProtection.cs` | New: keyed, purpose-tagged HMAC-SHA256 protection; 6-digit numeric codes (10-minute expiry; 60-second resend cooldown; ≤10 sends/user/hour; 5-attempt consumption). |
| `backend/src/SchoolPlatform.Application/Authentication/RecoveryContracts.cs` / `OneTimeCodeContracts.cs` | One-time-code request/reset contracts. |
| `backend/src/SchoolPlatform.Infrastructure/Authentication/PasswordRecoveryService.cs` | School-scoped code issuance (fail-closed), keyed hash storage, purpose binding, 60s resend cooldown + hourly cap, atomic single-use consumption, session revocation, and a `reset-link`-only purpose filter on the legacy reset-link lookups (defense-in-depth; one-time-code tokens are never consumed through the legacy endpoint). |
| `backend/src/SchoolPlatform.Domain/Identity/PasswordResetToken.cs` | `Purpose` + `Attempts` (bound to account/school/purpose); `IncrementAttempts`; `MarkUsed`. |
| `backend/src/SchoolPlatform.Api/Services/SmtpEmailSender.cs` | `SendOneTimeCodeAsync` (6-digit code in the body, never logged). |
| `backend/src/SchoolPlatform.Api/Endpoints/AuthenticationRecoveryEndpoints.cs` | `GET /one-time-code/health` (gated); `POST /one-time-code/request` and `/reset` (both purpose-scoped). |
| `backend/src/SchoolPlatform.Infrastructure/Persistence/Configurations/PasswordRecoveryConfiguration.cs` | Purpose (required, ≤64) + Attempts (required). |
| `backend/src/SchoolPlatform.Infrastructure/Persistence/Migrations/20261213100000_AddPurposeAndAttemptsToPasswordResetTokens.cs` | New migration (see `## Migration`). |
| `backend/src/SchoolPlatform.Infrastructure/Persistence/Migrations/SchoolPlatformDbContextModelSnapshot.cs` | Snapshot for the two new columns. |
| `backend/tests/SchoolPlatform.IntegrationTests/AuthenticationFactory.cs` | `IOneTimeCodeProtection` test double (keyed; optional unconfigured variant). |
| `backend/tests/SchoolPlatform.IntegrationTests/OneTimeCodeResetTests.cs` | 13 integration tests (generic responses, issuance, delivery failure, expiry, single-use, cross-school rejection, attempt limit, health gate). |
| `backend/tests/SchoolPlatform.IntegrationTests/OneTimeCodeRollbackTests.cs` | Regression tests: legacy reset-link endpoint cannot consume one-time-code tokens, legitimate reset-link tokens still consume, one-time code cannot be submitted through the legacy endpoint, health/verification fail closed when unconfigured, outstanding tokens are not verifiable when unconfigured, health is green when configured. |
| `backend/tests/SchoolPlatform.IntegrationTests/OneTimeCodeConcurrencyTests.cs` | `PostgresFact` test: same-code single-use under concurrency against disposable PostgreSQL (serializable/SSI). Attempt-limit atomicity is covered by the sequential attempt-limit tests plus the serializable transaction design; the single-use concurrency test exercises the same write-conflict path. |
| `frontend/web/src/lib/api/one-time-code.ts` | `oneTimeCodeAvailable()` — backend health gate (same origin, no credentials, fail-closed). |
| `frontend/web/src/app/schools/[schoolSlug]/staff/login/page.tsx` | Hides the staff Forgot-password link when the gate is unavailable (`showResetLink`). |
| `frontend/web/src/components/auth/school-portal-login.tsx` | Threads `showResetLink` to `LoginForm`. |
| `frontend/web/src/components/auth/login-form.tsx` | Renders Forgot-password link only when `showResetLink`. |
| `frontend/web/src/components/auth/one-time-code-form.tsx` | Numeric 6-digit input + 10-minute hint. |
| `frontend/web/src/lib/auth/recovery.ts` | Numeric-code payload validation. |
| `frontend/web/src/app/api/auth/staff-password-reset/request/route.ts` | Same-origin BFF entry point. |
| `frontend/web/src/app/api/auth/staff-password-reset/reset/route.ts` | Same-origin BFF entry point. |
| `frontend/web/src/lib/api/public-auth.ts` | Maps the two actions, strips non-allowlisted fields, cookie clearing on reset. |
| `frontend/web/tests/staff-one-time-code.mjs` | 117/117 tests (staff form, payloads, BFF forwarding/sanitization, link routing, health gate). |
| `frontend/web/e2e/smtp-inbox.mjs` | Isolated SMTP capture inbox for e2e (never logs bodies). |
| `frontend/web/e2e/staff-one-time-code-flow.mjs` | End-to-end drive: login -> reset link -> code request -> isolated-inbox code (never logged) -> wrong/expired/reused/cross-school codes -> resend/attempt limits -> reset -> old password + pre-reset session rejected -> new password signs in. |
| `.github/workflows/staff-one-time-code-e2e.yml` | GitHub Actions: real ASP.NET API + real frontend + disposable PostgreSQL + isolated SMTP / HTTPS / Gmail capture inbox (three legs). |
| `frontend/web/e2e/gmail-inbox.mjs` | Isolated Gmail-API capture harness for e2e (token exchange + base64url RFC 2822 message capture; never logs bodies or tokens). |
| `backend/src/SchoolPlatform.Api/Services/GmailEmailSender.cs` | Gmail API sender (gmail.send scope) behind the same `IEmailSender` contract as SMTP/HTTPS. |
| `docs/staff-one-time-code.md` | This file. |
