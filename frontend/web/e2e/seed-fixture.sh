#!/usr/bin/env bash
set -euo pipefail
API=http://127.0.0.1:5221
ADMIN=admin@e2e-school.test
ADMIN_PASSWORD=Fictional-admin-pass-123
TEACHER_PASSWORD=Fictional-teacher-pass-123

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
get() { curl --fail-with-body -sS "$API$1" -H "Authorization: Bearer $2"; }

post /api/platform/bootstrap-school '{"schoolName":"E2E Fictional School","slug":"e2e-school","campusName":"Main Campus","adminEmail":"'"$ADMIN"'","adminFirstName":"Fictional","adminLastName":"Admin","adminPassword":"'"$ADMIN_PASSWORD"'"}' >/dev/null
login=$(post /api/auth/login '{"email":"'"$ADMIN"'","password":"'"$ADMIN_PASSWORD"'","tenantSlug":"e2e-school"}')
admin_token=$(jq -er .accessToken <<<"$login")

campus=$(post /api/academics/campuses '{"name":"E2E Annex Campus"}' "$admin_token")
campus_id=$(jq -er .id <<<"$campus")
session=$(post /api/academics/sessions '{"name":"E2E Current Session","startDate":"2025-01-01","endDate":"2030-12-31","isCurrent":true}' "$admin_token")
session_id=$(jq -er .id <<<"$session")
old_session=$(post /api/academics/sessions '{"name":"E2E Past Session","startDate":"2020-01-01","endDate":"2020-12-31","isCurrent":false}' "$admin_token")
old_session_id=$(jq -er .id <<<"$old_session")
term=$(post /api/academics/terms '{"academicSessionId":"'"$session_id"'","name":"E2E Term 1","startDate":"2025-01-01","endDate":"2030-12-31","sortOrder":1}' "$admin_token")
level=$(post /api/academics/levels '{"name":"Junior Secondary","category":"Secondary","sortOrder":1}' "$admin_token")
level_id=$(jq -er .id <<<"$level")
math=$(post /api/academics/subjects '{"name":"Mathematics","code":"MATH-E2E","category":"Core"}' "$admin_token")
math_id=$(jq -er .id <<<"$math")
art=$(post /api/academics/subjects '{"name":"Art","code":"ART-E2E","category":"Core"}' "$admin_token")
art_id=$(jq -er .id <<<"$art")

make_class() { post /api/academics/classes '{"campusId":"'"$campus_id"'","academicLevelId":"'"$level_id"'","name":"'"$1"'"}' "$admin_token"; }
c1=$(make_class 'JSS 1'); c1_id=$(jq -er .id <<<"$c1")
c2=$(make_class 'JSS 2'); c2_id=$(jq -er .id <<<"$c2")
cold=$(make_class 'Past JSS'); cold_id=$(jq -er .id <<<"$cold")

make_student() {
  local class_id=$1 admission=$2 first=$3
  post /api/students '{"admissionNumber":"'"$admission"'","firstName":"'"$first"'","middleName":null,"lastName":"Learner","dateOfBirth":"2010-01-01","gender":"Female","admissionDate":"2025-01-01","email":null,"phone":null,"academicSessionId":"'"$session_id"'","academicLevelId":"'"$level_id"'","classGroupId":"'"$class_id"'"}' "$admin_token"
}
make_student "$c1_id" E2E-J1 Ada
make_student "$c1_id" E2E-J1B Ayo
make_student "$c2_id" E2E-J2 Bisi

make_staff() {
  post /api/staff '{"staffNumber":"'"$1"'","firstName":"'"$2"'","middleName":null,"lastName":"Teacher","gender":"Female","dateOfBirth":null,"email":"'"$3"'","phone":"08000000000","address":null,"employmentDate":"2025-01-01","jobTitle":"Teacher","department":"Mathematics","employmentType":"Full-Time","isTeachingStaff":true}' "$admin_token"
}
eligible=$(make_staff TEACH-E2E Eligible eligible@e2e-school.test); eligible_id=$(jq -er .id <<<"$eligible")
ineligible=$(make_staff NOASSIGN-E2E Denied denied@e2e-school.test); ineligible_id=$(jq -er .id <<<"$ineligible")
past=$(make_staff PAST-E2E Past past@e2e-school.test); past_id=$(jq -er .id <<<"$past")

assign() { post /api/teaching-assignments '{"staffMemberId":"'"$1"'","academicSessionId":"'"$2"'","classGroupId":"'"$3"'","subjectId":"'"$math_id"'"}' "$admin_token" >/dev/null; }
assign "$eligible_id" "$session_id" "$c1_id"
assign "$eligible_id" "$session_id" "$c2_id"
assign "$past_id" "$old_session_id" "$cold_id"

invite_and_activate() {
  local staff_id=$1 email=$2
  invitation=$(post "/api/staff/$staff_id/teacher-invite" '{}' "$admin_token")
  invite_url=$(jq -er .inviteUrl <<<"$invitation")
  invite_token=$(python3 -c 'import sys,urllib.parse; print(urllib.parse.parse_qs(urllib.parse.urlparse(sys.argv[1]).query)["token"][0])' "$invite_url")
  post /api/auth/teacher-invite/activate '{"token":"'"$invite_token"'","email":"'"$email"'","password":"'"$TEACHER_PASSWORD"'"}' >/dev/null
}
invite_and_activate "$eligible_id" eligible@e2e-school.test
invite_and_activate "$ineligible_id" denied@e2e-school.test
invite_and_activate "$past_id" past@e2e-school.test

cat > frontend/web/e2e/fixture.json <<EOF
{"art":"$art_id","session":"$session_id","tenant":"e2e-school","password":"$TEACHER_PASSWORD","eligible":"eligible@e2e-school.test","ineligible":"denied@e2e-school.test","past":"past@e2e-school.test","class1":"$c1_id","class2":"$c2_id","pastClass":"$cold_id","subject":"$math_id","term":"$(jq -er .id <<<"$term")","adminEmail":"$ADMIN","adminPassword":"$ADMIN_PASSWORD"}
EOF
