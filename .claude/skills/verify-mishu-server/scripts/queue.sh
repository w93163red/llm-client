#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq
load_state

S=$SKILL_DIR/scripts
init_checks "$MISHU_VERIFY_EVID/queue-summary.txt"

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
SENT=$(post_raw POST "/api/sessions/$ID/prompt" '{"text":"pong"}' basic-queued)
check "a: a prompt sent during the run answers 202, not an error" test "$SENT" = 202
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
for text in first second third; do send_prompt "$ID" "{\"text\":\"$text\"}"; done
check "c: three queued messages are listed oldest first" test "$(unsent_of "$ID")" = '["first","second","third"]'
check "c: they are sent one turn each, in order" wait_texts "$ID" '["slow","first","second","third"]' order-after
"$S/wait-status.sh" "$ID" idle 30 >/dev/null

ID=$(new_session fake /tmp queue-change)
send_prompt "$ID" '{"text":"slow"}'
wait_running "$ID" >/dev/null
send_prompt "$ID" '{"text":"draft"}'
send_prompt "$ID" '{"text":"oops"}'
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
send_prompt "$ID" '{"text":"after the stop"}'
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
send_prompt "$ID" '{"text":"older queued"}'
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
send_prompt "$ID" '{"text":"survives restart"}'
send_prompt "$ID" '{"text":"and this one"}'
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
send_prompt "$ID" '{"text":"queued with a checkpoint"}'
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
send_prompt "$ID" '{"text":"paused across restart"}'
api POST "/api/sessions/$ID/cancel" >/dev/null
check "i: the paused queue is in the session file before the restart" test "$(jq -c '[.queuePaused, [.unsent[].text]]' "$MISHU_VERIFY_DATA/sessions/$ID.json")" = '[true,["paused across restart"]]'
"$S/restart.sh" >/dev/null
sleep 3
check "i: the restarted server did not send the paused queue" test "$(user_texts "$ID" restart-paused) $(paused_of "$ID") $(unsent_of "$ID")" = '["slow"] true ["paused across restart"]'
api POST "/api/sessions/$ID/resume-queue" >/dev/null
check "i: after Resume the restarted server sends it" wait_texts "$ID" '["slow","paused across restart"]' restart-paused-after

echo "evidence: $MISHU_VERIFY_EVID ($FAILS failed)" | tee -a "$SUMMARY"
[ "$FAILS" = 0 ]
