#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq
load_state
S=$SKILL_DIR/scripts
LIB=$MISHU_VERIFY_DATA/skills
pass=0
failed=0

ok() { echo "PASS  $1"; pass=$((pass + 1)); }
bad() { echo "FAIL  $1 ($2)"; failed=$((failed + 1)); }
expect() {
  local label=$1; shift
  local n=$# json filter
  json=${!n}
  filter=${*:n-1:1}
  local args=("${@:1:n-2}")
  if echo "$json" | jq -e ${args[@]+"${args[@]}"} "$filter" >/dev/null 2>&1; then ok "$label"; else bad "$label" "$(echo "$json" | head -c 300)"; fi
}
call() { "$S/call.sh" "$@" 2>/dev/null; }
new_session() { call POST /api/sessions '{"agent":"fake","cwd":"/tmp","title":"review probe"}' | jq -r .id; }
say() { call POST "/api/sessions/$1/prompt" "$(jq -n --arg t "$2" '{text: $t}')" >/dev/null; }
turn() { say "$1" "$2"; "$S/wait-status.sh" "$1" idle 20 >/dev/null; }
log() { curl -fsS "$MISHU_VERIFY_URL/api/skill-review/log"; }
log_len() { log | jq '.entries | length'; }
trigger() {
  local before; before=$(log_len)
  turn "$1" 'tools 3'
  "$S/wait-log.sh" $((before + 1)) 25 >/dev/null
}
rows() { jq -s --arg t 'Skill review (automatic)' '[.[] | select(.kind=="user" and .text==$t)] | length' "$MISHU_VERIFY_DATA/sessions/$1.events.jsonl"; }

feature_settings() {
  echo "== settings"
  local got; got=$(call GET /api/skill-review/settings)
  expect "settings defaults: on, 15 calls, inline, wait until idle, 24000/40000" '.settings | .enabled and .threshold == 15 and .style == "inline" and .waitUntilIdle and .bodyLimit == 24000 and .refsLimit == 40000 and .skipNonInteractive and (.includeSubagents | not)' "$got"
  got=$(call POST /api/skill-review/settings '{"threshold":3}')
  expect "update threshold to 3" '.settings.threshold == 3' "$got"
  got=$(curl -fsS "$MISHU_VERIFY_URL/api/slots/settings.section")
  expect "settings.section slot carries the new value" '.entries | length == 1 and .[0].payload.settings.threshold == 3 and .[0].payload.title == "Self-improvement"' "$got"
  got=$(EXPECT=400 call POST /api/skill-review/settings '{"threshold":0}')
  expect "threshold 0 is refused with 400" '.error.code == "bad-request"' "$got"
}

feature_threshold() {
  echo "== threshold and inline run"
  local id before; id=$(new_session); before=$(log_len)
  turn "$id" 'tools 2'
  sleep 1
  [ "$(log_len)" = "$before" ] && ok "2 calls with threshold 3 start no review" || bad "no review below threshold" "log grew"
  turn "$id" 'tools 1'
  "$S/wait-log.sh" $((before + 1)) 20 >/dev/null
  local entry; entry=$(log | jq ".entries[$before]")
  expect "third call starts one inline review with the transcript line" --arg id "$id" '.session == $id and .toolCalls == 3 and .style == "inline" and .line == "Skill review: nothing saved"' "$entry"
  [ "$(rows "$id")" = 1 ] && ok "the session transcript holds one review row" || bad "review row count" "$(rows "$id")"
  turn "$id" 'pong'
  sleep 1
  [ "$(log_len)" = $((before + 1)) ] && ok "the next turn does not review again" || bad "double review" "log length $(log_len)"
}

feature_reset() {
  echo "== reset on a skill write"
  local id before; id=$(new_session); before=$(log_len)
  turn "$id" 'tools 2'
  turn "$id" "writeskill $LIB/probe/SKILL.md"
  turn "$id" 'tools 2'
  sleep 1
  [ "$(log_len)" = "$before" ] && ok "2 calls, a skill write, 2 calls: no review (4 calls without the reset would fire)" || bad "write did not reset" "log grew"
  [ -f "$LIB/probe/SKILL.md" ] && ok "the write landed in the library" || bad "probe skill missing" "$LIB/probe/SKILL.md"
}

feature_ownership() {
  echo "== ownership"
  local id; id=$(new_session)
  "$S/plan.sh" probe/SKILL.md $'---\nname: probe\n---\nchanged by the review\n' >/dev/null
  trigger "$id"
  local entry; entry=$(log | jq '.entries[-1]')
  expect "a change to a user-owned skill is proposed, not applied" '.outcome.kind == "proposed" and .outcome.skills == ["probe"] and .line == "Skill review: proposed a change to probe" and (.proposals | length > 0)' "$entry"
  grep -q 'written-by-fake' "$LIB/probe/SKILL.md" && ok "the user-owned file is unchanged" || bad "file changed" "$(cat "$LIB/probe/SKILL.md")"
  local prop; prop=$(echo "$entry" | jq -r .proposals)
  grep -q 'changed by the review' "$prop/probe/SKILL.md" && ok "the proposal was kept" || bad "proposal missing" "$prop"
  call POST /api/skill-review/skills/probe '{"autoUpdate":true}' >/dev/null
  trigger "$id"
  entry=$(log | jq '.entries[-1]')
  expect "with auto-update on the patch is applied" '.outcome.kind == "patched" and .line == "Skill review: patched probe"' "$entry"
  grep -q 'changed by the review' "$LIB/probe/SKILL.md" && ok "the library file holds the patch" || bad "patch missing" ""
  "$S/plan.sh" fresh-one/SKILL.md $'---\nname: fresh-one\n---\nnew\n' >/dev/null
  trigger "$id"
  expect "a new skill is saved" '.entries[-1] | .outcome.kind == "saved" and .line == "Skill review: saved fresh-one"' "$(log)"
  expect "the ownership table lists it as agent-owned with auto-update" '.skills | map(select(.name=="fresh-one"))[0] | .owner == "agent" and .autoUpdate' "$(call GET /api/skill-review/skills)"
  expect "the probe skill stays yours with auto-update on" '.skills | map(select(.name=="probe"))[0] | .owner == "user" and .autoUpdate' "$(call GET /api/skill-review/skills)"
  local folder
  for folder in $(curl -fsS "$MISHU_VERIFY_URL/api/skill-review/settings" | jq -r '.settings.publishTo[]'); do
    [ "$(readlink "$folder/fresh-one")" = "$LIB/fresh-one" ] && ok "fresh-one is linked into $(basename "$folder")" || bad "fresh-one is not linked into $folder" "$(ls -l "$folder" 2>&1 | head -3)"
  done
  local first; first=$(curl -fsS "$MISHU_VERIFY_URL/api/skill-review/settings" | jq -r '.settings.publishTo[0]')
  mkdir -p "$first/occupied-one" && echo mine >"$first/occupied-one/SKILL.md"
  "$S/plan.sh" occupied-one/SKILL.md $'---\nname: occupied-one\n---\nnew\n' >/dev/null
  trigger "$id"
  expect "a skill whose name a folder of yours holds is reported blocked in that folder" --arg f "$first" '.skills | map(select(.name=="occupied-one"))[0].blockedIn == [$f]' "$(call GET /api/skill-review/skills)"
  [ "$(cat "$first/occupied-one/SKILL.md")" = mine ] && [ ! -L "$first/occupied-one" ] && ok "your folder was left alone" || bad "your folder was touched" ""
}

feature_limits() {
  echo "== size limits"
  local id; id=$(new_session)
  call POST /api/skill-review/settings '{"bodyLimit":1000}' >/dev/null
  local big; big=$(head -c 1500 /dev/zero | tr '\0' 'a')
  "$S/plan.sh" big-one/SKILL.md "$(printf -- '---\nname: big-one\n---\n%s\n' "$big")" >/dev/null
  trigger "$id"
  expect "a 1500 char body against a 1000 limit is refused" '.entries[-1] | .outcome.kind == "blocked" and .outcome.skills == ["big-one"]' "$(log)"
  [ ! -e "$LIB/big-one/SKILL.md" ] && ok "the refused file is gone" || bad "big file kept" ""
  call POST /api/skill-review/settings '{"bodyLimit":24000}' >/dev/null
}

feature_fallback() {
  echo "== no session/fork: fresh session with a digest"
  local id; id=$(new_session)
  "$S/plan.sh" clear >/dev/null
  call POST /api/skill-review/settings '{"style":"fork","waitUntilIdle":false}' >/dev/null
  trigger "$id"
  expect "style fork on an agent without session/fork runs as a fresh session" '.entries[-1] | .style == "fresh"' "$(log)"
  [ "$(rows "$id")" = 0 ] && ok "no review row in the user transcript" || bad "review row in transcript" ""
  call POST /api/skill-review/settings '{"style":"inline"}' >/dev/null
}

feature_fork() {
  echo "== fork run keeps the transcript clean"
  local id; id=$(new_session)
  call POST /api/skill-review/settings '{"threshold":3,"style":"fork","waitUntilIdle":false}' >/dev/null
  "$S/plan.sh" forked/SKILL.md $'---\nname: forked\n---\nfrom a fork\n' >/dev/null
  trigger "$id"
  expect "session/fork is used when the agent advertises it" '.entries[-1] | .style == "fork" and .outcome.kind == "saved"' "$(log)"
  [ "$(rows "$id")" = 0 ] && ok "no review row in the user transcript" || bad "review row in transcript" ""
  ! grep -q 'skill-review' "$MISHU_VERIFY_DATA/sessions/$id.events.jsonl" && ok "the review prompt never reached the stored transcript" || bad "prompt in transcript" ""
}

feature_wait() {
  echo "== wait until idle"
  call POST /api/skill-review/settings '{"waitUntilIdle":true}' >/dev/null
  "$S/plan.sh" clear >/dev/null
  local busy worker before; busy=$(new_session); worker=$(new_session); before=$(log_len)
  say "$busy" 'slow'
  turn "$worker" 'tools 3'
  sleep 0.6
  expect "the review is queued while another agent works" --arg w "$worker" '.queued | length == 1 and .[0].session == $w' "$(call GET /api/skill-review/state)"
  [ "$(log_len)" = "$before" ] && ok "nothing ran yet" || bad "ran while busy" ""
  "$S/wait-status.sh" "$busy" idle 20 >/dev/null
  "$S/wait-log.sh" $((before + 1)) 20 >/dev/null
  expect "it ran once the other agent was idle" --arg w "$worker" '.entries[-1] | .session == $w' "$(log)"
}

feature_cancel() {
  echo "== a new message cancels a fork review"
  local id before; id=$(new_session); before=$(log_len)
  call POST /api/skill-review/settings '{"waitUntilIdle":false}' >/dev/null
  say "$id" 'tools 3'
  "$S/wait-status.sh" "$id" idle 20 >/dev/null
  sleep 0.5
  expect "the review is running" --arg i "$id" '.running == $i' "$(call GET /api/skill-review/state)"
  turn "$id" 'pong'
  "$S/wait-log.sh" $((before + 1)) 20 >/dev/null
  expect "the review was cancelled with the quiet row" '.entries[-1] | .outcome.kind == "cancelled" and .line == "Skill review: cancelled"' "$(log)"
  "$S/wait-log.sh" $((before + 2)) 20 >/dev/null
  expect "the next turn end reviewed the same tool calls again" --arg i "$id" '.entries[-1] | .session == $i and .outcome.kind != "cancelled" and .toolCalls == 3' "$(log)"
}

feature_idle_fallback() {
  echo "== run anyway after the idle fallback ($MISHU_VERIFY_IDLE_MS ms here)"
  call POST /api/skill-review/settings '{"threshold":3,"style":"fork","waitUntilIdle":true}' >/dev/null
  "$S/plan.sh" clear >/dev/null
  local busy worker before; busy=$(new_session); worker=$(new_session); before=$(log_len)
  say "$busy" 'slow'
  turn "$worker" 'tools 3'
  "$S/wait-log.sh" $((before + 1)) 20 >/dev/null
  expect "the review ran" --arg w "$worker" '.entries[-1] | .session == $w' "$(log)"
  expect "while the other session was still running" --arg b "$busy" '.sessions[] | select(.id == $b) | .status == "running"' "$(call GET /api/sessions)"
  "$S/wait-status.sh" "$busy" idle 20 >/dev/null
}

case "${1:-}" in
  basic) feature_settings; feature_threshold; feature_reset; feature_ownership; feature_limits; feature_fallback ;;
  fork) call POST /api/skill-review/settings '{"threshold":3}' >/dev/null; feature_fork; feature_wait; feature_cancel ;;
  fallback) feature_idle_fallback ;;
  *) echo "usage: drive.sh basic|fork|fallback" >&2; exit 2 ;;
esac
echo "$pass passed, $failed failed" | tee "$MISHU_VERIFY_EVID/drive-$1.txt"
[ "$failed" = 0 ]
