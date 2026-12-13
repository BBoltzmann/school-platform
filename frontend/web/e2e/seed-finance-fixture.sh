#!/usr/bin/env bash
# Fictional billing records for the Finance verification workflows.
# Creates one school, one current session/term, two students in one class,
# two fee items, a partial payment, an overpayment (unallocated), a
# discount, debit/credit adjustments, and a voided payment. Writes the
# fixture + expected aggregates to frontend/web/e2e/finance-fixture.json.
set -euo pipefail
API=${E2E_API_URL:-http://127.0.0.1:5221}
ADMIN=admin@finance-e2e.test
ADMIN_PASSWORD=Fictional-admin-pass-123
TEACHER_PASSWORD=Fictional-teacher-pass-123

get() {
  local path=$1 token=${2:-} response code payload
  if [[ -n "$token" ]]; then
    response=$(curl -sS -w '\n%{http_code}' "$API$path" -H "Authorization: Bearer $token")
  else
    response=$(curl -sS -w '\n%{http_code}' "$API$path")
  fi
  code=${response##*$'\n'}
  payload=${response%$'\n'*}
  if (( code < 200 || code >= 300 )); then
    echo "GET $path returned HTTP $code: $payload" >&2
    return 1
  fi
  printf '%s' "$payload"
}

post() {
  local path=$1 body=$2 token=${3:-} response code payload
  if [[ -n "$token" ]]; then
    response=$(curl -sS -w '\n%{http_code}' "$API$path" -H 'Content-Type: application/json' -H "Authorization: Bearer $token" -d "$body")
  else
    response=$(curl -sS -w '\n%{http_code}' "$API$path" -H 'Content-Type: application/json' -d "$body")
  fi
  code=${response##*$'\n'}
  payload=${response%$'\n'*}
  if (( code < 200 || code >= 300 )); then
    echo "POST $path returned HTTP $code: $payload" >&2
    return 1
  fi
  printf '%s' "$payload"
}

post "/api/platform/bootstrap-school" '{"schoolName":"Finance Fictional School","slug":"finance-e2e","campusName":"Main Campus","adminEmail":"'"$ADMIN"'","adminFirstName":"Fictional","adminLastName":"Admin","adminPassword":"'"$ADMIN_PASSWORD"'"}' >/dev/null

login=$(post /api/auth/login '{"email":"'"$ADMIN"'","password":"'"$ADMIN_PASSWORD"'","tenantSlug":"finance-e2e"}')
admin_token=$(jq -er .accessToken <<<"$login")

# The bootstrap already created the first campus; reuse it instead of creating another.
campus=$(get /api/academics/setup "$admin_token")
campus_id=$(jq -er '.campuses[0].id' <<<"$campus")
session=$(post /api/academics/sessions '{"name":"Finance Session 2026","startDate":"2026-01-01","endDate":"2030-12-31","isCurrent":true}' "$admin_token")
session_id=$(jq -er .id <<<"$session")
term=$(post /api/academics/terms '{"academicSessionId":"'"$session_id"'","name":"Finance Term 1","startDate":"2026-01-01","endDate":"2030-12-31","sortOrder":1}' "$admin_token")
term_id=$(jq -er .id <<<"$term")
term_two=$(post /api/academics/terms '{"academicSessionId":"'"$session_id"'","name":"Finance Term 2","startDate":"2026-06-01","endDate":"2030-12-31","sortOrder":2}' "$admin_token")
term_two_id=$(jq -er .id <<<"$term_two")
level=$(post /api/academics/levels '{"name":"Junior Secondary","category":"Secondary","sortOrder":1}' "$admin_token")
level_id=$(jq -er .id <<<"$level")
class=$(post /api/academics/classes '{"campusId":"'"$campus_id"'","academicLevelId":"'"$level_id"'","name":"Finance JSS 1"}' "$admin_token")
class_id=$(jq -er .id <<<"$class")

make_student() {
  local admission=$1 first=$2 middle=$3 last=$4
  local middle_json='null'
  if [[ -n "$middle" ]]; then middle_json="\"$middle\""; fi
  post /api/students '{"admissionNumber":"'"$admission"'","firstName":"'"$first"'","middleName":'"$middle_json"',"lastName":"'"$last"'","dateOfBirth":"2010-01-01","gender":"Female","admissionDate":"2026-01-01","email":null,"phone":null,"academicSessionId":"'"$session_id"'","academicLevelId":"'"$level_id"'","classGroupId":"'"$class_id"'"}' "$admin_token"
}
ada=$(make_student "FIN-A-1" "Ada" "" "Lovelace"); ada_id=$(jq -er .id <<<"$ada")
ayo=$(make_student "FIN-A-2" "Ayo" "" "Obi"); ayo_id=$(jq -er .id <<<"$ayo")

tuition=$(post /api/fees/items '{"name":"Tuition","code":"TUI","description":"Tuition fees"}' "$admin_token")
tuition_id=$(jq -er .id <<<"$tuition")
sports=$(post /api/fees/items '{"name":"Sports","code":"SPO","description":"Sports fees"}' "$admin_token")
sports_id=$(jq -er .id <<<"$sports")

# Charges
post /api/fees/students/$ada_id/charges '{"academicTermId":"'"$term_id"'","feeItemId":"'"$tuition_id"'","description":"Tuition","amount":120000.25}' "$admin_token" >/dev/null
post /api/fees/students/$ada_id/charges '{"academicTermId":"'"$term_id"'","feeItemId":"'"$sports_id"'","description":"Sports","amount":40000}' "$admin_token" >/dev/null
post /api/fees/students/$ayo_id/charges '{"academicTermId":"'"$term_id"'","feeItemId":"'"$tuition_id"'","description":"Tuition","amount":100000}' "$admin_token" >/dev/null

# Payments: Ada partial (90k), Ada 50k then void (reversal), Ayo overpayment (140k, 40k unallocated)
payment_ada=$(post /api/fees/students/$ada_id/payments '{"academicTermId":"'"$term_id"'","amount":90000.10,"paymentMethod":"Cash","reference":"FIN-PAY-1","notes":null}' "$admin_token")
void_payment=$(post /api/fees/students/$ada_id/payments '{"academicTermId":"'"$term_id"'","amount":50000,"paymentMethod":"Card","reference":"FIN-PAY-VOID","notes":null}' "$admin_token")
void_id=$(jq -er .id <<<"$void_payment")
post /api/fees/students/$ada_id/payments/$void_id/void '{"reason":"Fictional test reversal"}' "$admin_token" >/dev/null
payment_ayo=$(post /api/fees/students/$ayo_id/payments '{"academicTermId":"'"$term_id"'","amount":140000,"paymentMethod":"Transfer","reference":"FIN-PAY-2","notes":null}' "$admin_token")
# A separate term's credit must not be included in Term 1's unallocated total.
post /api/fees/students/$ayo_id/payments '{"academicTermId":"'"$term_two_id"'","amount":12.34,"paymentMethod":"Cash","reference":"FIN-PAY-TERM-2","notes":null}' "$admin_token" >/dev/null

# Seeded discount applied to Ada
discount=$(post /api/fees/discounts '{"name":"Staff Discount","description":"Fictional staff discount","defaultAmount":15000}' "$admin_token")
discount_id=$(jq -er .id <<<"$discount")
post /api/fees/discounts/apply '{"discountDefinitionId":"'"$discount_id"'","academicSessionId":"'"$session_id"'","academicTermId":"'"$term_id"'","audienceType":"SelectedStudents","studentIds":["'"$ada_id"'"],"idempotencyKey":"fixture:discount:ada"}' "$admin_token" >/dev/null

# Adjustments: Ada debit 5k, Ayo credit 3k
post /api/fees/adjustments '{"studentId":"'"$ada_id"'","academicSessionId":"'"$session_id"'","academicTermId":"'"$term_id"'","type":"ManualDebit","amount":5000,"description":"Late fee","reason":"Fictional test"}' "$admin_token" >/dev/null
post /api/fees/adjustments '{"studentId":"'"$ayo_id"'","academicSessionId":"'"$session_id"'","academicTermId":"'"$term_id"'","type":"ManualCredit","amount":3000,"description":"Goodwill credit","reason":"Fictional test"}' "$admin_token" >/dev/null

# A teacher fixture, reusing the staff-seed invite pattern, so the Finance and
# Fee Management gates can be verified for a role that lacks finance access.
make_staff() {
  post /api/staff '{"staffNumber":"'"$1"'","firstName":"'"$2"'","middleName":null,"lastName":"Teacher","gender":"Female","dateOfBirth":null,"email":"'"$3"'","phone":"08000000000","address":null,"employmentDate":"2026-01-01","jobTitle":"Teacher","department":"Mathematics","employmentType":"Full-Time","isTeachingStaff":true}' "$admin_token"
}
teacher=$(make_staff TEACH-FIN-E2E Eligible eligible@finance-e2e.test); teacher_id=$(jq -er .id <<<"$teacher")
invitation=$(post "/api/staff/$teacher_id/teacher-invite" '{}' "$admin_token")
invite_url=$(jq -er .inviteUrl <<<"$invitation")
invite_token=$(python3 -c 'import sys,urllib.parse; print(urllib.parse.parse_qs(urllib.parse.urlparse(sys.argv[1]).query)["token"][0])' "$invite_url")
post /api/auth/teacher-invite/activate '{"token":"'"$invite_token"'","email":"eligible@finance-e2e.test","password":"'"$TEACHER_PASSWORD"'"}' >/dev/null

cat > frontend/web/e2e/finance-fixture.json <<JSON
{
  "tenant": "finance-e2e",
  "password": "$ADMIN_PASSWORD",
  "teacherEmail": "eligible@finance-e2e.test",
  "teacherPassword": "$TEACHER_PASSWORD",
  "adminEmail": "$ADMIN",
  "sessionId": "$session_id",
  "termId": "$term_id",
  "termTwoId": "$term_two_id",
  "termName": "Finance Term 1",
  "termTwoName": "Finance Term 2",
  "students": {
    "ada": { "id": "$ada_id", "name": "Ada Lovelace", "admissionNumber": "FIN-A-1", "className": "Finance JSS 1" },
    "ayo": { "id": "$ayo_id", "name": "Ayo Obi", "admissionNumber": "FIN-A-2", "className": "Finance JSS 1" }
  },
  "feeItems": {
    "tuition": { "id": "$tuition_id", "name": "Tuition" },
    "sports": { "id": "$sports_id", "name": "Sports" }
  },
  "expected": {
    "feesBilled": 260000.25,
    "paymentsReceived": 230000.10,
    "paymentsApplied": 190000.10,
    "unallocatedCredit": 40000,
    "grossOutstanding": 70000.15,
    "netFeesDue": 60000.15,
    "discountsApplied": 15000,
    "adjustmentsDebit": 5000,
    "adjustmentsCredit": 3000,
    "termTwoPaymentsReceived": 12.34,
    "byFeeType": {
      "tuition": { "billed": 220000.25, "applied": 190000.10, "outstanding": 30000.15 },
      "sports": { "billed": 40000, "applied": 0, "outstanding": 40000 }
    }
  }
}
JSON
