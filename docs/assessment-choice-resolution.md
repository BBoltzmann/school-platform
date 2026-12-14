# Assessment readiness and legacy parallel choices

Administrators open **Assessments → Assessment readiness and student choices** at
`/app/antioch-college/assessments/readiness`, select First Term, and review each SS2
parallel group. Four active SS2 pupils must be reviewed in each applicable group.
Choices apply to the session, not just the selected term. Evidence therefore shows
non-voided scores across the session; legacy entry compatibility uses the exact term.

A single-subject score history is preselected as **Suggested from existing scores**.
Check **Confirm this student's choice** only after reviewing it. Conflicting evidence
requires the additional acknowledgment. For pupils without evidence, consult school
enrolment records; do not guess. Save confirmed choices. Existing scores are preserved.
New groups and membership changes remain drafts until every active pupil has a valid
choice and the administrator explicitly activates the group.

Explicit choices always control entry eligibility. Without a choice, an active pupil
can continue entry only for a subject with non-voided scores in the same tenant,
class, session and term. This never writes a choice. Historical gradebooks and their
Excel exports retain stored marks, including marks no longer eligible for editing.
Missing components are a separate configuration task; use the component action in
the readiness report. Weights must total 100% for assessment readiness.

## Read-only diagnostic and reviewed repair

The page's **Download dry-run report** exports assignment readiness and student evidence.
The CLI uses an existing administrator bearer token from the environment (never a
password or a token on the command line). Its output includes pupil names and should
be stored privately, not committed.

```sh
node scripts/assessment-choice-repair.mjs \
  --base-url https://school-platform-production-09fa.up.railway.app \
  --term 5939918a-e6dc-41a8-b9cb-d41c07e7c2a2
```

Set `ASSESSMENT_ADMIN_TOKEN` securely in the invoking environment. By default, even
when `--reviewed choices.json` is provided, only GET requests are issued. To apply,
add **both** `--reviewed choices.json --apply`. The backend validates the complete
request and saves it in one serializable transaction, with unique student/group
constraints, optimistic review checks, and audit events. Repeating identical choices
is a no-op. A concurrent-change response requires reloading and reviewing again.

Reviewed file format (replace placeholders with stable IDs from the report):

```json
{"groups":[{"groupId":"GROUP_ID","classGroupId":"CLASS_ID","academicSessionId":"SESSION_ID","academicTermId":"TERM_ID","activate":false,"choices":[{"studentId":"STUDENT_ID","subjectId":"SUBJECT_ID","expectedSubjectId":null,"confirmed":true,"confirmConflictingScores":false}]}]}
```

Never convert suggestions to confirmed choices automatically. `expectedSubjectId`
is the choice at review time, or null when unresolved. `confirmConflictingScores`
is true only after an administrator reviews marks in other alternatives.

## Deployment

Migration `20261214070000_AddParallelChoiceDraft` adds a false-by-default draft flag;
it changes no existing choices, groups' activation states, assessments, or scores.
Apply this additive migration before deploying code that reads the flag. No data
backfill runs automatically. Choice resolution remains an explicit administrator task.
