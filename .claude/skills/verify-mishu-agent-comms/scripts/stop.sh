#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/flow-lib.sh"

now_ms() { node -e 'console.log(Date.now())'; }

idle_within() {
  local limit=$1 id=$2 start
  start=$(now_ms)
  while [ $(( $(now_ms) - start )) -le "$limit" ]; do
    is_status "$id" idle && return 0
    sleep 0.05
  done
  return 1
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

until_eval() { until_true "$1" "$2" eval "$3"; }

stop_session() { api POST "/api/sessions/$1/cancel" >/dev/null; }
paused_of() { curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq -r --arg id "$1" '.sessions[] | select(.id==$id) | (.queuePaused // false)'; }
unsent_of() { curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq -c --arg id "$1" '.sessions[] | select(.id==$id) | [.unsent[].text]'; }
user_texts() { transcript "$1" "$2" | jq -c '[.[] | select(.kind=="user") | .text]'; }

last_status() { transcript "$1" "$2" | jq -r '[.[] | select(.kind=="status")] | last | "\(.status.state) \(.status.stopReason)"'; }
user_events() { transcript "$1" "$2" | jq '[.[] | select(.kind=="user")] | length'; }
results_to() { messages_of "$1" | jq '[.messages[] | select(.kind=="result")] | length'; }
message_state() { messages_of "$1" | jq -r '[.messages[] | select(.kind=="message") | .state] | join(",")'; }
delivered_to() { [ "$(delivered_count "$1")" = 0 ]; }
streamed_all() { [[ $(last_assistant "$1" "$2") == *"part 10"* ]]; }

running_parent() {
  local parent
  parent=$(new_session "$1-parent")
  prompt "$parent" slow
  "$S/wait-status.sh" "$parent" running 10 >/dev/null
  echo "$parent"
}

flow_stop_children() {
  local parent child
  parent=$(running_parent stop-children)
  child=$(user_assign "$parent" slow)
  "$S/wait-status.sh" "$child" running 10 >/dev/null
  stop_session "$parent"
  if idle_within 1000 "$child"; then echo "PASS  stop-children: the child of the stopped turn is idle within 1 s"; pass=$((pass + 1)); else echo "FAIL  stop-children: the child of the stopped turn is not idle within 1 s (status $(status_of "$child"))"; failed=$((failed + 1)); fi
  check "stop-children: the child's closing status is idle, cancelled" "$(last_status "$child" stop-children-child)" "idle cancelled"
  check "stop-children: the parent is idle" "$(status_of "$parent")" idle
  holds_for 3 "stop-children: for 3 s no result from the child reaches the parent" '[ "$(results_to "$parent")" = 0 ]'
  holds_for 3 "stop-children: for 3 s the parent has exactly one user event (it was not woken)" '[ "$(user_events "$parent" stop-children-parent)" = 1 ]'
  check "stop-children: nothing was delivered to the parent" "$(delivered_count "$parent")" 0
  check "stop-children: the child did not stream its whole answer" "$(streamed_all "$child" stop-children-child2 && echo yes || echo no)" no
}

flow_stop_earlier_child() {
  local parent child text
  parent=$(new_session stop-earlier-parent)
  child=$(user_assign "$parent" slow)
  "$S/wait-status.sh" "$child" running 10 >/dev/null
  prompt "$parent" slow
  "$S/wait-status.sh" "$parent" running 10 >/dev/null
  stop_session "$parent"
  check "stop-earlier-child: a child started before the turn keeps running after Stop" "$(status_of "$child")" running
  "$S/wait-status.sh" "$child" idle 20 >/dev/null
  check "stop-earlier-child: it finished by itself with end_turn" "$(last_status "$child" stop-earlier-child)" "idle end_turn"
  text=$(last_assistant "$child" stop-earlier-child2)
  check "stop-earlier-child: it streamed its whole answer" "$([[ $text == *"part 10"* ]] && echo yes || echo no)" yes
}

hold_message_by_stop() {
  local parent child id answer
  parent=$(running_parent "$1")
  child=$(user_assign "$parent" slow)
  api POST "/api/comms/sessions/$child/messages" "$(jq -nc --arg to "$parent" --arg m "$2" '{to:$to,message:$m}')" >/dev/null
  id=$(messages_of "$parent" | jq -r '[.messages[] | select(.kind=="message")][0].id')
  check "$1: the message waits while the parent runs" "$(message_state "$parent")" queued
  if [ -n "${3:-}" ]; then
    answer=$(api POST "/api/sessions/$parent/prompt" "$(jq -nc --arg t "$3" '{text:$t}')")
    check "$1: a user message sent while the parent runs is steered into the turn" "$(jq -c '[.steered, has("queued")]' <<<"$answer")" '[true,false]'
  fi
  stop_session "$parent"
  until_eval "the message to be held" 10 '[ "$(message_state "$parent")" = held ]'
  check "$1: after Stop the message is held" "$(message_state "$parent")" held
  HELD_PARENT=$parent
  HELD_ID=$id
}

pong_delivers() {
  local label=$1 parent=$2 id=$3 text=$4
  prompt "$parent" pong
  until_true "the held message to be delivered after pong" 40 is_true_delivered "$parent" 1
  "$S/wait-status.sh" "$parent" idle 30 >/dev/null
  check "$label: after the user's next prompt the message is delivered" "$(messages_of "$parent" | jq -r '[.messages[] | select(.kind=="message") | "\(.id == "'"$id"'") \(.state)"] | join(",")')" "true delivered"
  check "$label: the parent got it as a prompt, once" "$(transcript "$parent" "$label-final" | jq -r --arg id "$id" --arg t "$text" '[.[] | select(.kind=="user" and .commsId==$id and (.text | endswith($t)))] | length')" 1
}

flow_stop_held() {
  hold_message_by_stop stop-held "held by stop"
  local parent=$HELD_PARENT id=$HELD_ID
  holds_for 3 "stop-held: for 3 s the parent stays idle with one user event and the message stays held" '[ "$(status_of "$parent") $(user_events "$parent" stop-held-parent) $(message_state "$parent")" = "idle 1 held" ]'
  pong_delivers stop-held "$parent" "$id" "held by stop"
}

flow_stop_held_restart() {
  hold_message_by_stop stop-restart "held across a kill"
  local parent=$HELD_PARENT id=$HELD_ID
  restart_server
  check "stop-restart: after SIGKILL and a restart the message is still held" "$(message_state "$parent")" held
  holds_for 3 "stop-restart: for 3 s the parent gets no turn by itself and the message stays held" '[ "$(user_events "$parent" stop-restart-parent) $(message_state "$parent")" = "1 held" ]'
  pong_delivers stop-restart "$parent" "$id" "held across a kill"
}

flow_stop_steered() {
  hold_message_by_stop stop-steered "held after a steer" "steered by the user"
  local parent=$HELD_PARENT id=$HELD_ID
  check "stop-steered: Stop left no user queue behind" "$(paused_of "$parent") $(unsent_of "$parent")" 'false []'
  holds_for 3 "stop-steered: for 3 s the parent stays idle with the steered message in its transcript (two user events) and the agent message stays held" '[ "$(status_of "$parent") $(user_events "$parent" stop-steered-parent) $(message_state "$parent")" = "idle 2 held" ]'
  pong_delivers stop-steered "$parent" "$id" "held after a steer"
  check "stop-steered: the transcript runs the first prompt, the steered message, pong" "$(user_texts "$parent" stop-steered-order | jq -c '.[0:3]')" '["slow","steered by the user","pong"]'
}

flow_stop_depth() {
  local parent child grandchild
  parent=$(new_session stop-depth-parent)
  prompt "$parent" "ignore-stop 8000"
  "$S/wait-status.sh" "$parent" running 10 >/dev/null
  child=$(user_assign "$parent" "$(directive handoff "$(agent_args slow)")")
  until_eval "the grandchild to exist" 20 '[ -n "$(children_of "$child")" ]'
  grandchild=$(children_of "$child")
  check "stop-depth: the chain is parent, child, grandchild at depths 0, 1, 2" "$(api GET /api/comms/teams | jq -r --arg r "$parent" '.teams[] | select(.id==$r) | [recurse(.children[])] | map(.depth) | join(",")')" "0,1,2"
  check "stop-depth: the grandchild runs when Stop is pressed" "$(status_of "$grandchild")" running
  stop_session "$parent"
  if idle_within 1000 "$child" && idle_within 1000 "$grandchild"; then echo "PASS  stop-depth: the child and the grandchild are idle within 1 s"; pass=$((pass + 1)); else echo "FAIL  stop-depth: the child is $(status_of "$child") and the grandchild is $(status_of "$grandchild") 1 s after Stop"; failed=$((failed + 1)); fi
  check "stop-depth: the grandchild's closing status is idle, cancelled" "$(last_status "$grandchild" stop-depth-grandchild)" "idle cancelled"
  holds_for 3 "stop-depth: for 3 s no result reaches the parent or the child and nobody is woken" '[ "$(results_to "$parent") $(results_to "$child") $(user_events "$parent" stop-depth-parent) $(user_events "$child" stop-depth-child) $(user_events "$grandchild" stop-depth-grandchild2)" = "0 0 1 1 1" ]'
  check "stop-depth: the grandchild did not stream its whole answer" "$(streamed_all "$grandchild" stop-depth-grandchild3 && echo yes || echo no)" no
}

which=${1:-all}
case $which in
  children|earlier-child|held|held-restart|steered|depth) "flow_stop_${which//-/_}" ;;
  all) for f in children earlier_child held steered depth held_restart; do "flow_stop_$f"; done ;;
  *) echo "usage: stop.sh [children|earlier-child|held|held-restart|steered|depth|all]" >&2; exit 2 ;;
esac

echo "pass $pass, fail $failed"
echo "$pass pass, $failed fail (stop $which)" >>"$MISHU_VERIFY_EVID/drive-summary.txt"
[ "$failed" = 0 ]
