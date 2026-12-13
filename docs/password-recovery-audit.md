# Authentication & Password Recovery Audit

Audit of the full login, password-management and recovery surface of the school
platform, with particular attention to the administrator-initiated recovery flow
implemented alongside this audit.

**Scope:** backend endpoints and services, frontend recovery pages and forms,
and the configuration (env-var vs hard-coded) used by each. This audit maps
existing behavior; it does not change production settings, data, or deployments.

---

## 1. Endpoints

| Endpoint | Auth/permission | Purpose (source) |
| --- | --- | --- |
| `POST /api/auth/login` | none | Staff/admin login; JWT issuance (`Program.cs`) |
| `POST /api/auth/platform-login` | none | Platform super-admin login (`PlatformAdminEndpoints.cs`), rate-limited |
| `POST /api/auth/signup` | `ALLOW_PUBLIC_SCHOOL_SIGNUP=true` | Public school creation; creates school + administrator account (`AuthenticationRecoveryEndpoints.cs` → `ISchoolSignupService`) |
| `POST /api/auth/forgot-password` | rate-limited + quota (`AuthAccountLimiter`) | Queues a `PasswordRecoveryJob` for the email/reset-link flow (no lookup on request path) |
| `POST /api/auth/reset-password` | rate-limited link path | Consumes a reset token and sets the new password (`IPasswordRecoveryService.ResetAsync`) |
| `GET /api/auth/setup` / `POST /api/auth/setup` | public | Administrator first-time setup invitation (token) |
| `POST /api/auth/direct-password-reset` | rate-limited + access gate | **TEMPORARY** shared operator recovery code (`ITemporaryPasswordResetAccess`) |
| `GET /api/auth/one-time-code/health` | public (fail-closed) | Returns `200 {available:true}` only when one-time-code keyed protection is configured; else `503` |
| `POST /api/auth/one-time-code/request` | public, enumeration-safe | Issues a 6-digit staff one-time code to the staff member's own mailbox (`IPasswordRecoveryService.RequestOneTimeCodeAsync`) |
| `POST /api/auth/one-time-code/reset` | public | Consumes the code and sets the new password (single-use, attempt-capped) |
| `GET /api/auth/teacher-invite/{token}` | public (preview) | Teacher activation invitation preview |
| `POST /api/auth/teacher-invite/activate` | public | Teacher activation; creates user + membership + Teacher role |
| `POST /api/staff/{id}/teacher-invite[/reset][/revoke]` / `GET /api/staff/{id}/teacher-access-status` | `staff.update` / `staff.read` (signed-in administrator) | Teacher activation invitation issuance (7-day token, hashed, revoked on reset) |
| `POST /api/staff/{id}/link-user` | `staff.update` | Links a staff record to an existing user + Teacher role |
| `POST /api/staff/{id}/password-recovery` | `staff.update` (signed-in administrator) | **NEW** Administrator-initiated staff recovery (one-time-code email). Tenant-scoped |
| `POST /api/auth/change-password` | `RequireAuthorization()` | Authenticated self-service password change for every staff role (current + new + confirm; current-password verification; rate-limited per account; security-stamp rotation revokes sessions; outstanding recovery tokens consumed; `auth.password.changed` audited) |
| `POST /api/platform/set-initial-password` | none (not routed behind auth in code) * | Initial password for a platform admin invitation; **dev-only route** (`app.Environment.IsDevelopment()`), never overwrites an existing credential, bounded per-account quota |
| `POST /api/platform/bootstrap-super-admin` | `X-Platform-Bootstrap-Secret` header + `PLATFORM_BOOTSTRAP_SECRET` | Platform super-admin bootstrap (secret-gated) |
| `POST /api/platform-admin/schools/{id}/administrators/{userId}/reissue` | platform super-admin | Re-issues administrator setup invitation |

\* **Status.** `/api/platform/set-initial-password` is registered **only when
`app.Environment.IsDevelopment()`** (next to the dev-only bootstrap route) and
is mapped without `RequireAuthorization` (it is a development tool, never
production). The service refuses to overwrite a user that already has a
password hash (tested). It now also carries a bounded per-account quota. The
administrator first-time setup path (`/api/auth/setup`, token-gated,
rotation-gated) remains the production answer; the dev route is preserved for
local bootstrapping only.

## 2. Recovery methods and pages

| Flow | UI pages | Status |
| --- | --- | --- |
| Staff one-time-code (staff login → forgot password) | `/schools/[schoolSlug]/staff/login`, `/schools/[schoolSlug]/staff/reset-password` + `one-time-code-form.tsx`, `staff-portal-reset.tsx` | **Current** staff flow. Enumeration-safe; delivery immediate |
| Email/token reset link | `/reset-password` redirects to `/forgot-password` (legacy form no longer rendered) | Retained backend (worker + SMTP), not used by any page |
| Temporary direct-password reset | `/forgot-password` + `direct-recovery-form.tsx` | **Current** for operator/admin console; env-gated; the only active operator-controlled recovery path |
| SMTP one-time-code (staff) | same pages as the staff flow above | **Current** |
| Teacher activation invitation | `/teacher/activate` + `/api/auth/teacher-invite/*` | **Current**; creates user + membership + Teacher role on activation |
| Administrator setup invitation | `/account/setup` + `/api/auth/setup` | **Current** for platform administrator accounts (30-minute token) |
| Operator CLI | `SchoolPlatform.Operator` — `reset-school-user-password` | **Current**; interactive prompt or `SCHOOL_OPERATOR_PASSWORD` |
| **Administrator-initiated staff recovery** | rendered on the staff profile page (`staff/[id]/page.tsx` + `password-recovery-actions.tsx`) | **NEW (this audit)**. Sends a one-time-code email to the registered email; never shows the code |

## 3. Operator recovery codes and temporary-password mechanisms

| Mechanism | Config (env var) | Source | Status |
| --- | --- | --- | --- |
| `TEMP_PASSWORD_RESET_ENABLED` | env var, `true` enables | `TemporaryPasswordResetAccess.cs` | **Temporary**; shared deployment-wide code. Disable by setting `false` |
| `TEMP_PASSWORD_RESET_CODE` | env var, 32–256 chars | `TemporaryPasswordResetAccess.cs` | **Temporary**; constant-time SHA-256 digest comparison; never logged |
| `ONE_TIME_CODE_HMAC_KEY` | env var, 32–1024 chars | `OneTimeCodeProtection.cs` | **Current** for staff one-time-code flow; purpose-tagged HMAC |
| `ONE_TIME_CODE` flow endpoints | fixed | `AuthenticationRecoveryEndpoints.cs` | **Current**; single live code per staff account; 10-minute expiry; 5 max attempts; 60-second resend cooldown; 10 sends/hour cap |
| One-time-code UI | frontend | `one-time-code-form.tsx`, `/schools/[slug]/staff/reset-password` | **Current**; never asks for an operator code; no hard-coded emails |

The temporary operator flow is env-gated and retained for ops use. It must not
be enabled in production after normal recovery is restored.

## 4. Hard-coded credentials and email addresses

Confirmed and remediated in this audit:

- `frontend/web/src/components/auth/direct-recovery-form.tsx` — pre-filled an
  operator-looking email (`antiochcollege41@gmail.com`) as the default email for
  the `antioch-college` slug. **Removed**; the form now prefills nothing. The
  frontend test asserts absence of any hard-coded email.
- `docs/temporary-password-reset.md` and `docs/operator-password-reset.md` —
  contained real-looking addresses (`antiochcollege41@gmail.com`,
  `antiochschools210@gmail.com`) as examples. **Replaced with placeholders.**
- `backend/tests/SchoolPlatform.IntegrationTests/AuthenticationFactory.cs` —
  `admin@antiochcollege.local` is a **test fixture only** (local, non-routable
  `.local` address, isolated in the integration test database). No rotation
  needed beyond documentation.
- No other hard-coded credentials, recovery codes, or passwords found in source,
  frontend code, appsettings, or committed artifacts.

> **Rotation note:** the two mail-style addresses in docs were treated as
> real-looking addresses. If the owner considers either to be a live account,
> rotate/reset that mailbox password and treat historical references as exposed.
> Test addresses in `AuthenticationFactory.cs` need no action.

## 5. Default / temporary passwords in account creation

| Flow | Password source | Source |
| --- | --- | --- |
| Public school signup | Operator-entered password at signup (no default) | `SchoolSignupService.cs` → `SchoolBootstrapService` |
| Platform administrator setup | 30-minute token email; password set by the invitee on first login (`/account/setup`) | `PlatformAdminService.CreateAdministratorActivationAsync` |
| Teacher activation | Invitee-entered password on first activation (`/teacher/activate`) | `TeacherInvitationService.ActivateAsync` |
| Operator CLI reset | Operator-entered password at reset time | `SchoolPlatform.Operator/Program.cs` |
| One-time-code reset | Emailed 6-digit code + invitee-entered new password | `PasswordRecoveryService` |
| **Default/temporary password** | **None.** No default, placeholder, or seeded password exists in source; every flow requires an operator- or invitee-supplied password | — |

## 6. Account provisioning

| Account type | Provisioning path |
| --- | --- |
| School administrator | Public signup (`/api/auth/signup`) → `SchoolBootstrapService` (user + membership + Administrator role + permissions). Platform-admin invitation via `/api/platform-admin/schools/...` → first-time setup via `/api/auth/setup` token |
| Teacher / teaching staff | **Not** provisioned at creation time. Admin generates a 7-day activation link (`POST /api/staff/{id}/teacher-invite`); activation (`/teacher/activate`) creates user + membership + Teacher role + teacher permissions |
| Non-teaching staff | Created as a staff record (`/api/staff`). **No activation/invite flow exists**; a user is linked later via `POST /api/staff/{id}/link-user`, which also grants the Teacher role + teacher permissions to that linked user |
| Parent / guardian | **No login account.** Guardian is an HR record linked to students (`StudentGuardian`); guardians do not authenticate |
| Student | **No login account.** Students are HR records linked to classes; students do not authenticate |
| Platform super-admin | Created by `PLATFORM_BOOTSTRAP_SECRET`-gated `/api/platform/bootstrap-super-admin` or platform-admin service |

## 7. Password hashing & validation

- Hash: ASP.NET Core `IPasswordHasher<User>` (`PasswordHasher<User>`), applied
  at every set-password path in `PasswordChangeOperations.ChangeAsync`,
  session-token invalidation and `SecurityStamp` rotation on success
  (`PasswordRecoveryService`, `AuthenticationService`, `SchoolBootstrapService`,
  `TeacherInvitationService`, operator CLI).
- Policy: 12–128 characters, ASCII letter + digit (`PasswordPolicy.IsValid`).
  Enforced in `AuthenticationRecoveryEndpoints`, `TeacherInvitationService`,
  `PasswordRecoveryService`, `SchoolSignupService`, `OperatorPasswordResetService`,
  and `SchoolPlatform.Api` set-initial-password.
- Security stamp: rotated by `User.SetPasswordHash` on every password change;
  `OnTokenValidated` rejects JWTs whose embedded `security_stamp` no longer
  matches — so password changes revoke all pre-reset sessions.
- Login check (`/api/auth/login`): tenant slug → membership lookup → password
  verify → JWT issuance with `security_stamp`.
- Session invalidation: stamp rotation (no blacklist/Redis).

## 8. Email delivery configuration

| Config | Purpose | Source |
| --- | --- | --- |
| `EMAIL_PROVIDER=smtp` | Requires SMTP provider; unset → all recovery mail disabled | `SmtpEmailSender.cs` |
| `SMTP_HOST` | SMTP host | `SmtpEmailSender.cs` |
| `SMTP_PORT` | SMTP port; defaults to 587 | `SmtpEmailSender.cs` |
| `SMTP_FROM` | Sender address | `SmtpEmailSender.cs` |
| `SMTP_USERNAME` / `SMTP_PASSWORD` | Credentials; required in production (except local dev) | `SmtpEmailSender.cs` |
| `SMTP_ENABLE_TLS` | `true`/absent → TLS on; `false` disables (dev-only) | `SmtpEmailSender.cs` |
| `PASSWORD_RESET_BASE_URL` | Trusted base URL for reset/setup/teacher-invite links (https; http only for loopback) | `PasswordRecoveryService.cs`, `PlatformAdminService.cs`, `TeacherInvitationService.cs` |
| `TEACHER_INVITE_BASE_URL` | Optional; defaults to `PASSWORD_RESET_BASE_URL` | `TeacherInvitationService.cs` |

Email is sent via `SmtpEmailSender` (plain text). The recovery worker
(`PasswordRecoveryWorker`) processes queued `PasswordRecoveryJob` rows
immediately after enqueue, with a 2-second poll, atomic lease, 5-attempt
retry cap and 24-hour expiry. Delivery failure marks the token used and
records a sanitized log line (provider details are never logged).

## 9. Session invalidation

- **Stamp rotation** on every password change (`User.SetPasswordHash`). Existing
  JWTs fail `OnTokenValidated` when `security_stamp` no longer matches.
- **Token revocation**: password change consumes outstanding `PasswordResetToken`
  rows and `PasswordRecoveryJobs` is flushed for the user
  (`PasswordChangeOperations.ChangeAsync`).
- **No session blacklist/Redis.** No other mechanism exists.
- One-time codes: single-use, marked used on consume; nested
  "retire every other pending code" on issuance; wrong code burns an attempt;
  at `MaxAttempts` the code is marked used.

## 10. Frontend/backend gaps found by this audit

1. **Hard-coded email** (§4) — remediated.
2. **`/api/platform/set-initial-password`** mapped without `RequireAuthorization`
   (§1). Not exercised by any frontend page in this audit. **Remediated in this
   audit:** dev-only route + bounded per-account quota; the service never
   overwrites an existing credential (regression-tested). The administrator
   first-time setup path (`/api/auth/setup`) remains the safe approach.
3. **`direct-recovery-form.tsx` / `forgot-password`** and the legacy
   `/reset-password` page: staff login no longer routes through either, and the
   recovery page prefills nothing (fixed by §4). No other gap found.
4. **Administrator-initiated staff recovery did not exist** — implemented in
   this audit (§11). The staff profile page exposed only the teacher-invite UI
   (teaching staff only, pending activation); recovery instructions were only
   self-service via staff login.
5. **No email-verification step** exists anywhere: the "registered email" is the
   account's registered login address. There is no verification token flow. The
   one-time-code flow email-delivers to that registered address but does not
   verify ownership. Do **not** claim email verification is implemented.
6. **Staff profile page** is linked from staff list only (`/staff` → `/staff/[id]`);
   no tenant scoping beyond backend permission checks. All staff records are
   tenant-scoped at the backend (`ITenantContext`).

## 11. Administrator-initiated staff recovery (new)

Implemented in this audit to satisfy the admin-initiated requirement:

| Aspect | Behavior |
| --- | --- |
| Backend | `POST /api/staff/{staffId}/password-recovery` (`staff.update`) |
| Service | `IAdminPasswordRecoveryService` (`AdminPasswordRecoveryService`) |
| Endpoint contract | Not-found → 404; not-eligible → 400; cooldown → 429; unavailable → 502; sent → 200 |
| Self-service also works | Staff members can still self-service via the staff login page → staff reset page (existing one-time-code flow), without operator intervention |
| Email target | The account's **registered** email (`User.Email`). Missing/invalid → 400, no email sent |
| Discovery | Tenant-scoped via `ITenantContext`; another school's staff member → 404 (no enumeration) |
| Admin visibility | **No passwords, no codes, no tokens.** The response carries `status`, a safe `message`, and an optional `warning` (e.g. mismatch between the staff-record HR email and the registered account email) |
| Audit event | `staff.password.recovery.requested` (`entityType=StaffMember`, `entityId=staffId`) with `{\"instructionsSent\":bool,\"outcome\":...}` — never codes, tokens, passwords, or emails |
| Rate limits | Existing one-time-code cooldown (60 s) and hourly cap (10/hour) are enforced by the shared issuance path |
| Failure handling | Cooldown/rate-limit and delivery failure return clear, safe messages; provider details are never surfaced |
| Frontend | `password-recovery-actions.tsx` added to the staff profile page for all staff (teaching and non-teaching), regardless of linked-login state |

**What the admin cannot do:** view or set a staff member's password, obtain
their recovery code or token, or see their reset-token history.

**What the admin can do:** request that the registered email receive a fresh
one-time code; the staff member resets their own password with it.

## 12. Configuration summary

| Name | Purpose | Source (file:line area) | Env-var vs hard-coded |
| --- | --- | --- | --- |
| `TEMP_PASSWORD_RESET_ENABLED` | Enables temporary direct-reset endpoint | `TemporaryPasswordResetAccess.cs` | Env-var |
| `TEMP_PASSWORD_RESET_CODE` | Shared operator recovery code | `TemporaryPasswordResetAccess.cs` | Env-var |
| `ONE_TIME_CODE_HMAC_KEY` | HMAC key for one-time-code protection | `OneTimeCodeProtection.cs` | Env-var |
| `EMAIL_PROVIDER` / `SMTP_HOST` / `SMTP_PORT` / `SMTP_FROM` / `SMTP_USERNAME` / `SMTP_PASSWORD` / `SMTP_ENABLE_TLS` | Email delivery | `SmtpEmailSender.cs` | Env-var |
| `PASSWORD_RESET_BASE_URL` | Trusted reset/setup/teacher-invite base URL | `PasswordRecoveryService.cs`, `PlatformAdminService.cs`, `TeacherInvitationService.cs` | Env-var (`IConfiguration`) |
| `TEACHER_INVITE_BASE_URL` | Optional teacher-invite base URL | `TeacherInvitationService.cs` | Env-var (`IConfiguration`) |
| `ALLOW_PUBLIC_SCHOOL_SIGNUP` | Enables public school creation | `SchoolSignupService.cs` | Env-var (`IConfiguration`) |
| `PLATFORM_BOOTSTRAP_SECRET` | Platform super-admin bootstrap gate | `PlatformAdminEndpoints.cs` | Env-var (`IConfiguration`) |
| `SCHOOL_OPERATOR_PASSWORD` | Operator CLI password input | `SchoolPlatform.Operator/Program.cs` | Env-var (optional; prompt when absent) |
| `Jwt:Key`, `Jwt:Issuer`, `Jwt:Audience`, `ConnectionStrings:DefaultConnection` | JWT signing and storage | `Program.cs`, `appsettings.json` | Env-var (`IConfiguration` / appsettings) |
| `PASSWORD_RESET_BASE_URL` default | When unset: recovery/teacher-invite mail | enforced by service validation (`https`; loopback http only) | — |
| `ONE_TIME_CODE` flow config | fixed (purpose-tagged HMAC; 10-minute expiry; 5 attempts; 60 s cooldown; 10/hour) | `OneTimeCodeProtection.cs` | Hard-coded policy (by design) |
| `OneTimeCodeProtection` values | counters and limits | `OneTimeCodeProtection.cs` | Hard-coded policy (by design) |
| Staff one-time-code audit | fixed action/entity-type | `AdminPasswordRecoveryService.cs` | Hard-coded by design |

## 13. Recommended follow-ups (not in scope)

- Add an email-verification or user-acknowledgment step if verified email
  ownership is required by policy (none exists today — not a regression).
- Replace the temporary direct-password-reset mechanism once the staff and
  administrator flows are proven stable; remove `/forgot-password` → direct
  recovery form coupling or leave it env-disabled.
- Staging/production: rotate the two historical mail addresses and remove them
  from documentation/examples.

## 14. Authenticated self-service password change (new)

Shared by every staff role (school administrators, teachers, non-teaching
staff). Nothing in the request can select another user or another school: the
endpoint takes no identifier, so callers can only change their own password.

| Aspect | Behavior |
| --- | --- |
| Backend | `POST /api/auth/change-password` (`RequireAuthorization()`) |
| Service | `IAuthenticatedPasswordChangeService` (`AuthenticatedPasswordChangeService`) |
| Contract | current + new + confirm; policy 12–128 chars with letter + digit; mismatch rejected; new-must-differ-from-current |
| Current-password verification | `IPasswordHasher<User>.VerifyHashedPassword` before any mutation; failure is a 400 with a generic message |
| Rate limit | `change-password:{emailHash}` — 5 attempts / 15 min (stricter than login) |
| Sessions | `SecurityStamp` rotated via `User.SetPasswordHash`; active JWTs are rejected by `OnTokenValidated`; the client is returned to the sign-in screen with the cookie cleared |
| Recovery tokens | all outstanding `PasswordResetToken` rows for the user are consumed by the shared `PasswordChangeOperations.ChangeAsync` |
| Audit | `auth.password.changed` (`entityType=User`, `entityId=userId`) with `{"sessionRevoked":true}` — never passwords |
| Anti-IDOR | no user/staff identifier in the request; extra fields are ignored by the contract (tested) |
| Identical to reset paths | same shared transition as reset/link/one-time-code paths |
| Frontend | `settings/page.tsx` + `change-password-form.tsx` (show/hide, confirm, requirements, feedback) + BFF `/api/auth/change-password`; navigation item in admin and teacher sidebars |
| Browser-verified | `staff-admin-flows.spec.ts` (settings form → wrong-current rejection → redirect → old session rejected → old password rejected → new password signs in) |

## 15. Concurrent one-time-code attempts (hardened)

The staff one-time-code reset path also gained a bounded retry around the
serializable transaction (max 3 attempts). Concurrent wrong-code submissions
can no longer "lose" attempts: each retry re-reads the pending token, so the
persisted attempt counter and the single-use invariant hold under racing
requests. Covered by `OneTimeCodeConcurrentWrongCodeTests`.

## 16. Verification coverage by flow

- Login submission: admin login page (browser) on every spec.
- Admin recovery: browser spec — staff list → staff detail → send → green confirmation → isolated inbox delivery → page never shows the code.
- Authenticated change: browser spec — settings → wrong-current rejection → current-password accepted → redirect → old session rejected → old password rejected → new password signs in.
- Unauthenticated forgot-password recovery: real-frontend script (reset link → code request → inbox code → wrong codes → cooldown → expired → cross-school → reuse → old-password rejection → new-password sign-in → stale session reject).
- Email delivery: isolated SMTP inbox assertions in both channels.
- Incorrect/expired code rejection: real-frontend script + integration tests.
- Old-password / old-session rejection: real-frontend script + browser spec + integration tests.
- Initial-password endpoint: production 404 + service-level no-overwrite regression tests.
