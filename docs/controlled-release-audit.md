# Controlled release audit — Antioch Royal College, Ikotun

This register distinguishes a repository-level inventory from proven live workflows. Test only with disposable data; previous green runs are evidence for their commits, not for production.

| Area | Repository inventory | Evidence / outstanding acceptance |
|---|---|---|
| Dashboard | Consolidated admin endpoint and overview | Integration coverage; full tablet/mobile and large-roster timing not established |
| Admissions | Application, review, conversion and document endpoints | End-to-end approval, rejection, retry/concurrent conversion and storage retention need signed-in verification |
| Students | Registration, profile, contact, guardian links, status updates | Historical withdrawal/resumption dates are not captured as a complete lifecycle |
| Classes and placements | Academic setup, enrollment and archived transfer placement | Same-day/repeated/between-term transfer and historical roster cases need full browser coverage |
| Sessions and terms | Setup and assessment schedule | Historical changes and term-close rules need review |
| Subjects and curriculum | Class defaults, parallel subject groups, requirements | Historic snapshots are incomplete for legacy periods; cannot infer unknown history |
| Individual offerings | Placement/term-scoped revision history | Regression suite covers overrides; verify transfer across a closed term end-to-end |
| Teacher assignments | Staff/class/session/subject assignments and teacher portal | A dedicated form-teacher ownership policy is not established |
| Assessments | Configuration, score entry, eligibility, corrections | Integration tests; verify complete live teacher task and correction workflows |
| Gradebook | Results and readiness views | Verify real term closure and publication ownership; draft projections are not official grades |
| Report cards | Individual/bulk PDF, grades, ratings and comments | 40-page synthetic PDF covered; legacy roster/subject provenance, official approval and large-cohort load remain open |
| Attendance | Report-level manual attendance totals | No daily roll-call and reconciliation workflow established |
| Fees Management | Structures, assignments, payments, allocations, adjustments, voids and reconciliation | Atomic reconcile repair; printable immutable bill references and effective-dated eligibility remain open |
| Cash | Fee receipts plus separate income/expense ledger | Cash surplus is not accrual profit; add review for duplicate manual recording of a fee receipt |
| Next Session Billing | Class tuition and carry-forward | Existing synthetic browser coverage; verify repeat-class and withdrawn-then-reinstated cases |
| Staff | Staff profile, invitations, availability and assignments | Verify all staff admin actions and signed-in teacher authorization in a fresh isolated run |
| Timetable | Planning, readiness, generation and saved history | PostgreSQL generation tests exist; confirm school publication workflow and representative large schedules |
| Inventory | Catalog, locations, movement, distribution and low-stock information | Direction and concurrent outbound movement repair; remaining role and distribution browser verification |
| Users and roles | Tenant scopes, permissions and separate platform identity | Live revocation repair; matrix of cross-tenant negative API tests remains incomplete |
| Notifications | Authentication email and hosted recovery worker | No general school-wide communications established; delivery checks require isolated SMTP |
| Password recovery | Mail links, one-time codes, admin and password change workflows | Existing PostgreSQL tests; validate provider, throttling and recovery runbook in isolated staging |
| Settings | School branding, academic settings and separate platform administration | Confirm configuration and safe access in staging without reuse of production credentials |

## Prioritized register

- **High — bearer grants outlived tenancy and role changes.** Token validation checked user/stamp and school status but not the membership or current grants. The handler now requires the exact active tenant membership, intersects issued roles/permissions with active grants, and checks live platform-super-admin assignment. Login now excludes inactive and foreign-tenant roles when assembling grants. Tests exercise revocation through authenticated HTTP on PostgreSQL.
- **High — partial financial term reconciliation.** Per-structure saves could commit before a later structure failed. They now share a transaction, with a disposable-DB constraint failure test checking a full rollback and successful retry. Charge reconciliation indexes in-memory balances by student instead of rescanning the entire active list per student.
- **High — stock lost updates and inconsistent movement direction.** Parallel withdrawals could read the same balance and each record a successful ledger entry. Movements lock the tenant's variant row before reading balances on PostgreSQL and commit the ledger and balances together. Direction, precision and list provenance are validated. Concurrent tests independently reconcile movement count and remaining stock.
- **Medium — report roster N+1.** Historical placement lookup now batches the ordered tenant/session candidate roster history in one query instead of one query per enrollment. Bulk still builds per-student report data separately; benchmark and paginate administrative listings before release.
- **High, open:** Confirm effective-dated student lifecycle and billing applicability against a signed-off school policy, with durable bill references and historically accurate placement/subject provenance. Do not rewrite old records or auto-create missing history.
- **High, open:** Finish direct-API tenant/role matrix and real-task browser walkthroughs for admissions, academics, staff, timetable, inventory and school configuration. Current coverage is not release certification.
- **Medium, open:** Resolve existing frontend lint findings and verify desktop/tablet/mobile flows. Measure bulk report and timetable latency on realistic synthetic datasets. Review provisional report approval/publishing, data export and operational alerts.
- **Deferred unless scoped:** daily attendance module, payroll, guardian self-service expansion and general school communications. Report attendance totals are not a substitute for daily attendance.

## Controlled release checklist (not executed)

1. Require explicit release authorization, passing checks, no unresolved high issues, and named operations/finance/academic approvers. Use an isolated staging deployment with synthetic records. Feature branch pushes must remain excluded from app deployment.
2. Configure PostgreSQL `ConnectionStrings__DefaultConnection`, `Jwt__Key`, `Jwt__Issuer`, `Jwt__Audience`, and a trusted HTTPS `SCHOOL_PLATFORM_API_URL` for the frontend. Inject secrets through hosting providers, never Git or browser bundles. Verify issuance/expiry, re-login and role revocation. Keep public signup and emergency password reset disabled unless explicitly enabled by authorized operators.
3. Configure the approved mail transport, reset URL, one-time-code HMAC secret and delivery address using the existing authentication runbooks. Exercise recovery with a staging inbox. Restrict origins and network access, verify HTTPS termination, `/health`, application logs without credentials, protected storage/access and alerts.
4. Inventory existing migration history, take a verified backup, test a restore in isolation, and rehearse migration SQL on a representative staging database. Review lock duration and backward compatibility. The audit fixes listed here add no production migration; the branch still contains previously added migrations that need rehearsal. Never repair duplicate/historical records by destructive cleanup without a separate approved plan.
5. On approval, release backend and frontend in their compatible order. Verify authorization, finance reconciliation, PDF preview/download and a synthetic end-to-end smoke test. Monitor 401/403/5xx changes, DB latency, recovery queue and financial discrepancies.
6. Rollback: halt rollout and writes if integrity is in doubt, restore the last compatible app versions, and prefer leaving additive schema in place where compatible. Do not run automatic down migrations or restore over newer legitimate financial/academic writes. Escalate data recovery to the database owner, preserve the incident ledger, and reconcile before resuming writes.

## Phase 2 — blocker closure progress

**Release remains blocked.** This pass adds implementation and tests, not blanket certification of the four categories.

- **Authorization:** new PostgreSQL HTTP matrix checks anonymous, revoked-role, and disabled-user responses across 16 read/create/delete routes spanning students, guardians, admissions, assessment marks, staff, fees, inventory, academics, timetable, teaching assignments and platform administration. The existing tests cover membership and platform assignment revocation. A separate two-school fixture checks actual foreign applicant and student IDs against admissions, guardian, financial account and bill endpoints. A comprehensive tenant-ID/permission matrix for every mutation and differently scoped roles remains open.
- **Bills:** a permission-gated bill preview derives amounts from the existing scoped financial account. Confirmation re-reads the account, rejects stale previews, serializes issuance per student on PostgreSQL, and preserves the immutable amounts and reference in the audit record. Confirming the same snapshot returns the same reference. No charges, payments, receipts or allocations are written by bill confirmation. Student Billing History includes preview, confirmation, issued-bill history, and PDF viewing/printing/download. Issued bills are snapshots, not receipts. The new signed-in test checks concurrent confirmation, stale revisions, single issued record and wrong-student denial. Effective-dated withdrawal/reinstatement and full finance correction coverage remain open; no old charges are backfilled.
- **Admissions:** PostgreSQL serializes review, waitlist, reject and approval against the same tenant/application row. The concurrent-approval regression uses two different admission numbers to prove the duplicate guard is tied to the application, not just a unique-number constraint. Full signed-in admissions, term closure, transfers, staff, timetables and inventory distribution acceptance remain open.
- **Quality:** six genuine JSX text lint errors were fixed without disabling any rule. Full lint still reports 18 errors and 14 warnings. Local TypeScript and 161 frontend tests passed. Cross-device acceptance and realistic school-load benchmarks were not executed in this pass.
- **Operations:** no new migration in this pass. The preceding deployment and rollback requirements still apply. Production was not accessed, modified, migrated or deployed.

### Phase 2 verification evidence

- [Finance verification #50004135679](https://github.com/BBoltzmann/school-platform/actions/runs/50004135679), implementation commit `b3e6325`: **30 unit tests, 167 integration tests, 8 signed-in browser tests, and 161 frontend tests passed**. The workflow applied the branch migrations to disposable PostgreSQL 17, checked TypeScript, built the production frontend, and verified report PDF dimensions and one page per student. The signed-in bill test used the HTTP endpoints through a real signed-in browser context; it did not click through every bill UI control.
- [Earlier implementation checkpoint #50003803137](https://github.com/BBoltzmann/school-platform/actions/runs/50003803137) passed before adding the admission-decision regression and bill history. The final run supersedes it.
- The existing independent finance reconciliation remained green. The bill regression verified a stale preview returns 409, concurrent confirmations return the same reference, history contains exactly one matching record, the download opens as a PDF, and another student ID cannot retrieve it. It did not simulate concurrent payment posting during issuance or certify every billing lifecycle scenario.
- Local `npm run lint` was executed against the final implementation and failed with **18 errors, 14 warnings**; no rules or thresholds were weakened. Final local `npx tsc --noEmit`, `npm test`, and `git diff --check` passed.

## Final execution pass — implementation and benchmark scope

- Added effective-dated billing withdrawal/reinstatement on the student profile. Updates require both student and finance write permissions, a reason, and ordered alternating events. Backdated entries are logged without altering existing ledger rows. New manual, optional, fee-structure and class-tuition charges check billing eligibility at the later of the school-local current date or term start. This is billing eligibility, not a change to academic enrollment or the ordinary profile status. There is no automatic prorating, deleting, or rewriting of prior bills; legacy withdrawal dates remain unknown.
- Bill confirmation and payment posting/voiding share a tenant/student PostgreSQL lock. Payment void now saves actor, timestamp, reason, previous/resulting status and affected allocations in the audit trail. This is not certification of every financial mutation or all mixed-operation races.
- Fixed frontend lint findings with event-driven form initialization, derived selection fallbacks and explicit image dimensions. Lint now runs in branch CI with zero warnings allowed.
- Local reproducible benchmark: `cd frontend/web && node scripts/benchmark-report-cohorts.mjs`. Each run selected and rendered a 40-student, 15-subject class from a synthetic school, then parsed the PDF to verify 40 pages. Results: 1,000 students, roster **7.8 ms**, render **829.1 ms**; 5,000, **0.2 ms / 602.1 ms**; 10,000, **0.3 ms / 559.9 ms**. These timings include the local in-memory roster and PDF renderer only, not PostgreSQL, frontend networking or all-school output; warm-up affects comparisons. Dashboard, database search/finance/assessment queries, timetable and inventory load were not benchmarked at those sizes.
- This pass adds no schema migration. Production remains untouched; all release, backup, staging and rollback checks above still apply.
- CI [#50006034210](https://github.com/BBoltzmann/school-platform/actions/runs/50006034210) passed backend, zero-warning lint, TypeScript, frontend and PDF checks. Ten signed-in tests passed; a new standalone responsive case hit the real account login throttle (HTTP 429). The same viewport assertions now run within the existing authenticated lifecycle walkthrough, without changing the throttle or dropping assertions.
