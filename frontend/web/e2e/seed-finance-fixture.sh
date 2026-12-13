#!/usr/bin/env bash
# Disposable PostgreSQL data for Finance session/term reconciliation tests.
set -euo pipefail
API=${E2E_API_URL:-http://127.0.0.1:5221}
ADMIN=admin@finance-e2e.test
ADMIN_PASSWORD=Fictional-admin-pass-123
TEACHER_PASSWORD=Fictional-teacher-pass-123

request() {
  local method=$1 path=$2 body=${3:-} token=${4:-} response code payload
  local args=(-sS -X "$method" -w '\n%{http_code}' "$API$path")
  if [[ -n "$body" ]]; then args+=(-H 'Content-Type: application/json' -d "$body"); fi
  if [[ -n "$token" ]]; then args+=(-H "Authorization: Bearer $token"); fi
  response=$(curl "${args[@]}")
  code=${response##*$'\n'}; payload=${response%$'\n'*}
  if (( code < 200 || code >= 300 )); then echo "$method $path returned HTTP $code: $payload" >&2; return 1; fi
  printf '%s' "$payload"
}
get() { request GET "$1" "" "${2:-}"; }
post() { request POST "$1" "$2" "${3:-}"; }

post /api/platform/bootstrap-school '{"schoolName":"Finance Fictional School","slug":"finance-e2e","campusName":"Main Campus","adminEmail":"'"$ADMIN"'","adminFirstName":"Fictional","adminLastName":"Admin","adminPassword":"'"$ADMIN_PASSWORD"'"}' >/dev/null
login=$(post /api/auth/login '{"email":"'"$ADMIN"'","password":"'"$ADMIN_PASSWORD"'","tenantSlug":"finance-e2e"}')
admin_token=$(jq -er .accessToken <<<"$login")
setup=$(get /api/academics/setup "$admin_token")
campus_id=$(jq -er '.campuses[0].id' <<<"$setup")
level=$(post /api/academics/levels '{"name":"Junior Secondary","category":"Secondary","sortOrder":1}' "$admin_token"); level_id=$(jq -er .id <<<"$level")
class=$(post /api/academics/classes '{"campusId":"'"$campus_id"'","academicLevelId":"'"$level_id"'","name":"Finance JSS 1"}' "$admin_token"); class_id=$(jq -er .id <<<"$class")

make_student() {
  local admission=$1 first=$2 last=$3 session=$4
  post /api/students '{"admissionNumber":"'"$admission"'","firstName":"'"$first"'","middleName":null,"lastName":"'"$last"'","dateOfBirth":"2010-01-01","gender":"Female","admissionDate":"2024-01-01","email":null,"phone":null,"academicSessionId":"'"$session"'","academicLevelId":"'"$level_id"'","classGroupId":"'"$class_id"'"}' "$admin_token"
}

# Previous session is temporarily current so fictional historical ledger entries can
# be created through the normal development APIs. Creating the current session later
# switches it back; no session selector is used to mutate school configuration.
past_session=$(post /api/academics/sessions '{"name":"Finance Session 2024-2025","startDate":"2024-01-01","endDate":"2025-12-31","isCurrent":true}' "$admin_token")
past_session_id=$(jq -er .id <<<"$past_session")
past_term=$(post /api/academics/terms '{"academicSessionId":"'"$past_session_id"'","name":"Finance Past Term","startDate":"2025-01-01","endDate":"2025-05-31","sortOrder":1}' "$admin_token")
past_term_id=$(jq -er .id <<<"$past_term")
past_ada=$(make_student FIN-P-1 Ada Historical "$past_session_id"); past_ada_id=$(jq -er .id <<<"$past_ada")
past_ayo=$(make_student FIN-P-2 Ayo Historical "$past_session_id"); past_ayo_id=$(jq -er .id <<<"$past_ayo")
tuition=$(post /api/fees/items '{"name":"Tuition","code":"TUI","description":"Tuition fees"}' "$admin_token"); tuition_id=$(jq -er .id <<<"$tuition")
sports=$(post /api/fees/items '{"name":"Sports","code":"SPO","description":"Sports fees"}' "$admin_token"); sports_id=$(jq -er .id <<<"$sports")
post /api/fees/students/$past_ada_id/charges '{"academicTermId":"'"$past_term_id"'","feeItemId":"'"$tuition_id"'","description":"Past tuition","amount":70000}' "$admin_token" >/dev/null
post /api/fees/students/$past_ayo_id/charges '{"academicTermId":"'"$past_term_id"'","feeItemId":"'"$sports_id"'","description":"Past sports","amount":40000}' "$admin_token" >/dev/null
post /api/fees/students/$past_ada_id/payments '{"academicTermId":"'"$past_term_id"'","amount":20000,"paymentMethod":"Cash","reference":"FIN-PAST-1","notes":null}' "$admin_token" >/dev/null
post /api/fees/students/$past_ayo_id/payments '{"academicTermId":"'"$past_term_id"'","amount":40000,"paymentMethod":"Transfer","reference":"FIN-PAST-2","notes":null}' "$admin_token" >/dev/null

# Create the school's configured current session after historical fixture work.
session=$(post /api/academics/sessions '{"name":"Finance Session 2026","startDate":"2026-01-01","endDate":"2031-12-31","isCurrent":true}' "$admin_token")
session_id=$(jq -er .id <<<"$session")
term=$(post /api/academics/terms '{"academicSessionId":"'"$session_id"'","name":"Finance Term 1","startDate":"2026-01-01","endDate":"2027-12-31","sortOrder":1}' "$admin_token"); term_id=$(jq -er .id <<<"$term")
term_two=$(post /api/academics/terms '{"academicSessionId":"'"$session_id"'","name":"Finance Term 2","startDate":"2028-01-01","endDate":"2031-12-31","sortOrder":2}' "$admin_token"); term_two_id=$(jq -er .id <<<"$term_two")
ada=$(make_student FIN-A-1 Ada Lovelace "$session_id"); ada_id=$(jq -er .id <<<"$ada")
ayo=$(make_student FIN-A-2 Ayo Obi "$session_id"); ayo_id=$(jq -er .id <<<"$ayo")

# Current-session fee charges and two fee types.
post /api/fees/students/$ada_id/charges '{"academicTermId":"'"$term_id"'","feeItemId":"'"$tuition_id"'","description":"Tuition","amount":120000.25}' "$admin_token" >/dev/null
post /api/fees/students/$ada_id/charges '{"academicTermId":"'"$term_id"'","feeItemId":"'"$sports_id"'","description":"Sports","amount":40000}' "$admin_token" >/dev/null
post /api/fees/students/$ayo_id/charges '{"academicTermId":"'"$term_id"'","feeItemId":"'"$tuition_id"'","description":"Tuition","amount":100000}' "$admin_token" >/dev/null

# Partial payment, reversed payment, and a real overpayment/unallocated credit.
post /api/fees/students/$ada_id/payments '{"academicTermId":"'"$term_id"'","amount":90000.10,"paymentMethod":"Cash","reference":"FIN-PAY-1","notes":null}' "$admin_token" >/dev/null
void_payment=$(post /api/fees/students/$ada_id/payments '{"academicTermId":"'"$term_id"'","amount":50000,"paymentMethod":"Card","reference":"FIN-PAY-VOID","notes":null}' "$admin_token")
void_id=$(jq -er .id <<<"$void_payment")
post /api/fees/students/$ada_id/payments/$void_id/void '{"reason":"Fictional test reversal"}' "$admin_token" >/dev/null
post /api/fees/students/$ayo_id/payments '{"academicTermId":"'"$term_id"'","amount":140000,"paymentMethod":"Transfer","reference":"FIN-PAY-2","notes":null}' "$admin_token" >/dev/null
# Distinct term credit tests selected-period calculation.
post /api/fees/students/$ayo_id/payments '{"academicTermId":"'"$term_two_id"'","amount":12.34,"paymentMethod":"Cash","reference":"FIN-PAY-TERM-2","notes":null}' "$admin_token" >/dev/null

discount=$(post /api/fees/discounts '{"name":"Staff Discount","description":"Fictional staff discount","defaultAmount":15000}' "$admin_token"); discount_id=$(jq -er .id <<<"$discount")
post /api/fees/discounts/apply '{"discountDefinitionId":"'"$discount_id"'","academicSessionId":"'"$session_id"'","academicTermId":"'"$term_id"'","audienceType":"SelectedStudents","studentIds":["'"$ada_id"'"],"idempotencyKey":"fixture:discount:ada"}' "$admin_token" >/dev/null
post /api/fees/adjustments '{"studentId":"'"$ada_id"'","academicSessionId":"'"$session_id"'","academicTermId":"'"$term_id"'","type":"ManualDebit","amount":5000,"description":"Late fee","reason":"Fictional test"}' "$admin_token" >/dev/null
post /api/fees/adjustments '{"studentId":"'"$ayo_id"'","academicSessionId":"'"$session_id"'","academicTermId":"'"$term_id"'","type":"ManualCredit","amount":3000,"description":"Goodwill credit","reason":"Fictional test"}' "$admin_token" >/dev/null

# A teacher fixture exercises the existing finance permission denial.
teacher=$(post /api/staff '{"staffNumber":"TEACH-FIN-E2E","firstName":"Eligible","middleName":null,"lastName":"Teacher","gender":"Female","dateOfBirth":null,"email":"eligible@finance-e2e.test","phone":"08000000000","address":null,"employmentDate":"2026-01-01","jobTitle":"Teacher","department":"Mathematics","employmentType":"Full-Time","isTeachingStaff":true}' "$admin_token")
teacher_id=$(jq -er .id <<<"$teacher")
invitation=$(post "/api/staff/$teacher_id/teacher-invite" '{}' "$admin_token")
invite_url=$(jq -er .inviteUrl <<<"$invitation")
invite_token=$(python3 -c 'import sys,urllib.parse; print(urllib.parse.parse_qs(urllib.parse.urlparse(sys.argv[1]).query)["token"][0])' "$invite_url")
post /api/auth/teacher-invite/activate '{"token":"'"$invite_token"'","email":"eligible@finance-e2e.test","password":"'"$TEACHER_PASSWORD"'"}' >/dev/null

# A second fictional tenant supplies a real foreign term ID for tenant-scope rejection.
FOREIGN_ADMIN=admin@finance-foreign-e2e.test
FOREIGN_PASSWORD=Fictional-foreign-pass-123
post /api/platform/bootstrap-school '{"schoolName":"Finance Foreign Fictional School","slug":"finance-foreign-e2e","campusName":"Foreign Campus","adminEmail":"'"$FOREIGN_ADMIN"'","adminFirstName":"Foreign","adminLastName":"Admin","adminPassword":"'"$FOREIGN_PASSWORD"'"}' >/dev/null
foreign_login=$(post /api/auth/login '{"email":"'"$FOREIGN_ADMIN"'","password":"'"$FOREIGN_PASSWORD"'","tenantSlug":"finance-foreign-e2e"}')
foreign_token=$(jq -er .accessToken <<<"$foreign_login")
foreign_session=$(post /api/academics/sessions '{"name":"Foreign Session","startDate":"2026-01-01","endDate":"2030-12-31","isCurrent":true}' "$foreign_token")
foreign_session_id=$(jq -er .id <<<"$foreign_session")
foreign_term=$(post /api/academics/terms '{"academicSessionId":"'"$foreign_session_id"'","name":"Foreign Term","startDate":"2026-01-01","endDate":"2030-12-31","sortOrder":1}' "$foreign_token")
foreign_term_id=$(jq -er .id <<<"$foreign_term")

cat > frontend/web/e2e/finance-fixture.json <<JSON
{
  "tenant":"finance-e2e","password":"$ADMIN_PASSWORD","adminEmail":"$ADMIN",
  "teacherEmail":"eligible@finance-e2e.test","teacherPassword":"$TEACHER_PASSWORD",
  "sessionId":"$session_id","termId":"$term_id","termName":"Finance Term 1","termTwoId":"$term_two_id","termTwoName":"Finance Term 2",
  "pastSessionId":"$past_session_id","pastSessionName":"Finance Session 2024-2025","pastTermId":"$past_term_id","pastTermName":"Finance Past Term",
  "foreignSessionId":"$foreign_session_id","foreignTermId":"$foreign_term_id",
  "students":{"ada":{"id":"$ada_id","name":"Ada Lovelace","admissionNumber":"FIN-A-1"},"ayo":{"id":"$ayo_id","name":"Ayo Obi","admissionNumber":"FIN-A-2"}},
  "expected":{
    "current":{"session":"$session_id","term":"$term_id","billed":260000.25,"cash":230000.10,"allocated":190000.10,"unallocated":40000,"outstanding":60000.15,"collectionRate":73.1,"studentsOwing":1,"fullyPaidStudents":1,"studentAccountCount":2,"accounting":{"grossCharges":260000.25,"discounts":15000,"debitAdjustments":5000,"creditAdjustments":3000,"netCharges":247000.25,"allocatedPayments":190000.10,"unallocatedPayments":40000,"preAdjustmentOutstanding":70000.15,"studentCreditSurplus":43000,"portfolioNetPosition":17000.15},
      "tuition":{"billed":220000.25,"allocated":190000.10,"outstanding":30000.15},"sports":{"billed":40000,"allocated":0,"outstanding":40000}},
    "previous":{"session":"$past_session_id","term":"$past_term_id","billed":110000,"cash":60000,"allocated":60000,"unallocated":0,"outstanding":50000,"collectionRate":54.5,"studentsOwing":1,"fullyPaidStudents":1,"studentAccountCount":2,
      "tuition":{"billed":70000,"allocated":20000,"outstanding":50000},"sports":{"billed":40000,"allocated":40000,"outstanding":0}},
    "termTwo":{"session":"$session_id","term":"$term_two_id","billed":0,"cash":12.34,"allocated":0,"unallocated":12.34,"outstanding":0,"collectionRate":0,"studentsOwing":0,"fullyPaidStudents":0,"studentAccountCount":0}
  }
}
JSON
