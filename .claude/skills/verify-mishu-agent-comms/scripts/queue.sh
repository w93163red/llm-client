#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/flow-lib.sh"

until_eval() { until_true "$1" "$2" eval "$3"; }
stop_session() { api POST "/api/sessions/$1/cancel" >/dev/null; }
queue_text() { api POST "/api/sessions/$1/prompt" "$(jq -nc --arg t "$2" '{text:$t,deliver:"queue"}')" >/dev/null; }
send_text() { api POST "/api/sessions/$1/prompt" "$(jq -nc --arg t "$2" '{text:$t}')"; }
steerable_of() { curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq -r --arg id "$1" '.sessions[] | select(.id==$id) | (.steerable // false)'; }
paused_of() { curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq -r --arg id "$1" '.sessions[] | select(.id==$id) | (.queuePaused // false)'; }
unsent_of() { curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq -c --arg id "$1" '.sessions[] | select(.id==$id) | [.unsent[].text]'; }
agent_message_state() { messages_of "$1" | jq -r '[.messages[] | select(.kind=="message") | .state] | join(",")'; }
order_of() {
  transcript "$1" "$2" | jq -r '[.[] | select(.kind=="user") | .text | if contains("agent says") then "AGENT" elif startswith("Task from") or startswith("Message from") or startswith("Result of") then "OTHER" else . end] | map(select(. != "OTHER")) | join("|")'
}
holds_for() {
  local seconds=$1 label=$2 test=$3 end
  end=$(( $(date +%s) + seconds ))
  while [ "$(date +%s)" -le "$end" ]; do
    if ! eval "$test"; then echo "FAIL  $label"; failed=$((failed + 1)); return 1; fi
    sleep 0.2
  done
  echo "PASS  $label"; pass=$((pass + 1))
}

waiting_setup() {
  local parent child
  parent=$(api POST /api/sessions "$(jq -nc --arg a "${2:-fake}" --arg t "$1-parent" '{agent:$a,cwd:"/tmp",title:$t}')" | jq -r .id)
  prompt "$parent" slow
  "$S/wait-status.sh" "$parent" running 10 >/dev/null
  child=$(user_assign "$parent" slow)
  api POST "/api/comms/sessions/$child/messages" "$(jq -nc --arg to "$parent" '{to:$to,message:"agent says hello"}')" >/dev/null
  QPARENT=$parent
  check "$1: the agent message waits while the parent runs" "$(agent_message_state "$parent")" queued
}

flow_order() {
  waiting_setup queue-order
  local parent=$QPARENT
  queue_text "$parent" "user first"
  check "queue-order: the user message is listed as unsent" "$(unsent_of "$parent")" '["user first"]'
  until_eval "the agent message to be delivered" 40 '[ "$(agent_message_state "$parent")" = delivered ]'
  "$S/wait-status.sh" "$parent" idle 30 >/dev/null
  check "queue-order: the user message ran before the agent message" "$(order_of "$parent" queue-order)" "slow|user first|AGENT"
  check "queue-order: the queue is empty" "$(unsent_of "$parent")" '[]'
}

flow_steer() {
  waiting_setup queue-steer
  local parent=$QPARENT answer
  check "queue-steer: the receiver announces it takes input mid-turn" "$(steerable_of "$parent")" true
  answer=$(send_text "$parent" "user steered")
  check "queue-steer: a user message sent while the receiver runs answers steered, with no queued message" "$(jq -c '[.steered, has("queued")]' <<<"$answer")" '[true,false]'
  check "queue-steer: no user queue exists, the parent still runs and the user message is already in its transcript" "$(paused_of "$parent") $(unsent_of "$parent") $(status_of "$parent") $(order_of "$parent" queue-steer-a)" 'false [] running slow|user steered'
  check "queue-steer: the agent message still waits for the end of the turn" "$(agent_message_state "$parent")" queued
  until_eval "the agent message to be delivered" 40 '[ "$(agent_message_state "$parent")" = delivered ]'
  "$S/wait-status.sh" "$parent" idle 30 >/dev/null
  check "queue-steer: the user message came first, the agent message after it" "$(order_of "$parent" queue-steer-b)" "slow|user steered|AGENT"
  check "queue-steer: no queue was ever left behind" "$(paused_of "$parent") $(unsent_of "$parent")" 'false []'
}

flow_nosteer() {
  if [ "${MISHU_DEV_FAKE_MODES:-}" != 1 ]; then echo "FAIL  queue-nosteer: launch with MISHU_DEV_FAKE_MODES=1 (the opencode agent is the fake without steering)"; failed=$((failed + 1)); return 1; fi
  waiting_setup queue-nosteer opencode
  local parent=$QPARENT answer
  answer=$(send_text "$parent" "user queued by default")
  check "queue-nosteer: an agent without steering queues a user message by default" "$(jq -c '[.queued.text, has("steered")]' <<<"$answer") $(steerable_of "$parent") $(unsent_of "$parent")" '["user queued by default",false] false ["user queued by default"]'
  until_eval "the agent message to be delivered" 40 '[ "$(agent_message_state "$parent")" = delivered ]'
  "$S/wait-status.sh" "$parent" idle 30 >/dev/null
  check "queue-nosteer: the user message ran before the agent message" "$(order_of "$parent" queue-nosteer)" "slow|user queued by default|AGENT"
}

flow_stop() {
  waiting_setup queue-stop
  local parent=$QPARENT
  queue_text "$parent" "user after stop"
  stop_session "$parent"
  check "queue-stop: Stop pauses the user queue and keeps its message" "$(paused_of "$parent") $(unsent_of "$parent")" 'true ["user after stop"]'
  holds_for 3 "queue-stop: for 3 s nothing starts: the parent is idle, has one user event, the user message stays queued and the agent message stays held" '[ "$(status_of "$parent") $(order_of "$parent" queue-stop-a) $(unsent_of "$parent") $(agent_message_state "$parent")" = "idle slow [\"user after stop\"] held" ]'
  api POST "/api/sessions/$parent/resume-queue" >/dev/null
  until_eval "the user message to be sent after Resume" 20 '[ "$(order_of "$parent" queue-stop-b | cut -d"|" -f2)" = "user after stop" ]'
  until_eval "the held agent message to be delivered" 40 '[ "$(agent_message_state "$parent")" = delivered ]'
  "$S/wait-status.sh" "$parent" idle 30 >/dev/null
  check "queue-stop: after Resume the user message ran first, then the held agent message" "$(order_of "$parent" queue-stop-c)" "slow|user after stop|AGENT"
}

flow_typed() {
  waiting_setup queue-typed
  local parent=$QPARENT
  queue_text "$parent" "paused one"
  stop_session "$parent"
  send_text "$parent" "typed after stop" >/dev/null
  until_eval "the typed message to run" 20 '[ "$(order_of "$parent" queue-typed-a | cut -d"|" -f2)" = "typed after stop" ]'
  "$S/wait-status.sh" "$parent" idle 30 >/dev/null
  holds_for 3 "queue-typed: while the user queue is still paused the agent message is not delivered and the older message is not sent" '[ "$(order_of "$parent" queue-typed-b) $(agent_message_state "$parent") $(paused_of "$parent")" = "slow|typed after stop queued true" ]'
  api POST "/api/sessions/$parent/resume-queue" >/dev/null
  until_eval "the agent message to be delivered after Resume" 40 '[ "$(agent_message_state "$parent")" = delivered ]'
  "$S/wait-status.sh" "$parent" idle 30 >/dev/null
  check "queue-typed: after Resume the older message ran, then the agent message" "$(order_of "$parent" queue-typed-c)" "slow|typed after stop|paused one|AGENT"
}

flow_removed() {
  local id
  waiting_setup queue-removed
  local parent=$QPARENT
  queue_text "$parent" "never sent"
  id=$(curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq -r --arg id "$parent" '.sessions[] | select(.id==$id) | .unsent[0].id')
  api DELETE "/api/sessions/$parent/queue/$id" >/dev/null
  check "queue-removed: the queue is empty after Remove" "$(unsent_of "$parent")" '[]'
  stop_session "$parent"
  until_eval "the agent message to be held" 10 '[ "$(agent_message_state "$parent")" = held ]'
  holds_for 3 "queue-removed: with nothing queued the Stop hold stays: the parent is idle with one user event and the message held" '[ "$(status_of "$parent") $(order_of "$parent" queue-removed-a) $(agent_message_state "$parent")" = "idle slow held" ]'
}

flow_restart() {
  waiting_setup queue-restart
  local parent=$QPARENT
  queue_text "$parent" "user before restart"
  check "queue-restart: the user message is unsent before the kill" "$(unsent_of "$parent")" '["user before restart"]'
  restart_server
  until_eval "the user message to be sent after the restart" 40 '[ "$(order_of "$parent" queue-restart-a | cut -d"|" -f2)" = "user before restart" ]'
  until_eval "the agent message to be delivered" 40 '[ "$(agent_message_state "$parent")" = delivered ]'
  "$S/wait-status.sh" "$parent" idle 30 >/dev/null
  check "queue-restart: after the restart the user message ran before the agent message" "$(order_of "$parent" queue-restart-b)" "slow|user before restart|AGENT"
}

which=${1:-all}
case $which in
  order|steer|nosteer|stop|typed|removed|restart) "flow_$which" ;;
  all) for f in order steer nosteer stop typed removed restart; do "flow_$f"; done ;;
  *) echo "usage: queue.sh [order|steer|nosteer|stop|typed|removed|restart|all]" >&2; exit 2 ;;
esac

echo "pass $pass, fail $failed"
echo "$pass pass, $failed fail (queue $which)" >>"$MISHU_VERIFY_EVID/drive-summary.txt"
[ "$failed" = 0 ]
