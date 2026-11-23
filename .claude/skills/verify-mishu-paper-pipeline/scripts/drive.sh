#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq
load_state
S=$(cd "$(dirname "$0")" && pwd)

pass=0
failed=0
check() {
  local label=$1 got=$2 want=$3
  if [ "$got" = "$want" ]; then echo "PASS  $label"; pass=$((pass + 1)); else echo "FAIL  $label: got '$got', want '$want'"; failed=$((failed + 1)); fi
}
check_match() {
  local label=$1 got=$2 pattern=$3
  if [[ $got =~ $pattern ]]; then echo "PASS  $label"; pass=$((pass + 1)); else echo "FAIL  $label: got '$got', want /$pattern/"; failed=$((failed + 1)); fi
}

api() { "$S/call.sh" "$@" 2>/dev/null; }

scenario() { printf '%s\n' "$1" >"$MISHU_VERIFY_SCRATCH/scenario.json"; cp "$MISHU_VERIFY_SCRATCH/scenario.json" "$MISHU_VERIFY_EVID/scenario-$2.json"; }

new_run() {
  local upload
  upload=$(printf '%%PDF-1.4 target paper for %s\n' "$1" | curl -fsS -X POST -H 'content-type: application/pdf' --data-binary @- "$MISHU_VERIFY_URL/api/paper/uploads" | tee "$MISHU_VERIFY_EVID/upload-$1.json" | jq -r .upload)
  api POST /api/paper/runs "$(jq -nc --arg u "$upload" --arg n "$1.pdf" '{target:{kind:"upload",upload:$u,name:$n}}')" | jq -r .run.id
}

run_of() { curl -fsS "$MISHU_VERIFY_URL/api/paper/runs/$1" | jq .run; }
field() { run_of "$1" | jq -r "$2"; }

until_true() {
  local label=$1 seconds=$2 end
  shift 2
  end=$(( $(date +%s) + seconds ))
  while [ "$(date +%s)" -le "$end" ]; do "$@" && return 0; sleep 0.2; done
  echo "FAIL  timed out waiting for $label"; failed=$((failed + 1)); return 1
}
has_status() { [ "$(field "$1" .status)" = "$2" ]; }
has_gate() { [ "$(field "$1" "[.gates[] | select(.kind==\"$2\")] | length")" -gt 0 ]; }
working() { [ "$(field "$1" "[.passes[].stages[].rounds[].sessions[] | select(.key==\"$1/$2\" and .state==\"working\")] | length")" = 1 ]; }

# The steps of a run in start order, read from the first line of each child's task.
keys_of() {
  local session
  session=$(field "$1" .session)
  curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq -r --arg s "$session" --arg r "$1/" \
    '[.sessions[] | select(.parent==$s and .delegation != null)] | sort_by(.createdAt) | map(.delegation.prompt | split("\n")[0] | select(startswith("Paper run step ")) | ltrimstr("Paper run step ") | ltrimstr($r)) | join(" ")'
}
count_key() { keys_of "$1" | tr ' ' '\n' | grep -cx "$2"; }

save_run() { run_of "$1" | jq . >"$MISHU_VERIFY_EVID/run-$2.json"; }

HAPPY='1/draft/-/- 1/review/0/- 1/plan/0/- 1/code/0/t1 1/enhance/0/- 1/review/1/-'

flow_happy() {
  scenario '{"scores":[5,8]}' happy
  local id session dir
  id=$(new_run happy)
  until_true "happy run to finish" 90 has_status "$id" finished
  save_run "$id" happy
  check "happy: every step ran once, in the peer-review-drafting order" "$(keys_of "$id")" "$HAPPY"
  check "happy: next says done, accepted, with the scores of both rounds" "$(field "$id" '.step | "\(.step) \(.reason) \(.scores | join(","))"')" "done accepted 5,8"
  check "happy: the view places them under 3.5-3.6 draft and review" \
    "$(field "$id" '[.passes[] | "\(.n) \(.cause)", (.stages[] | "\(.group) \(.stage) \([.rounds[] | "\(.k):\(.score // "-"):\([.sessions[].role] | join("+"))"] | join(" "))")] | join("; ")')" \
    "1 start; 3.5-3.6 draft 0:-:drafter; 3.5-3.6 review 0:5:reviewer+rebuttal-planner+rebuttal-coder+enhancer 1:8:reviewer"
  session=$(field "$id" .session)
  dir=$(field "$id" .dir)
  check "happy: every role session is an assign child of the run session, working in the run directory" \
    "$(curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq -r --arg s "$session" '[.sessions[] | select(.parent==$s) | "\(.delegation.via) \(.cwd)"] | unique | join(",")')" "assign $dir"
  check "happy: the team tree shows the run session with its six role sessions" \
    "$(api GET /api/comms/teams | jq -r --arg s "$session" '.teams[] | select(.id==$s) | "\(.depth) \(.children | length)"')" "0 6"
  check_match "happy: the run session got each role's final reply as a result message" \
    "$(curl -fsS "$MISHU_VERIFY_URL/api/comms/messages?session=$session" | jq -r '[.messages[] | select(.kind=="result") | .text] | join("|")')" "attempt 1 of review/1/- wrote rounds/1/review.json"
  check "happy: the real loop.py validated the artifacts the roles wrote, and the run directory holds the uploaded target" \
    "$(jq -r '.score' "$dir/rounds/1/review.json") $(test -f "$dir/inputs.lock.json" && echo pinned) $(cat "$dir"/target/*.pdf)" "8 pinned %PDF-1.4 target paper for happy"
  check_match "happy: the reviewer's task is the scholar-peer role line for round 1" \
    "$(curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq -r --arg p "Paper run step $id/1/review/1/-" '.sessions[] | select(.delegation.prompt // "" | startswith($p)) | .delegation.prompt')" \
    "skills/scholar-peer/SKILL.md in full and follow it for the run directory .*, round 1,"
  check "happy: the run list holds the run, finished" "$(curl -fsS "$MISHU_VERIFY_URL/api/paper/runs" | jq -r --arg id "$id" '.runs[] | select(.id==$id) | .status')" finished
  check "happy: a stage field is refused" \
    "$(EXPECT=400 api POST /api/paper/runs '{"target":{"kind":"arxiv","id":"2609.19644"},"stage":"draft"}' | jq -r .error.code)" bad-request
}

flow_new_data() {
  scenario '{"scores":[5,8],"tasks":[{"id":"n1","kind":"new_data"},{"id":"t1","kind":"existing_data"}]}' new-data
  local id dir
  id=$(new_run new-data)
  until_true "a new-data gate" 60 has_gate "$id" new-data
  save_run "$id" new-data-gate
  check "new-data: the run waits on gate new-data-0 for task n1" "$(field "$id" '"\(.status) \(.gates[0].id) \(.gates[0].taskIds | join(","))"')" "waiting new-data-0 n1"
  api POST "/api/paper/runs/$id/gates/new-data-0" '{"kind":"new-data","responses":{"n1":"We reran it on the full set."}}' >/dev/null
  until_true "new-data run to finish" 90 has_status "$id" finished
  dir=$(field "$id" .dir)
  check "new-data: the answer is the author response file the upstream reads" "$(cat "$dir/rounds/0/author_responses/n1.md")" "We reran it on the full set."
  check "new-data: no role session ran task n1" "$(count_key "$id" 1/code/0/n1)" 0
}

flow_stalled() {
  scenario '{"scores":[5,8],"skip":{"review/1/-":2}}' stalled
  local id gate
  id=$(new_run stalled)
  until_true "a stalled gate" 90 has_gate "$id" stalled
  save_run "$id" stalled-gate
  gate=$(field "$id" '.gates[0].id')
  check "stalled: two reviewer sessions for round 1 ended without review.json" "$(field "$id" '"\(.gates[0].step | split("/")[1:] | join("/")) \(.gates[0].sessions | length)"') $(count_key "$id" 1/review/1/-)" "1/review/1/- 2 2"
  api POST "/api/paper/runs/$id/gates/$(jq -rn --arg g "$gate" '$g | @uri')" '{"kind":"stalled"}' >/dev/null
  until_true "stalled run to finish" 60 has_status "$id" finished
  check "stalled: the retry started exactly one more reviewer, which wrote the review" "$(count_key "$id" 1/review/1/-)" 3
}

flow_budget() {
  scenario '{"scores":[3,4,5,9]}' budget
  local id
  id=$(new_run budget)
  until_true "a budget gate" 120 has_gate "$id" budget
  save_run "$id" budget-gate
  check "budget: done on the round budget opens the budget gate" "$(field "$id" '"\(.status) \(.gates[0].reason) \(.step.scores | join(","))"')" "waiting round budget spent 3,4,5"
  api POST "/api/paper/runs/$id/gates/budget" '{"kind":"budget","rounds":1,"reason":"one more round"}' >/dev/null
  until_true "budget run to finish" 120 has_status "$id" finished
  check "budget: loop.py extend logged the reason and the run reached 9" \
    "$(jq -r '.round_budget_log[-1].reason' "$(field "$id" .dir)/run.json") $(field "$id" '.step.scores | join(",")')" "one more round 3,4,5,9"
}

flow_invalid() {
  scenario '{"scores":[5,8],"broken":{"review/0/-":1}}' invalid
  local id fix
  id=$(new_run invalid)
  until_true "invalid run to finish" 90 has_status "$id" finished
  fix=$(keys_of "$id" | tr ' ' '\n' | grep '^1/review~')
  check_match "invalid: a fresh reviewer took the invalid review.json under its own key" "$(keys_of "$id")" "^1/draft/-/- 1/review/0/- 1/review~[0-9a-f]{8}/0/- 1/plan/0/-"
  check_match "invalid: its task carries loop.py's error text" \
    "$(curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq -r --arg p "Paper run step $id/$fix" '.sessions[] | select(.delegation.prompt // "" | startswith($p)) | .delegation.prompt')" \
    "rounds/0/review.json: score must be a number from 1 to 10, got 99"
}

flow_inputs() {
  scenario "{\"scores\":[5,8],\"hold\":{\"review/0/-\":\"$MISHU_VERIFY_SCRATCH/go-inputs\"}}" inputs
  local id dir
  id=$(new_run inputs)
  until_true "the reviewer to work" 60 working "$id" 1/review/0/-
  dir=$(field "$id" .dir)
  echo "The harness method now beats the baseline by 3 points." >>"$dir.inputs/results.md"
  touch "$MISHU_VERIFY_SCRATCH/go-inputs"
  until_true "an input-changed gate" 60 has_gate "$id" input-changed
  save_run "$id" inputs-gate
  check "inputs: the changed results file opens the input-changed gate" "$(field "$id" '"\(.status) \(.gates[0].id) \(.gates[0].files | join(","))"')" "waiting input-changed $dir.inputs/results.md"
  api POST "/api/paper/runs/$id/gates/input-changed" '{"kind":"input-changed","reason":"reran the benchmark"}' >/dev/null
  until_true "inputs run to finish" 90 has_status "$id" finished
  check "inputs: loop.py repin logged the reason and the file" "$(jq -r '.log[-1] | "\(.reason) \(.changed | join(","))"' "$dir/inputs.lock.json")" "reran the benchmark $dir.inputs/results.md"
}

flow_reapply() {
  scenario "{\"scores\":[5,8],\"hold\":{\"review/0/-\":\"$MISHU_VERIFY_SCRATCH/go-reapply\"}}" reapply
  local id
  id=$(new_run reapply)
  until_true "the reviewer to work" 60 working "$id" 1/review/0/-
  check "reapply: disable answers disabled" "$(api POST /api/plugins/paper-pipeline/disable '{}' | jq -r .state)" disabled
  check "reapply: the paper routes answer 404 while it is off" "$(EXPECT=404 api GET "/api/paper/runs/$id" | jq -r .error.message)" "the paper-pipeline plugin is not running"
  check "reapply: enable answers active" "$(api POST /api/plugins/paper-pipeline/enable '{}' | jq -r .state)" active
  until_true "the reviewer to be watched again" 30 working "$id" 1/review/0/-
  check "reapply: enable started no second reviewer" "$(count_key "$id" 1/review/0/-)" 1
  touch "$MISHU_VERIFY_SCRATCH/go-reapply"
  until_true "reapply run to finish" 90 has_status "$id" finished
  check "reapply: the run went on from the same reviewer" "$(keys_of "$id")" "$HAPPY"
}

flow_restart() {
  scenario "{\"scores\":[5,8],\"hold\":{\"review/0/-\":\"$MISHU_VERIFY_SCRATCH/go-restart\"}}" restart
  local id
  id=$(new_run restart)
  until_true "the reviewer to work" 60 working "$id" 1/review/0/-
  "$S/crash.sh" >/dev/null
  "$S/relaunch.sh" >/dev/null
  until_true "a fresh reviewer after the restart" 60 working "$id" 1/review/0/-
  save_run "$id" restart-after
  check "restart: the cut reviewer counts as one attempt and one fresh reviewer took the step" \
    "$(field "$id" '[.passes[0].stages[] | select(.stage=="review") | .rounds[0].sessions[] | .state] | join(",")')" "cut,working"
  touch "$MISHU_VERIFY_SCRATCH/go-restart"
  until_true "restart run to finish" 90 has_status "$id" finished
  check "restart: no step started twice beyond the cut one" "$(keys_of "$id")" "1/draft/-/- 1/review/0/- 1/review/0/- 1/plan/0/- 1/code/0/t1 1/enhance/0/- 1/review/1/-"
}

FLOWS=(happy new_data stalled budget invalid inputs reapply restart)
selected=("$@")
[ "${#selected[@]}" = 0 ] || [ "${selected[0]}" = all ] && selected=("${FLOWS[@]}")
for flow in "${selected[@]}"; do "flow_${flow//-/_}"; done

echo "passed $pass, failed $failed" | tee "$MISHU_VERIFY_EVID/drive-summary.txt"
[ "$failed" = 0 ]
