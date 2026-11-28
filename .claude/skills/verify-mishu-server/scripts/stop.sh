#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq pgrep
load_state

S=$SKILL_DIR/scripts
SUMMARY=$MISHU_VERIFY_EVID/stop-summary.txt
LATE_KINDS='["assistant.delta","assistant","reasoning.delta","tool.start","tool.update","tool.end","plan","usage"]'
TURN_KINDS='["user","status","assistant.delta","assistant","usage"]'
STREAM_PROMPT='ignore-stop 2500'
STEER_STREAM_PROMPT='ignore-stop 4000'
NUMBER=3$(printf '%05d' $(( (RANDOM * 32768 + RANDOM) % 100000 )))
TOOL_PROMPT="run-shell sleep $NUMBER"
FAILS=0

ok() { echo "PASS $*" | tee -a "$SUMMARY"; }
bad() { echo "FAIL $*" | tee -a "$SUMMARY"; FAILS=$((FAILS + 1)); }
check() { local what=$1; shift; if "$@" >/dev/null 2>&1; then ok "$what"; else bad "$what"; fi; }
api() { "$S/call.sh" "$@" 2>/dev/null; }
sleep_pids() { pgrep -f "sleep $NUMBER" || true; }
kill_leftover() { local pids; pids=$(sleep_pids); [ -z "$pids" ] || kill $pids 2>/dev/null; }
trap kill_leftover EXIT

new_session() { api POST /api/sessions "{\"agent\":\"fake\",\"cwd\":\"/tmp\",\"title\":\"$1\"}" | jq -r .id; }
status_of() { curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq -r --arg id "$1" '.sessions[] | select(.id == $id) | .status'; }
events() {
  "$S/sse.sh" "$1" "$2" 1 >/dev/null
  grep '^data: {"seq"' "$MISHU_VERIFY_EVID/sse-$2.txt" | sed 's/^data: //' >"$MISHU_VERIFY_EVID/events-$2.jsonl"
}
log_file() { echo "$MISHU_VERIFY_DATA/sessions/$1.events.jsonl"; }
wait_logged() {
  for _ in $(seq 80); do
    jq -e -s --arg t "$3" "any(.[]; $2)" "$(log_file "$1")" >/dev/null 2>&1 && return 0
    sleep 0.05
  done
  return 1
}
user_texts() { jq -c -s '[.[] | select(.kind == "user") | .text]' <"$MISHU_VERIFY_EVID/events-$1.jsonl"; }
queue_state() { curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq -c --arg id "$1" '.sessions[] | select(.id == $id) | [(.queuePaused // false), [.unsent[].text]]'; }
send_text() { "$S/call.sh" POST "/api/sessions/$1/prompt" "$2" 2>/dev/null; }
has_kind() { jq -e -s --arg kind "$2" 'any(.[]; .kind == $kind)' <"$MISHU_VERIFY_EVID/events-$1.jsonl"; }
stop_seq() { jq -s 'map(select(.kind == "status" and .status.state == "idle" and .status.stopReason == "cancelled")) | last | .seq' <"$MISHU_VERIFY_EVID/events-$1.jsonl"; }
wait_for_kind() {
  local id=$1 name=$2 kind=$3
  for _ in 1 2 3 4 5; do
    events "$id" "$name-wait"
    has_kind "$name-wait" "$kind" >/dev/null && return 0
  done
  return 1
}
wait_for_process() {
  for _ in $(seq 50); do
    [ -n "$(sleep_pids)" ] && return 0
    sleep 0.1
  done
  return 1
}
wait_for_exit() {
  for _ in $(seq 30); do
    [ -z "$(sleep_pids)" ] && return 0
    sleep 0.1
  done
  return 1
}
now_ms() { perl -MTime::HiRes=time -e 'printf "%d", time * 1000'; }
stop_session() {
  local code
  code=$(curl -sS -X POST -o "$MISHU_VERIFY_EVID/stop-$2.response.json" -w '%{http_code}' "$MISHU_VERIFY_URL/api/sessions/$1/cancel")
  STOPPED_AT=$(now_ms)
  echo "$code" >"$MISHU_VERIFY_EVID/stop-$2.status.txt"
  [ "$code" = 200 ]
}
wait_longer_than_the_agent_streams() { sleep 3.5; }

assert_closed() {
  local label=$1 name=$2 seq
  seq=$(stop_seq "$name")
  check "$label b: the closing event is status idle cancelled (seq $seq)" test "$seq" != null
  check "$label b: it is the last event of the log" \
    jq -e -s --argjson s "$seq" '.[-1].seq == $s'  "$MISHU_VERIFY_EVID/events-$name.jsonl"
  check "$label b: every event up to the closing status was written before Stop returned" \
    jq -e -s --argjson s "$seq" --argjson at "$STOPPED_AT" 'all(.[] | select(.seq <= $s); ((.ts | sub("\\.[0-9]+Z$"; "Z") | fromdateiso8601) * 1000 + (.ts[20:23] | tonumber)) <= $at)' "$MISHU_VERIFY_EVID/events-$name.jsonl"
  check "$label b: no delta, message, reasoning, tool, plan or usage event follows it after 3.5 s" \
    jq -e -s --argjson s "$seq" --argjson late "$LATE_KINDS" '[.[] | select(.seq > $s and (.kind as $k | $late | index($k) != null))] | length == 0' "$MISHU_VERIFY_EVID/events-$name.jsonl"
}

assert_pong_only() {
  local label=$1 name=$2 seq
  seq=$(stop_seq "$name")
  check "$label c: the pong turn ends end_turn" \
    jq -e -s '[.[] | select(.kind == "status")] | last | .status.state == "idle" and .status.stopReason == "end_turn"' "$MISHU_VERIFY_EVID/events-$name.jsonl"
  check "$label c: after the stop the log holds only the pong turn (assistant text pong, no other kinds)" \
    jq -e -s --argjson s "$seq" --argjson turn "$TURN_KINDS" \
    '[.[] | select(.seq > $s)] as $after | ([$after[] | select(.kind == "assistant") | .text] == ["pong"]) and all($after[]; (.kind as $k | $turn | index($k) != null))' "$MISHU_VERIFY_EVID/events-$name.jsonl"
  check "$label c: neither late text nor late thought appears after the stop" \
    jq -e -s --argjson s "$seq" '[.[] | select(.seq > $s) | tostring | test("late (text|thought)")] | any | not' "$MISHU_VERIFY_EVID/events-$name.jsonl"
}

assert_second_stop() {
  local label=$1 id=$2 name=$3 before after
  events "$id" "$name-before-second-stop"
  before=$(wc -l <"$MISHU_VERIFY_EVID/events-$name-before-second-stop.jsonl" | tr -d ' ')
  check "$label e: a second Stop on the idle session answers 200" env EXPECT=200 "$S/call.sh" POST "/api/sessions/$id/cancel"
  events "$id" "$name-after-second-stop"
  after=$(wc -l <"$MISHU_VERIFY_EVID/events-$name-after-second-stop.jsonl" | tr -d ' ')
  check "$label e: it adds no event ($before before, $after after)" test "$before" = "$after"
  check "$label e: the session is still idle" test "$(status_of "$id")" = idle
}

echo "stop.sh against $MISHU_VERIFY_URL, sleep number $NUMBER" | tee "$SUMMARY"
check "no sleep $NUMBER runs before the test" test -z "$(sleep_pids)"

ID=$(new_session stop-stream)
api POST "/api/sessions/$ID/prompt" "{\"text\":\"$STREAM_PROMPT\"}" >/dev/null
check "stream: the agent is streaming before Stop" wait_for_kind "$ID" stream assistant.delta
check "stream: Stop answers 200" stop_session "$ID" stream
check "stream a: GET /api/sessions shows idle right after Stop returns" test "$(status_of "$ID")" = idle
wait_longer_than_the_agent_streams
events "$ID" stream
check "stream: deltas arrived before Stop (the check is not vacuous)" has_kind stream assistant.delta
assert_closed stream stream
api POST "/api/sessions/$ID/prompt" '{"text":"pong"}' >/dev/null
check "stream c: the pong prompt after Stop goes idle" "$S/wait-status.sh" "$ID" idle 15
events "$ID" stream-pong
assert_pong_only stream stream-pong
assert_second_stop stream "$ID" stream

ID=$(new_session stop-immediate-pong)
api POST "/api/sessions/$ID/prompt" "{\"text\":\"$STREAM_PROMPT\"}" >/dev/null
check "immediate: the agent is streaming before Stop" wait_for_kind "$ID" immediate assistant.delta
check "immediate: Stop answers 200" stop_session "$ID" immediate
IMMEDIATE_PONG=$(EXPECT=202 send_text "$ID" '{"text":"pong"}')
check "immediate c: a pong sent at once after Stop is accepted and starts a turn (neither steered nor queued)" test "$IMMEDIATE_PONG" = "$(jq -n '{ok: true}')"
check "immediate c: the session goes idle" "$S/wait-status.sh" "$ID" idle 15
events "$ID" immediate
assert_pong_only immediate immediate

ID=$(new_session stop-tool)
api POST "/api/sessions/$ID/prompt" "{\"text\":\"$TOOL_PROMPT\"}" >/dev/null
check "tool: the sleep process is running before Stop" wait_for_process
check "tool: Stop answers 200" stop_session "$ID" tool
check "tool a: GET /api/sessions shows idle right after Stop returns" test "$(status_of "$ID")" = idle
check "tool d: the sleep process is gone within 3 s of Stop" wait_for_exit
wait_longer_than_the_agent_streams
events "$ID" tool
assert_closed tool tool
check "tool d: the tool row ended ok false" \
  jq -e -s '(map(select(.kind == "tool.start" and .title == "sleep '"$NUMBER"'")) | first | .toolCallId) as $t | any(.[]; .kind == "tool.end" and .toolCallId == $t and .ok == false)' "$MISHU_VERIFY_EVID/events-tool.jsonl"
api POST "/api/sessions/$ID/prompt" '{"text":"pong"}' >/dev/null
check "tool c: the pong prompt after Stop goes idle" "$S/wait-status.sh" "$ID" idle 15
events "$ID" tool-pong
assert_pong_only tool tool-pong
assert_second_stop tool "$ID" tool

ID=$(new_session stop-steered)
api POST "/api/sessions/$ID/prompt" "$(jq -nc --arg t "$STEER_STREAM_PROMPT" '{text:$t}')" >/dev/null
check "steered: the agent is streaming before the second message" wait_logged "$ID" '.kind == "assistant.delta"' x
STEERED=$(EXPECT=202 send_text "$ID" '{"text":"side note"}')
check "steered: the message sent while it streams answers steered, with no queued" test "$(jq -c '[.ok, .steered, has("queued")]' <<<"$STEERED")" = '[true,true,false]'
check "steered: the agent's reply to it is in the log" wait_logged "$ID" '.kind == "assistant" and .text == ("steered: " + $t)' 'side note'
check "steered: Stop answers 200" stop_session "$ID" steered
check "steered a: GET /api/sessions shows idle right after Stop returns" test "$(status_of "$ID")" = idle
check "steered a: no queue exists and none is paused" test "$(queue_state "$ID")" = '[false,[]]'
wait_longer_than_the_agent_streams
events "$ID" steered
check "steered: the log holds the first prompt and the steered message" test "$(user_texts steered)" = '["'"$STEER_STREAM_PROMPT"'","side note"]'
assert_closed steered steered
api POST "/api/sessions/$ID/prompt" '{"text":"pong"}' >/dev/null
check "steered c: the pong prompt after Stop goes idle" "$S/wait-status.sh" "$ID" idle 15
events "$ID" steered-pong
assert_pong_only steered steered-pong
assert_second_stop steered "$ID" steered

ID=$(new_session stop-queued-and-steered)
api POST "/api/sessions/$ID/prompt" "$(jq -nc --arg t "$STEER_STREAM_PROMPT" '{text:$t}')" >/dev/null
check "paused: the agent is streaming before the messages" wait_logged "$ID" '.kind == "assistant.delta"' x
QUEUED=$(EXPECT=202 send_text "$ID" '{"text":"queued note","deliver":"queue"}')
check "paused: a message sent with deliver queue is queued" test "$(jq -c '[.queued.text, has("steered")]' <<<"$QUEUED")" = '["queued note",false]'
STEERED=$(EXPECT=202 send_text "$ID" '{"text":"steered note"}')
check "paused: a message sent now beside it is steered" test "$(jq -c '.steered' <<<"$STEERED")" = true
check "paused: the agent's reply to the steered message is in the log" wait_logged "$ID" '.kind == "assistant" and .text == ("steered: " + $t)' 'steered note'
check "paused: Stop answers 200" stop_session "$ID" paused
check "paused a: GET /api/sessions shows idle right after Stop returns" test "$(status_of "$ID")" = idle
check "paused: the steered message left the queue alone: it is paused with only the queued message" test "$(queue_state "$ID")" = '[true,["queued note"]]'
wait_longer_than_the_agent_streams
events "$ID" paused
assert_closed paused paused
check "paused: 3.5 s after Stop only the first prompt and the steered message are in the log" test "$(user_texts paused)" = '["'"$STEER_STREAM_PROMPT"'","steered note"]'
check "paused: the queue is still paused and listed, the session idle" test "$(queue_state "$ID") $(status_of "$ID")" = '[true,["queued note"]] idle'
check "paused: resume-queue answers 200" env EXPECT=200 "$S/call.sh" POST "/api/sessions/$ID/resume-queue"
check "paused: after Resume the queued message runs and the session goes idle" "$S/wait-status.sh" "$ID" idle 15
events "$ID" paused-resumed
check "paused: the log holds the three messages in order, the resumed turn ended end_turn and the queue is empty" test "$(user_texts paused-resumed) $(jq -r -s '[.[] | select(.kind == "status")] | last | .status.stopReason' "$MISHU_VERIFY_EVID/events-paused-resumed.jsonl") $(queue_state "$ID")" = '["'"$STEER_STREAM_PROMPT"'","steered note","queued note"] end_turn [false,[]]'

kill_leftover
echo "evidence: $MISHU_VERIFY_EVID ($FAILS failed)" | tee -a "$SUMMARY"
[ "$FAILS" = 0 ]
