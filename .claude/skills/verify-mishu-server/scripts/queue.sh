#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq
load_state

S=$SKILL_DIR/scripts
init_checks "$MISHU_VERIFY_EVID/queue-summary.txt"
if [ "${MISHU_DEV_FAKE_MODES:-}" != 1 ]; then
  echo "queue.sh needs a launch with MISHU_DEV_FAKE_MODES=1: the opencode agent is the fake without steering" >&2
  exit 2
fi

status_of() { curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq -r --arg id "$1" '.sessions[] | select(.id == $id) | .status'; }
unsent_of() { curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq -c --arg id "$1" '.sessions[] | select(.id == $id) | [.unsent[].text]'; }
paused_of() { curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq -r --arg id "$1" '.sessions[] | select(.id == $id) | (.queuePaused // false)'; }
unsent_ids() { curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq -r --arg id "$1" '.sessions[] | select(.id == $id) | .unsent[].id'; }
log_events() {
  "$S/sse.sh" "$1" "$2" 1 >/dev/null
  grep '^data: {"seq"' "$MISHU_VERIFY_EVID/sse-$2.txt" | sed 's/^data: //' >"$MISHU_VERIFY_EVID/events-$2.jsonl"
}
user_texts() { log_events "$1" "$2"; jq -c -s '[.[] | select(.kind == "user") | .text]' <"$MISHU_VERIFY_EVID/events-$2.jsonl"; }
wait_unsent() {
  for _ in $(seq 150); do
    [ "$(unsent_of "$1")" = "$2" ] && return 0
    sleep 0.1
  done
  return 1
}
wait_texts() {
  for _ in $(seq 60); do
    [ "$(user_texts "$1" "$3")" = "$2" ] && return 0
    sleep 0.2
  done
  return 1
}
wait_running() {
  for _ in $(seq 100); do
    [ "$(status_of "$1")" = running ] && return 0
    sleep 0.1
  done
  return 1
}
queue_prompt() { send_prompt "$1" "$(jq -nc --arg t "$2" '{text:$t,deliver:"queue"}')"; }
steerable_of() { curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq -r --arg id "$1" '.sessions[] | select(.id == $id) | (.steerable // false)'; }
log_file() { echo "$MISHU_VERIFY_DATA/sessions/$1.events.jsonl"; }
log_any() { jq -e -s --arg t "$3" "any(.[]; $2)" "$(log_file "$1")"; }
wait_log_any() {
  for _ in $(seq 40); do
    log_any "$1" "$2" "$3" && return 0
    sleep 0.05
  done
  return 1
}
turn_ends() { jq -s '[.[] | select(.kind == "status" and .status.state == "idle")] | length' "$(log_file "$1")"; }
logged_while_running() { wait_log_any "$1" "$2" "$3" && test "$(turn_ends "$1")" = 0; }
turn_starts() { jq -s '[.[] | select(.kind == "status" and .status.state == "running")] | length' "$(log_file "$1")"; }
reason_of() { jq -r '.error.message' <"$MISHU_VERIFY_EVID/$1.json"; }
post_raw() {
  local code
  code=$(curl -sS -X "$1" -o "$MISHU_VERIFY_EVID/$4.json" -w '%{http_code}' -H 'content-type: application/json' --data "$3" "$MISHU_VERIFY_URL$2")
  echo "$code" >"$MISHU_VERIFY_EVID/$4.status.txt"
  echo "$code"
}

echo "queue.sh against $MISHU_VERIFY_URL" | tee "$SUMMARY"

ID=$(new_session fake /tmp queue-basic)
send_prompt "$ID" '{"text":"slow"}'
check "a: the first turn runs" wait_running "$ID"
SENT=$(post_raw POST "/api/sessions/$ID/prompt" '{"text":"pong","deliver":"queue"}' basic-queued)
check "a: a prompt sent during the run with deliver queue answers 202, not an error" test "$SENT" = 202
check "a: the answer carries the queued message" jq -e '.ok == true and .queued.text == "pong" and (.queued.id | length > 0)' "$MISHU_VERIFY_EVID/basic-queued.json"
check "a: GET /api/sessions lists it as unsent, still waiting" test "$(unsent_of "$ID")" = '["pong"]'
check "a: it is not yet in the transcript" test "$(user_texts "$ID" basic-early)" = '["slow"]'
check "b: the turn ends and the queued message is sent after it" wait_texts "$ID" '["slow","pong"]' basic-after
check "b: the queue is empty again" test "$(unsent_of "$ID")" = '[]'
check "b: the session goes idle" "$S/wait-status.sh" "$ID" idle 15
check "b: the second turn answered pong" jq -e -s '[.[] | select(.kind == "assistant")] | last | .text == "pong"' "$MISHU_VERIFY_EVID/events-basic-after.jsonl"

ID=$(new_session fake /tmp queue-order)
send_prompt "$ID" '{"text":"slow"}'
wait_running "$ID" >/dev/null
for text in first second third; do queue_prompt "$ID" "$text"; done
check "c: three queued messages are listed oldest first" test "$(unsent_of "$ID")" = '["first","second","third"]'
check "c: they are sent one turn each, in order" wait_texts "$ID" '["slow","first","second","third"]' order-after
"$S/wait-status.sh" "$ID" idle 30 >/dev/null

ID=$(new_session fake /tmp queue-change)
send_prompt "$ID" '{"text":"slow"}'
wait_running "$ID" >/dev/null
queue_prompt "$ID" 'draft'
queue_prompt "$ID" 'oops'
FIRST=$(unsent_ids "$ID" | sed -n 1p)
SECOND=$(unsent_ids "$ID" | sed -n 2p)
check "d: a queued message is changed in place (200)" test "$(post_raw POST "/api/sessions/$ID/queue/$FIRST" '{"text":"final"}' change-text)" = 200
check "d: a queued message is removed (200)" test "$(post_raw DELETE "/api/sessions/$ID/queue/$SECOND" '' change-remove)" = 200
check "d: the queue now holds only the changed text" test "$(unsent_of "$ID")" = '["final"]'
check "d: removing it again answers 404 with the reason" test "$(post_raw DELETE "/api/sessions/$ID/queue/$SECOND" '' change-gone)" = 404
check "d: the reason names what happened" test "$(reason_of change-gone)" = 'that message is no longer queued: it was already sent or removed'
check "d: an empty replacement answers 400 with a reason" test "$(post_raw POST "/api/sessions/$ID/queue/$FIRST" '{"text":"  "}' change-blank)" = 400
check "d: only the changed message is sent, the removed one never" wait_texts "$ID" '["slow","final"]' change-after
"$S/wait-status.sh" "$ID" idle 15 >/dev/null
check "d: changing a message that was already sent answers 404 with the reason" test "$(post_raw POST "/api/sessions/$ID/queue/$FIRST" '{"text":"late"}' change-late)" = 404

ID=$(new_session fake /tmp queue-stop)
send_prompt "$ID" '{"text":"slow"}'
wait_running "$ID" >/dev/null
queue_prompt "$ID" 'after the stop'
check "e: Stop answers 200 with a message queued" env EXPECT=200 "$S/call.sh" POST "/api/sessions/$ID/cancel"
check "e: the session reads idle at once" test "$(status_of "$ID")" = idle
check "e: the queue is kept and marked paused" test "$(paused_of "$ID")" = true
check "e: the queued message is still listed" test "$(unsent_of "$ID")" = '["after the stop"]'
sleep 3.5
check "e: 3.5 s after Stop nothing was sent: the session is idle and the transcript has only the first message" test "$(status_of "$ID") $(user_texts "$ID" stop-held)" = 'idle ["slow"]'
check "e: the queue is still paused and listed after the wait" test "$(paused_of "$ID") $(unsent_of "$ID")" = 'true ["after the stop"]'
check "e: resume-queue answers 200" env EXPECT=200 "$S/call.sh" POST "/api/sessions/$ID/resume-queue"
check "e: after Resume the queued message is sent" wait_texts "$ID" '["slow","after the stop"]' stop-after
check "e: the first turn closed cancelled, the resumed one ended end_turn" \
  jq -e -s '[.[] | select(.kind == "status" and .status.state == "idle") | .status.stopReason] == ["cancelled", "end_turn"]' "$MISHU_VERIFY_EVID/events-stop-after.jsonl"
"$S/wait-status.sh" "$ID" idle 15 >/dev/null
check "e: the pause is gone and the queue is empty" test "$(paused_of "$ID") $(unsent_of "$ID")" = 'false []'
check "e: resuming an empty queue answers 404 with the reason" test "$(post_raw POST "/api/sessions/$ID/resume-queue" '' stop-resume-empty)" = 404
check "e: the reason says nothing is waiting" test "$(reason_of stop-resume-empty)" = 'no message is waiting in the queue'

ID=$(new_session fake /tmp queue-stop-typed)
send_prompt "$ID" '{"text":"slow"}'
wait_running "$ID" >/dev/null
queue_prompt "$ID" 'older queued'
api POST "/api/sessions/$ID/cancel" >/dev/null
TYPED=$(post_raw POST "/api/sessions/$ID/prompt" '{"text":"typed after stop"}' stop-typed)
check "e2: a message typed after Stop is accepted and sent at once (no queued field)" test "$TYPED $(jq -c 'has("queued")' "$MISHU_VERIFY_EVID/stop-typed.json")" = '202 false'
check "e2: it runs before the older queued message" wait_texts "$ID" '["slow","typed after stop"]' stop-typed-after
"$S/wait-status.sh" "$ID" idle 15 >/dev/null
sleep 2
check "e2: the older message stays queued and paused after the typed turn ends" test "$(paused_of "$ID") $(unsent_of "$ID") $(status_of "$ID")" = 'true ["older queued"] idle'

check "f: a prompt for an unknown session answers 404 with a reason, not a fixed sentence" test "$(post_raw POST /api/sessions/nobody/prompt '{"text":"x"}' fail-unknown)" = 404
check "f: the reason names the session" jq -e '.error.message | test("no session nobody")' "$MISHU_VERIFY_EVID/fail-unknown.json"
check "f: an empty prompt answers 400 with a reason" test "$(post_raw POST "/api/sessions/$ID/prompt" '{"text":" "}' fail-empty)" = 400
check "f: the reason says what is missing" jq -e '.error.message | length > 0' "$MISHU_VERIFY_EVID/fail-empty.json"

ID=$(new_session fake /tmp queue-restart)
send_prompt "$ID" '{"text":"slow"}'
wait_running "$ID" >/dev/null
queue_prompt "$ID" 'survives restart'
queue_prompt "$ID" 'and this one'
ON_DISK=$(jq -c '[.unsent[].text]' "$MISHU_VERIFY_DATA/sessions/$ID.json")
check "g: the queue is in the session file before the restart" test "$ON_DISK" = '["survives restart","and this one"]'
"$S/restart.sh" >/dev/null
check "g: the restarted server sends the queue, in order" wait_texts "$ID" '["slow","survives restart","and this one"]' restart-after
check "g: the queue is empty after it" wait_unsent "$ID" '[]'

FOLDER=$MISHU_VERIFY_SCRATCH/queue-checkpoint-folder
mkdir -p "$FOLDER"
echo seed >"$FOLDER/a.txt"
ID=$(new_session fake "$FOLDER" queue-checkpoint)
send_prompt "$ID" '{"text":"slow"}'
wait_running "$ID" >/dev/null
queue_prompt "$ID" 'queued with a checkpoint'
check "h: the queued message is sent after the turn" wait_texts "$ID" '["slow","queued with a checkpoint"]' checkpoint-after
"$S/wait-status.sh" "$ID" idle 15 >/dev/null
log_events "$ID" checkpoint-final
check "h: each of the two user messages has a checkpoint event" jq -e -s '[.[] | select(.kind == "checkpoint") | .userId] == [.[] | select(.kind == "user") | .id]' "$MISHU_VERIFY_EVID/events-checkpoint-final.jsonl"
BRANCH=$(post_raw POST "/api/sessions/$ID/branch" "$(jq -nc --slurpfile e "$MISHU_VERIFY_EVID/events-checkpoint-final.jsonl" '{userId: ([$e[] | select(.kind == "user")] | last | .id), action: "rewind", files: "keep"}')" checkpoint-branch)
check "h: the queued message can be rewound to (branch answers 201 and hands back its text as the draft)" test "$BRANCH" = 201
check "h: the branch starts with an empty queue and the draft is the queued text" jq -e '.session.unsent == [] and .draft == "queued with a checkpoint"' "$MISHU_VERIFY_EVID/checkpoint-branch.json"

ID=$(new_session fake /tmp queue-restart-paused)
send_prompt "$ID" '{"text":"slow"}'
wait_running "$ID" >/dev/null
queue_prompt "$ID" 'paused across restart'
api POST "/api/sessions/$ID/cancel" >/dev/null
check "i: the paused queue is in the session file before the restart" test "$(jq -c '[.queuePaused, [.unsent[].text]]' "$MISHU_VERIFY_DATA/sessions/$ID.json")" = '[true,["paused across restart"]]'
"$S/restart.sh" >/dev/null
sleep 3
check "i: the restarted server did not send the paused queue" test "$(user_texts "$ID" restart-paused) $(paused_of "$ID") $(unsent_of "$ID")" = '["slow"] true ["paused across restart"]'
api POST "/api/sessions/$ID/resume-queue" >/dev/null
check "i: after Resume the restarted server sends it" wait_texts "$ID" '["slow","paused across restart"]' restart-paused-after

NOW_FOLDER=$MISHU_VERIFY_SCRATCH/queue-now-folder
mkdir -p "$NOW_FOLDER"
echo seed >"$NOW_FOLDER/a.txt"
ID=$(new_session fake "$NOW_FOLDER" queue-send-now)
send_prompt "$ID" '{"text":"slow"}'
wait_running "$ID" >/dev/null
SENT=$(post_raw POST "/api/sessions/$ID/prompt" '{"text":"send now text"}' now-sent)
check "j: a prompt sent during the run to a steerable agent answers 202" test "$SENT" = 202
check "j: the answer says steered and carries no queued message" jq -e '.ok == true and .steered == true and has("queued") == false' "$MISHU_VERIFY_EVID/now-sent.json"
check "j: GET /api/sessions shows the session steerable and running with an empty unsent" test "$(steerable_of "$ID") $(status_of "$ID") $(unsent_of "$ID")" = 'true running []'
check "j: the user event of the message is in the event log while the turn still runs" logged_while_running "$ID" '.kind == "user" and .text == $t' 'send now text'
check "j: the agent's reply to it is in the event log while the turn still runs" logged_while_running "$ID" '.kind == "assistant" and .text == ("steered: " + $t)' 'send now text'
"$S/wait-status.sh" "$ID" idle 15 >/dev/null
sleep 1
check "j: the log orders the user event, its checkpoint, the agent's reply and the one turn end" jq -e -s --arg t 'send now text' '([.[] | select(.kind == "user" and .text == $t)] | first) as $user | ([.[] | select(.kind == "checkpoint" and .userId == $user.id)] | first | .seq) as $c | ([.[] | select(.kind == "assistant" and .text == ("steered: " + $t))] | first | .seq) as $a | ([.[] | select(.kind == "status" and .status.state == "idle")] | first | .seq) as $e | $user.seq < $c and $c < $a and $a < $e' "$(log_file "$ID")"
check "j: the turn started once and ended once, end_turn (the message started no second turn)" test "$(turn_starts "$ID") $(turn_ends "$ID") $(jq -r -s '[.[] | select(.kind == "status" and .status.state == "idle")] | last | .status.stopReason' "$(log_file "$ID")")" = '1 1 end_turn'
check "j: the transcript holds both messages and the queue stayed empty" test "$(user_texts "$ID" now-final) $(unsent_of "$ID")" = '["slow","send now text"] []'

ID=$(new_session fake /tmp queue-now-beside-queue)
send_prompt "$ID" '{"text":"slow"}'
wait_running "$ID" >/dev/null
QUEUED=$(post_raw POST "/api/sessions/$ID/prompt" '{"text":"q1","deliver":"queue"}' beside-queued)
check "k: deliver queue on a steerable agent still queues (202 with the queued message)" test "$QUEUED $(jq -c '[.queued.text, has("steered")]' "$MISHU_VERIFY_EVID/beside-queued.json")" = '202 ["q1",false]'
check "k: the session reads steerable and lists the message as unsent" test "$(steerable_of "$ID") $(unsent_of "$ID")" = 'true ["q1"]'
NOW=$(post_raw POST "/api/sessions/$ID/prompt" '{"text":"s1"}' beside-now)
check "k: a message sent now beside a waiting queue answers steered" test "$NOW $(jq -c '.steered' "$MISHU_VERIFY_EVID/beside-now.json")" = '202 true'
check "k: the steered message is in the transcript at once and the queued one is not" test "$(user_texts "$ID" beside-early) $(unsent_of "$ID")" = '["slow","s1"] ["q1"]'
check "k: after the turn the queued message is sent" wait_texts "$ID" '["slow","s1","q1"]' beside-after
"$S/wait-status.sh" "$ID" idle 15 >/dev/null

ID=$(new_session opencode /tmp queue-no-steering)
send_prompt "$ID" '{"text":"slow"}'
wait_running "$ID" >/dev/null
FIRST=$(post_raw POST "/api/sessions/$ID/prompt" '{"text":"first"}' nosteer-first)
check "l: an agent without steering queues by default (202 with the queued message, no steered)" test "$FIRST $(jq -c '[.queued.text, has("steered")]' "$MISHU_VERIFY_EVID/nosteer-first.json")" = '202 ["first",false]'
SECOND=$(post_raw POST "/api/sessions/$ID/prompt" '{"text":"second","deliver":"now"}' nosteer-second)
check "l: deliver now to it queues too" test "$SECOND $(jq -c '.queued.text' "$MISHU_VERIFY_EVID/nosteer-second.json")" = '202 "second"'
check "l: the session is not steerable and lists both as unsent, oldest first" test "$(steerable_of "$ID") $(unsent_of "$ID")" = 'false ["first","second"]'
check "l: neither is in the transcript yet" test "$(user_texts "$ID" nosteer-early)" = '["slow"]'
check "l: they are sent one turn each, in order" wait_texts "$ID" '["slow","first","second"]' nosteer-after
"$S/wait-status.sh" "$ID" idle 30 >/dev/null

ID=$(new_session fake /tmp queue-refused)
send_prompt "$ID" '{"text":"slow"}'
wait_running "$ID" >/dev/null
REFUSED=$(post_raw POST "/api/sessions/$ID/prompt" '{"text":"please refuse-steer this"}' refused)
check "m: a message the agent refuses to take still answers 202 steered" test "$REFUSED $(jq -c '.steered' "$MISHU_VERIFY_EVID/refused.json")" = '202 true'
check "m: an error event from the app quotes the message, and the turn is still running" logged_while_running "$ID" '.kind == "error" and .source == "app" and (.message | contains($t))' 'please refuse-steer this'
"$S/wait-status.sh" "$ID" idle 15 >/dev/null
check "m: the turn went on to its end: all ten parts, one end_turn, no steered reply" jq -e -s '([.[] | select(.kind == "assistant") | .text] | any(contains("part 10"))) and ([.[] | select(.kind == "assistant") | .text | startswith("steered:")] | any | not) and ([.[] | select(.kind == "status" and .status.state == "idle")] | map(.status.stopReason) == ["end_turn"])' "$(log_file "$ID")"
check "m: nothing was queued" test "$(unsent_of "$ID")" = '[]'

MISHU_FAKE_NO_STEERING=1 "$S/restart.sh" >/dev/null
ID=$(new_session fake /tmp queue-fake-no-steering)
send_prompt "$ID" '{"text":"slow"}'
wait_running "$ID" >/dev/null
OFF=$(post_raw POST "/api/sessions/$ID/prompt" '{"text":"pong"}' fake-off)
check "n: with MISHU_FAKE_NO_STEERING=1 the fake agent queues by default" test "$OFF $(jq -c '[.queued.text, has("steered")]' "$MISHU_VERIFY_EVID/fake-off.json") $(steerable_of "$ID") $(unsent_of "$ID")" = '202 ["pong",false] false ["pong"]'
check "n: the queued message is sent after the turn" wait_texts "$ID" '["slow","pong"]' fake-off-after
"$S/wait-status.sh" "$ID" idle 15 >/dev/null
"$S/restart.sh" >/dev/null
ID=$(new_session fake /tmp queue-fake-steering-back)
send_prompt "$ID" '{"text":"slow"}'
wait_running "$ID" >/dev/null
ON=$(post_raw POST "/api/sessions/$ID/prompt" '{"text":"pong"}' fake-on)
check "n: after a restart without the variable the fake agent steers again" test "$ON $(jq -c '.steered' "$MISHU_VERIFY_EVID/fake-on.json") $(steerable_of "$ID")" = '202 true true'
"$S/wait-status.sh" "$ID" idle 15 >/dev/null

echo "evidence: $MISHU_VERIFY_EVID ($FAILS failed)" | tee -a "$SUMMARY"
[ "$FAILS" = 0 ]
