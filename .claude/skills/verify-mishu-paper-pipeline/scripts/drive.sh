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
working() { [ "$(field "$1" "[.passes[].stages[].rounds[].sessions[] | select(.key==\"$2\" and .state==\"working\")] | length")" = 1 ]; }
started() { [ "$(count_key "$1" "$2")" -ge 1 ]; }

keys_of() {
  local session
  session=$(field "$1" .session)
  curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq -r --arg s "$session" \
    '[.sessions[] | select(.parent==$s and .delegation != null)] | sort_by(.createdAt) | map(.delegation.prompt | split("\n")[0] | capture("^Paper run step (?<key>\\S+) \\((candidate|critic|refine)\\)$") | .key) | join(" ")'
}
count_key() { keys_of "$1" | tr ' ' '\n' | grep -cx "$2"; }
prompt_of() { curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq -r --arg s "$(field "$1" .session)" --arg k "$2" '.sessions[] | select(.parent==$s and (.delegation.prompt // "" | startswith("Paper run step \($k) "))) | .delegation.prompt'; }

save_run() { run_of "$1" | jq . >"$MISHU_VERIFY_EVID/run-$2.json"; }
stop_run() { api POST "/api/paper/runs/$1/stop" | jq -r .run.status; }

canned() {
  local out=$MISHU_VERIFY_SCRATCH/canned-$1.txt
  [ -f "$out" ] || python3 -I -B "$MISHU_VERIFY_UPSTREAM/skills/research-pipeline/scripts/canned_run.py" "$MISHU_VERIFY_SCRATCH/canned-$1" "${@:2}" >"$out"
  echo "$out"
}
canned_keys() { grep -v '^{' "$(canned "$@")" | sort | tr '\n' ' ' | sed 's/ $//'; }
canon() { jq -cS 'walk(if type == "number" then . + 0 else . end)'; }
canned_end() { grep '^{' "$(canned "$@")" | tail -1 | jq '{step, reason, budget, export}' | canon; }
sorted() { tr ' ' '\n' | sort | tr '\n' ' ' | sed 's/ $//'; }
ended() { local s; s=$(field "$1" '"\(.status) \([.gates[].kind] | join(","))"'); [ "$s" = "finished " ] || [ "$s" = "waiting budget" ]; }

RUN_ID=
run_scenario() {
  local name=$1 json=$2
  shift 2
  scenario "$json" "$name"
  RUN_ID=$(new_run "$name")
  until_true "the $name run to end" 400 ended "$RUN_ID" || return 1
  save_run "$RUN_ID" "$name"
  check "$name: Mishu ran exactly the sessions canned_run.py${*:+ $*} runs, each once" "$(keys_of "$RUN_ID" | sorted)" "$(canned_keys "$name" "$@")"
  check "$name: the run ends as canned_run.py's own driver ends it (reason, budget, export with its audits)" "$(field "$RUN_ID" '.step | {step, reason, budget, export}' | canon)" "$(canned_end "$name" "$@")"
}

check_trajectory() {
  local id=$1 name=$2 trajectory
  trajectory=$(api GET "/api/paper/runs/$id/trajectory")
  printf '%s\n' "$trajectory" | jq . >"$MISHU_VERIFY_EVID/trajectory-$name.json"
  check "$name: the trajectory route lists every session Mishu started, from pipeline.py status" \
    "$(printf '%s\n' "$trajectory" | jq -r '[.trajectory.passes[].stages[].rounds[].sessions[].key] | join(" ")' | sorted)" "$(keys_of "$id" | sorted)"
  check "$name: the trajectory has the run's passes, next step and export" \
    "$(printf '%s\n' "$trajectory" | jq '[[.trajectory.passes[].cause], .trajectory.next.step, .trajectory.next.reason, .trajectory.export]' | canon)" \
    "$(field "$id" '[[.passes[].cause], .step.step, .step.reason, .step.export]' | canon)"
}
side_roles() { field "$1" "[.passes[$2].stages[] | select(.stage==\"$3\") | .rounds[].sessions[] | \"\(.role) \(.side)\"] | join(\",\")"; }

FIRST=p0/limitations/r0/limitation-extractor

flow_happy() {
  local id session dir keys
  run_scenario happy '{}' || return
  id=$RUN_ID
  keys=$(keys_of "$id")
  echo "$keys" | tr ' ' '\n' >"$MISHU_VERIFY_EVID/keys-happy.txt"
  check "happy: the run started at 3.1 with the limitation extractor" "$(echo "$keys" | cut -d' ' -f1-3)" "$FIRST p0/limitations/r0/limitation-verifier p0/limitations/r1/limitation-extractor"
  check "happy: next says done, accepted, and exports pass 0 after the I4 and I1 audits passed" \
    "$(field "$id" '"\(.status) \(.step.step) \(.step.reason) \(.step.export.paper) \(.step.export.audits.method.verdict) \(.step.export.audits.score.passed)"')" "finished done accepted pass-0/07-paper/paper/main.pdf aligned true"
  check "happy: the last sessions are the method audit (I4), then the score audit (I1)" "$(echo "$keys" | tr ' ' '\n' | tail -3 | tr '\n' ' ')" \
    "p0/method-audit/r0/method-auditor p0/score-audit/r0/score-extractor p0/score-audit/r0/score-reproducer "
  check_trajectory "$id" happy
  local view described
  view=$(field "$id" '.passes[0] | "\(.n) \(.cause) \([.stages[] | "\(.group) \(.stage)"] | join(","))"')
  described=$(python3 -B "$MISHU_VERIFY_UPSTREAM/skills/research-pipeline/scripts/pipeline.py" describe | jq -r --argjson seen "$(field "$id" '[.passes[0].stages[].stage]')" '[.stages[] | select(.id as $s | $seen | index($s)) | "\(.section) \(.id)"] | join(",")')
  check "happy: the view lists the stages the run reached in describe's Table 1 order, from 3.1 to 3.6" "$view" "0 start $described"
  check "happy: the run went through every stage describe lists, from 3.1 limitations to 3.6 score-audit" "$described" \
    "$(python3 -B "$MISHU_VERIFY_UPSTREAM/skills/research-pipeline/scripts/pipeline.py" describe | jq -r '[.stages[] | "\(.section) \(.id)"] | join(",")')"
  check "happy: the side is per session: the extractor is the candidate in round 0 and the refine step in round 1" \
    "$(field "$id" '[.passes[0].stages[0].rounds[] | .sessions[] | select(.role=="limitation-extractor") | .side] | join(",")')" "candidate,refine"
  check "happy: the review round shows the score of its review.json" "$(field "$id" '.passes[0].stages[] | select(.stage=="review") | .rounds[0].score')" 8
  session=$(field "$id" .session)
  dir=$(field "$id" .dir)
  check "happy: every role session is an assign child of the run session, working in the run directory" \
    "$(curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq -r --arg s "$session" '[.sessions[] | select(.parent==$s) | "\(.delegation.via) \(.cwd)"] | unique | join(",")')" "assign $dir"
  check "happy: the team tree shows the run session with one child per key" \
    "$(api GET /api/comms/teams | jq -r --arg s "$session" '.teams[] | select(.id==$s) | "\(.depth) \(.children | length)"')" "0 $(echo "$keys" | wc -w | tr -d ' ')"
  check "happy: the first task is the key line, then the prompt next gave, unchanged" "$(prompt_of "$id" "$FIRST")" \
    "Paper run step $FIRST (candidate)
Read \`$MISHU_VERIFY_UPSTREAM/skills/research-pipeline/roles/limitation-extractor.md\` in full and follow it. Run directory: \`$dir\`. Round: \`0\`. Inputs: \`$dir/target\`. Write \`$dir/01-limitations/r0/limitations.md\` last."
  check_match "happy: the run session got each role's final reply as a result message" \
    "$(curl -fsS "$MISHU_VERIFY_URL/api/comms/messages?session=$session" | jq -r '[.messages[] | select(.kind=="result") | .text] | join("|")')" "attempt 1 of p0/meta/r0/meta-reviewer wrote "
  check "happy: the upstream exported the result and holds the uploaded target" \
    "$(jq -r .paper "$dir/export/manifest.json") $(cat "$dir"/target/*.pdf)" "pass-0/07-paper/paper/main.pdf %PDF-1.4 target paper for happy"
  check "happy: the run list holds the run, finished" "$(curl -fsS "$MISHU_VERIFY_URL/api/paper/runs" | jq -r --arg id "$id" '.runs[] | select(.id==$id) | .status')" finished
  check "happy: a stage field is refused" \
    "$(EXPECT=400 api POST /api/paper/runs '{"target":{"kind":"arxiv","id":"2609.19644"},"stage":"draft"}' | jq -r .error.code)" bad-request
}

flow_ablation_wins() {
  local id
  run_scenario ablation-wins '{"ablation":"refine-wins"}' --ablation refine-wins || return
  id=$RUN_ID
  check "ablation-wins: the refinement won, so pass 1 (ablation-refine) ran 3.4 to 3.6 again and is the export" \
    "$(field "$id" '"\([.passes[] | "\(.n) \(.cause) \(.stages[0].stage)"] | join(",")) \(.step.export.pass) \(.step.export.paper)"')" "0 start limitations,1 ablation-refine ablation 1 pass-1/07-paper/paper/main.pdf"
  check "ablation-wins: the ablation critic's back edge ran the full-set engineer, the I2 filter and the result comparison, each in its own session" \
    "$(side_roles "$id" 0 ablation)" "ablation-planner candidate,ablation-coder candidate,ablation-coder candidate,ablation-critic critic,full-set-engineer refine,spec-checker critic,result-comparison critic"
  check "ablation-wins: the result comparison said better" \
    "$(api GET "/api/paper/runs/$id/trajectory" | jq -r '.trajectory.passes[0].stages[] | select(.stage=="ablation") | .rounds[0].sessions[] | select(.role=="result-comparison") | .better')" true
  check "ablation-wins: the back edge ran once: pass 1 started at the ablation planner and its critic did not refine again" \
    "$(count_key "$id" p1/ablation/r0/ablation-planner) $(count_key "$id" p1/ablation/r0/full-set-engineer)" "1 0"
  check_trajectory "$id" ablation-wins
}

flow_meta_loses() {
  local id
  run_scenario meta-loses '{"meta":"refine-loses"}' --meta refine-loses || return
  id=$RUN_ID
  check "meta-loses: the meta refinement lost, so the run ended with the outputs of pass 0" \
    "$(field "$id" '"\(.status) \(.step.reason) \([.passes[].cause] | join(",")) \(.step.export.pass) \(.step.export.paper)"')" "finished refinement-lost start 0 pass-0/07-paper/paper/main.pdf"
  check "meta-loses: the meta-review's back edge ran the full-set engineer, the I2 filter and the result comparison" \
    "$(side_roles "$id" 0 meta)" "meta-reviewer critic,full-set-engineer refine,spec-checker critic,result-comparison critic"
  check "meta-loses: the result comparison said not better, and no session of a pass 1 started" \
    "$(api GET "/api/paper/runs/$id/trajectory" | jq -r '.trajectory.passes[0].stages[] | select(.stage=="meta") | .rounds[0].sessions[] | select(.role=="result-comparison") | .better') $(keys_of "$id" | tr ' ' '\n' | grep -c '^p1/')" "false 0"
  check "meta-loses: the audits ran on pass 0 after the lost refinement" "$(keys_of "$id" | tr ' ' '\n' | tail -1)" p0/score-audit/r0/score-reproducer
  check_trajectory "$id" meta-loses
}

flow_scenarios() {
  run_scenario ideas-stuck '{"ideas":"stuck"}' --ideas stuck
  check "ideas-stuck: the subset engineer ran both rounds on s0" "$(keys_of "$RUN_ID" | tr ' ' '\n' | grep -c '^p0/subset/r[0-9]*/subset-engineer/s0$')" 2
  run_scenario ideas-none '{"ideas":"none"}' --ideas none
  check "ideas-none: no Good idea after K rounds opens the budget gate for evolution_rounds" "$(field "$RUN_ID" '"\(.status) \(.gates[0].reason) \(.gates[0].budget)"')" "waiting no-good-idea evolution_rounds"
  run_scenario spec-flag-s0 '{"spec":"flag-s0"}' --spec flag-s0
  check "spec-flag-s0: the I2 filter flagged s0, so s0 is no candidate and the selector chose s1" \
    "$(jq -r '[.[].id] | index("s0")' "$(field "$RUN_ID" .dir)/05-select/candidates.json") $(jq -r .idea "$(field "$RUN_ID" .dir)/05-select/selection.json")" "null s1"
  run_scenario spec-flag-refine '{"spec":"flag-refine"}' --spec flag-refine
  run_scenario ablation-loses '{"ablation":"refine-loses"}' --ablation refine-loses
  run_scenario ablation-always '{"ablation":"refine-always"}' --ablation refine-always
  check "ablation-always: the ablation critic refined in both passes, but the back edge ran once" \
    "$(field "$RUN_ID" '[.passes[].cause] | join(",")') $(keys_of "$RUN_ID" | tr ' ' '\n' | grep -c '/ablation/r0/full-set-engineer$')" "start,ablation-refine 1"
  run_scenario meta-wins '{"meta":"refine-wins"}' --meta refine-wins
  check "meta-wins: the meta refinement won, so pass 1 (meta-refine) is the export" "$(field "$RUN_ID" '"\([.passes[].cause] | join(",")) \(.step.export.pass)"')" "start,meta-refine 1"
  run_scenario method-misaligned '{"method":"misaligned"}' --method misaligned
  check "method-misaligned: the method writer fixed a copy, and that copy is the export" "$(field "$RUN_ID" '"\(.step.export.audits.method.rectified) \(.step.export.paper)"')" "true pass-0/09-audit/method/paper/main.pdf"
  run_scenario scores-mismatch '{"scores":"mismatch"}' --scores mismatch
  check "scores-mismatch: a score that does not reproduce fails I1 and the run still exports" "$(field "$RUN_ID" '"\(.status) \(.step.export.audits.score.passed) \(.step.export.audits.score.scores[0].match)"')" "finished false false"
  run_scenario scores-none '{"scores":"none"}' --scores none
}

flow_new_data() {
  scenario '{"review":"rebuttal"}' new-data
  local id dir
  id=$(new_run new-data)
  until_true "a new-data gate" 300 has_gate "$id" new-data
  save_run "$id" new-data-gate
  dir=$(field "$id" .dir)
  check "new-data: the run waits on gate new-data-0-0 for task t2 of the planner's tasks.json" \
    "$(field "$id" '"\(.status) \(.gates[0].id) \(.gates[0].taskIds | join(",")) \(.gates[0].plan)"')" "waiting new-data-0-0 t2 $dir/pass-0/07-paper/rounds/0/tasks.json"
  api POST "/api/paper/runs/$id/gates/new-data-0-0" '{"kind":"new-data","responses":{"t2":"We cannot collect new data before the deadline."}}' >/dev/null
  until_true "new-data run to finish" 300 has_status "$id" finished
  check "new-data: the answer is the file ask_authors named" "$(cat "$dir/pass-0/07-paper/rounds/0/author_responses/t2.md")" "We cannot collect new data before the deadline."
  check "new-data: a coder ran task t1 and none ran task t2" "$(count_key "$id" p0/review/r0/rebuttal-coder/t1) $(count_key "$id" p0/review/r0/rebuttal-coder/t2)" "1 0"
}

flow_stalled() {
  scenario '{"skip":{"p0/limitations/r0/limitation-extractor":2}}' stalled
  local id gate
  id=$(new_run stalled)
  until_true "a stalled gate" 120 has_gate "$id" stalled
  save_run "$id" stalled-gate
  gate=$(field "$id" '.gates[0].id')
  check "stalled: two extractor sessions ended without limitations.md" "$(field "$id" '"\(.gates[0].step) \(.gates[0].sessions | length)"') $(count_key "$id" $FIRST)" "$FIRST 2 2"
  api POST "/api/paper/runs/$id/gates/$(jq -rn --arg g "$gate" '$g | @uri')" '{"kind":"stalled"}' >/dev/null
  until_true "the verifier after the retry" 60 started "$id" p0/limitations/r0/limitation-verifier
  check "stalled: the retry started exactly one more extractor, which wrote the artifact" "$(count_key "$id" $FIRST)" 3
  check "stalled: stop answers stopped" "$(stop_run "$id")" stopped
  local before
  before=$(keys_of "$id")
  sleep 2
  check "stalled: a stopped run starts nothing more" "$(keys_of "$id")" "$before"
}

flow_budget() {
  scenario '{"meta":"refine-always"}' budget
  local id dir
  id=$(new_run budget)
  until_true "a budget gate" 400 has_gate "$id" budget
  save_run "$id" budget-gate
  check "budget: done on a spent budget opens the budget gate for that budget" \
    "$(field "$id" '"\(.status) \(.gates[0].reason) \(.gates[0].budget) \([.passes[] | .cause] | join(","))"')" "waiting budget-spent meta_refinements start,meta-refine"
  api POST "/api/paper/runs/$id/gates/budget" '{"kind":"budget","by":1,"reason":"one more refinement"}' >/dev/null
  until_true "the third pass to spend the budget again" 400 sh -c "[ \"\$(curl -fsS $MISHU_VERIFY_URL/api/paper/runs/$id | jq -r '\"\(.run.passes | length) \(.run.gates | length)\"')\" = '3 1' ]"
  save_run "$id" budget-again
  dir=$(field "$id" .dir)
  check "budget: pipeline.py extend logged the reason, and the run went on for one more pass" \
    "$(jq -r '"\(.budget_log[-1].reason) \(.budgets.meta_refinements)"' "$dir/run.json") $(field "$id" '[.passes[] | .cause] | join(",")')" "one more refinement 2 start,meta-refine,meta-refine"
  stop_run "$id" >/dev/null
}

flow_invalid() {
  scenario '{"broken":{"p0/limitations/r0/limitation-verifier":1}}' invalid
  local id dir fix
  id=$(new_run invalid)
  until_true "the run to go on after the fix" 120 started "$id" p0/limitations/r1/limitation-extractor
  save_run "$id" invalid
  dir=$(field "$id" .dir)
  fix=$(keys_of "$id" | tr ' ' '\n' | grep '~' || true)
  check_match "invalid: a fresh verifier took the invalid verdict.json under its own key" "$(keys_of "$id")" \
    "^$FIRST p0/limitations/r0/limitation-verifier p0/limitations/r0/limitation-verifier~[0-9a-f]{8} p0/limitations/r1/limitation-extractor"
  check_match "invalid: its task is the prompt next gave, which carries the error" "$(prompt_of "$id" "$fix")" \
    "Fix it:
$dir/01-limitations/r0/verdict.json: not valid JSON"
  stop_run "$id" >/dev/null
}

flow_inputs() {
  scenario "{\"hold\":{\"p0/review/r0/reviewer\":\"$MISHU_VERIFY_SCRATCH/go-inputs\"}}" inputs
  local id dir results
  id=$(new_run inputs)
  until_true "the reviewer to work" 300 working "$id" p0/review/r0/reviewer
  dir=$(field "$id" .dir)
  results=$dir/$(field "$id" .best.results)
  echo "The method now beats the baseline by 3 points." >>"$results"
  touch "$MISHU_VERIFY_SCRATCH/go-inputs"
  until_true "an input-changed gate" 60 has_gate "$id" input-changed
  save_run "$id" inputs-gate
  check "inputs: the changed results file opens the input-changed gate" "$(field "$id" '"\(.status) \(.gates[0].id) \(.gates[0].files | join(","))"')" "waiting input-changed $results"
  api POST "/api/paper/runs/$id/gates/input-changed" '{"kind":"input-changed","reason":"reran the benchmark"}' >/dev/null
  until_true "inputs run to finish" 120 has_status "$id" finished
  check "inputs: pipeline.py repin logged the reason and the file" "$(jq -r '.log[-1] | "\(.reason) \(.changed | join(","))"' "$dir/pass-0/07-paper/inputs.lock.json")" "reran the benchmark $results"
}

flow_reapply() {
  scenario "{\"hold\":{\"$FIRST\":\"$MISHU_VERIFY_SCRATCH/go-reapply\"}}" reapply
  local id
  id=$(new_run reapply)
  until_true "the extractor to work" 60 working "$id" $FIRST
  check "reapply: disable answers disabled" "$(api POST /api/plugins/paper-pipeline/disable '{}' | jq -r .state)" disabled
  check "reapply: the paper routes answer 404 while it is off" "$(EXPECT=404 api GET "/api/paper/runs/$id" | jq -r .error.message)" "the paper-pipeline plugin is not running"
  check "reapply: enable answers active" "$(api POST /api/plugins/paper-pipeline/enable '{}' | jq -r .state)" active
  until_true "the extractor to be watched again" 30 working "$id" $FIRST
  check "reapply: enable started no second extractor" "$(count_key "$id" $FIRST)" 1
  touch "$MISHU_VERIFY_SCRATCH/go-reapply"
  until_true "the verifier" 60 started "$id" p0/limitations/r0/limitation-verifier
  check "reapply: the run went on from the same extractor" "$(keys_of "$id" | cut -d' ' -f1-2)" "$FIRST p0/limitations/r0/limitation-verifier"
  stop_run "$id" >/dev/null
}

flow_views() {
  scenario '{"ablation":"refine-wins"}' views
  local id dir traj status session
  id=$(new_run views)
  until_true "views run to finish" 300 has_status "$id" finished
  dir=$(field "$id" .dir)
  traj=$MISHU_VERIFY_EVID/trajectory-views.json
  api GET "/api/paper/runs/$id/trajectory" >/dev/null
  curl -fsS "$MISHU_VERIFY_URL/api/paper/runs/$id/trajectory" | jq . >"$traj"
  check "views: the trajectory is the run view and pipeline.py status together, for the same run" "$(jq -r '"\(.run.id == "'"$id"'") \(.run.status) \(.trajectory.contract)"' "$traj")" "true finished research-pipeline/1"
  check "views: the trajectory lists the two passes of the winning back edge, the second caused by the ablation refinement" "$(jq -r '[.trajectory.passes[] | .cause] | join(",")' "$traj")" "start,ablation-refine"
  check "views: every session the run view placed is in the trajectory under the same key" \
    "$(jq -r '[.run.passes[].stages[].rounds[].sessions[].key | split("~")[0]] | unique | sort | join(" ")' "$traj")" \
    "$(jq -r '[.trajectory.passes[].stages[].rounds[].sessions[] | select(.state=="done") | .key] | unique | sort | join(" ")' "$traj")"
  check "views: the trajectory carries the critic's verdict and note that the run view lacks" "$(jq -r '[.trajectory.passes[0].stages[] | select(.stage=="ablation") | .rounds[0].sessions[] | select(.role=="ablation-critic") | "\(.verdict) \(.outcome) \(.note)"] | join("")' "$traj")" "refine refine canned"
  check "views: every role session of the run view says when it started, and a finished run has an end time no earlier than the start for each" \
    "$(jq -r '[.run.passes[].stages[].rounds[].sessions[] | select((.startedAt | type) != "string" or (.endedAt != null and .endedAt < .startedAt) or (.state == "ended" and (.endedAt | type) != "string"))] | length' "$traj")" 0
  check "views: every role session of the run view lists the files it wrote as an array of paths relative to the run folder" \
    "$(jq -r '[.run.passes[].stages[].rounds[].sessions[] | select((.files | type) != "array" or any(.files[]; startswith("/") or startswith("..")))] | length' "$traj")" 0
  check "views: the export names the paper, and the file route serves it as a PDF" \
    "$(curl -sS -o /dev/null -w '%{http_code} %{content_type}' "$MISHU_VERIFY_URL/api/paper/runs/$id/file?path=$(jq -rn --arg p "$(jq -r .trajectory.export.paper "$traj")" '$p | @uri')")" "200 application/pdf"
  check "views: the file route serves a text artifact as plain text, whatever its name" \
    "$(curl -sS -o /dev/null -w '%{http_code} %{content_type}' "$MISHU_VERIFY_URL/api/paper/runs/$id/file?path=run.json")" "200 text/plain; charset=utf-8"
  check "views: a path outside the run folder is refused with 403" "$(curl -sS -o /dev/null -w '%{http_code}' "$MISHU_VERIFY_URL/api/paper/runs/$id/file?path=..%2F..%2Fsettings.json")" 403
  check "views: a folder is refused with 400 and a missing file is 404" \
    "$(curl -sS -o /dev/null -w '%{http_code}' "$MISHU_VERIFY_URL/api/paper/runs/$id/file?path=target") $(curl -sS -o /dev/null -w '%{http_code}' "$MISHU_VERIFY_URL/api/paper/runs/$id/file?path=nothing.txt")" "400 404"
  check "views: an unknown run has no trajectory and no files" "$(EXPECT=404 api GET /api/paper/runs/nope/trajectory | jq -r .error.code) $(curl -sS -o /dev/null -w '%{http_code}' "$MISHU_VERIFY_URL/api/paper/runs/nope/file?path=run.json")" "not-found 404"
  check "views: the plugin contributes the Run tab for sessions in a team, the rail entry and the settings page" \
    "$(curl -fsS "$MISHU_VERIFY_URL/api/slots/panel.tab" | jq -r '[.entries[] | select(.plugin=="paper-pipeline") | "\(.id) \(.payload.visibleFor)"] | join(",")') $(curl -fsS "$MISHU_VERIFY_URL/api/slots/rail.entry" | jq -r '[.entries[] | select(.plugin=="paper-pipeline") | .id] | join(",")') $(curl -fsS "$MISHU_VERIFY_URL/api/slots/settings.section" | jq -r '[.entries[] | select(.plugin=="paper-pipeline") | .id] | join(",")')" "run team runs settings"
  status=$(field "$id" .status)
  session=$(field "$id" .session)
  check "views: the run and its chat are in the run list" "$(curl -fsS "$MISHU_VERIFY_URL/api/paper/runs" | jq -r --arg id "$id" --arg s "$session" '[.runs[] | select(.id==$id and .session==$s)] | length') $status" "1 finished"
  echo "$dir" >"$MISHU_VERIFY_EVID/dir-views.txt"
}

flow_restart() {
  scenario "{\"hold\":{\"$FIRST\":\"$MISHU_VERIFY_SCRATCH/go-restart\"}}" restart
  local id
  id=$(new_run restart)
  until_true "the extractor to work" 60 working "$id" $FIRST
  "$S/crash.sh" >/dev/null
  "$S/relaunch.sh" >/dev/null
  until_true "a fresh extractor after the restart" 60 working "$id" $FIRST
  save_run "$id" restart-after
  check "restart: the cut extractor counts as one attempt and one fresh extractor took the step" \
    "$(field "$id" '[.passes[0].stages[0].rounds[0].sessions[] | select(.role=="limitation-extractor") | .state] | join(",")')" "cut,working"
  touch "$MISHU_VERIFY_SCRATCH/go-restart"
  until_true "the verifier after the restart" 60 started "$id" p0/limitations/r0/limitation-verifier
  check "restart: no step started twice beyond the cut one" "$(keys_of "$id" | cut -d' ' -f1-3)" "$FIRST $FIRST p0/limitations/r0/limitation-verifier"
  stop_run "$id" >/dev/null
}

FLOWS=(happy views ablation_wins meta_loses scenarios new_data stalled budget invalid inputs reapply restart)
selected=("$@")
[ "${#selected[@]}" = 0 ] || [ "${selected[0]}" = all ] && selected=("${FLOWS[@]}")
for flow in "${selected[@]}"; do "flow_${flow//-/_}"; done

echo "passed $pass, failed $failed" | tee "$MISHU_VERIFY_EVID/drive-summary.txt"
[ "$failed" = 0 ]
