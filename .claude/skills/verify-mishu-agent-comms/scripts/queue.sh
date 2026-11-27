#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/flow-lib.sh"

until_eval() { until_true "$1" "$2" eval "$3"; }
stop_session() { api POST "/api/sessions/$1/cancel" >/dev/null; }
queue_text() { api POST "/api/sessions/$1/prompt" "$(jq -nc --arg t "$2" '{text:$t}')" >/dev/null; }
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
  parent=$(new_session "$1-parent")
  prompt "$parent" slow
  "$S/wait-status.sh" "$parent" running 10 >/dev/null
  child=$(user_assign "$parent" slow)
  api POST "/api/comms/sessions/$child/messages" "$(jq -nc --arg to "$parent" '{to:$to,message:"agent says hello"}')" >/dev/null
  QPARENT=$parent
  QCHILD=$child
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

flow_stop() {
  waiting_setup queue-stop
  local parent=$QPARENT
  queue_text "$parent" "user after stop"
  stop_session "$parent"
  until_eval "the user message to be sent after Stop" 20 '[ "$(order_of "$parent" queue-stop-a | cut -d"|" -f2)" = "user after stop" ]'
  until_eval "the held agent message to be delivered" 40 '[ "$(agent_message_state "$parent")" = delivered ]'
  "$S/wait-status.sh" "$parent" idle 30 >/dev/null
  check "queue-stop: after Stop the user message ran first, then the held agent message" "$(order_of "$parent" queue-stop-b)" "slow|user after stop|AGENT"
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
  order|stop|removed|restart) "flow_$which" ;;
  all) for f in order stop removed restart; do "flow_$f"; done ;;
  *) echo "usage: queue.sh [order|stop|removed|restart|all]" >&2; exit 2 ;;
esac

echo "pass $pass, fail $failed"
echo "$pass pass, $failed fail (queue $which)" >>"$MISHU_VERIFY_EVID/drive-summary.txt"
[ "$failed" = 0 ]
