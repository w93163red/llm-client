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

new_session() { api POST /api/sessions "$(jq -nc --arg t "$1" '{agent:"fake",cwd:"/tmp",title:$t}')" | jq -r .id; }

prompt() { api POST "/api/sessions/$1/prompt" "$(jq -nc --arg t "$2" '{text:$t}')" >/dev/null; }

directive() { printf 'call %s %s' "$1" "$2"; }

agent_args() { jq -nc --arg p "$1" '{agent:"fake",prompt:$p}'; }

status_of() { curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq -r --arg id "$1" '.sessions[] | select(.id==$id) | .status'; }

children_of() { curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq -r --arg id "$1" '[.sessions[] | select(.parent==$id)] | sort_by(.createdAt) | .[].id'; }

transcript() {
  "$S/sse.sh" "$1" "$2" 1 >/dev/null
  grep '^data: ' "$MISHU_VERIFY_EVID/sse-$2.txt" | sed 's/^data: //' | jq -s .
}

last_assistant() { transcript "$1" "$2" | jq -r '[.[] | select(.kind=="assistant")] | last | .text'; }

until_true() {
  local label=$1 seconds=$2 end
  shift 2
  end=$(( $(date +%s) + seconds ))
  while [ "$(date +%s)" -le "$end" ]; do "$@" && return 0; sleep 0.2; done
  echo "FAIL  timed out waiting for $label"; failed=$((failed + 1)); return 1
}

messages_of() { curl -fsS "$MISHU_VERIFY_URL/api/comms/messages?session=$1"; }
delivered_count() { messages_of "$1" | jq "[.messages[] | select(.state==\"delivered\")] | length"; }
all_delivered() { [ "$(messages_of "$1" | jq '[.messages[] | select(.state!="delivered")] | length')" = 0 ] && [ "$(delivered_count "$1")" -ge "$2" ]; }
is_status() { [ "$(status_of "$1")" = "$2" ]; }

flow_handoff() {
  local root child
  root=$(new_session handoff-root)
  prompt "$root" "$(directive handoff "$(agent_args pong)")"
  "$S/wait-status.sh" "$root" idle 20 >/dev/null
  check "handoff: the caller's final text is the child's pong" "$(last_assistant "$root" handoff-root)" "tool handoff returned: pong"
  child=$(children_of "$root")
  check "handoff: exactly one child session records the caller as parent" "$(echo "$child" | wc -l | tr -d ' ')" 1
  check "handoff: the team tree has the root at depth 0 and the child at depth 1" \
    "$(api GET /api/comms/teams | jq -r --arg r "$root" '.teams[] | select(.id==$r) | "\(.depth) \(.children[0].depth) \(.children[0].id == "'"$child"'")"')" "0 1 true"
  check_match "handoff: the child's first user event is the framed task" "$(transcript "$child" handoff-child | jq -r '[.[] | select(.kind=="user")][0].text')" "^Task from agent session $root \(fake\)"
}

flow_assign() {
  local root child
  root=$(new_session assign-root)
  prompt "$root" "$(directive assign "$(agent_args slow)")"
  "$S/wait-status.sh" "$root" idle 20 >/dev/null
  child=$(children_of "$root")
  check "assign: the caller is idle while the child is still running" "$(status_of "$child")" running
  check_match "assign: the caller's text names the child" "$(last_assistant "$root" assign-root)" "^tool assign returned: Assigned to session $child"
  until_true "the result message to be delivered" 20 is_true_delivered "$root" 1
  check "assign: the child's final answer was delivered to the caller as a result message" \
    "$(messages_of "$root" | jq -r '.messages[0] | "\(.kind) \(.state) \(.to == "'"$root"'") \(.text)"')" "result delivered true part 1 part 2 part 3 part 4 part 5 part 6 part 7 part 8 part 9 part 10 "
}
is_true_delivered() { [ "$(delivered_count "$1")" -ge "$2" ]; }

flow_queue() {
  local root child
  root=$(new_session queue-root)
  prompt "$root" "$(directive assign "$(agent_args slow)")"
  "$S/wait-status.sh" "$root" idle 20 >/dev/null
  child=$(children_of "$root")
  prompt "$root" "$(directive send_message "$(jq -nc --arg to "$child" '{to:$to,message:"first"}')")"
  "$S/wait-status.sh" "$root" idle 20 >/dev/null
  prompt "$root" "$(directive send_message "$(jq -nc --arg to "$child" '{to:$to,message:"second"}')")"
  "$S/wait-status.sh" "$root" idle 20 >/dev/null
  check "queue: both messages wait while the receiver is busy" \
    "$(messages_of "$child" | jq -r '[.messages[] | select(.kind=="message") | .state] | join(",")')" "queued,queued"
  until_true "both messages to be delivered" 25 is_true_delivered "$child" 2
  is_status "$child" idle || "$S/wait-status.sh" "$child" idle 20 >/dev/null
  check "queue: delivery order is oldest first" \
    "$(messages_of "$child" | jq -r '[.messages[] | select(.kind=="message")] | sort_by(.deliveredAt) | map(.text) | join(",")')" "first,second"
  check "queue: the receiver saw the task, then first, then second" \
    "$(transcript "$child" queue-child | jq -r '[.[] | select(.kind=="user") | .text | split("\n") | last] | join(",")')" "slow,first,second"
}

flow_depth() {
  local root level2 level1 reply
  root=$(new_session depth-root)
  level2=$(directive handoff "$(agent_args pong)")
  level1=$(directive handoff "$(agent_args "$level2")")
  prompt "$root" "$(directive handoff "$(agent_args "$level1")")"
  "$S/wait-status.sh" "$root" idle 30 >/dev/null
  reply=$(last_assistant "$root" depth-root)
  check "depth: a session at depth 2 is refused" "$reply" "tool handoff returned: tool handoff returned: tool handoff failed: refused: this session is at depth 2 and the cap is 2, so it cannot start another session"
  check "depth: the tree holds three sessions at depths 0, 1 and 2 and no fourth" \
    "$(api GET /api/comms/teams | jq -r --arg r "$root" '.teams[] | select(.id==$r) | [recurse(.children[])] | map(.depth) | join(",")')" "0,1,2"
}

flow_allow() {
  local root a b
  root=$(new_session allow-root)
  prompt "$root" "$(directive handoff "$(agent_args pong)")"
  "$S/wait-status.sh" "$root" idle 20 >/dev/null
  prompt "$root" "$(directive handoff "$(agent_args pong)")"
  "$S/wait-status.sh" "$root" idle 20 >/dev/null
  a=$(children_of "$root" | sed -n 1p)
  b=$(children_of "$root" | sed -n 2p)
  prompt "$a" "$(directive send_message "$(jq -nc --arg to "$b" '{to:$to,message:"hi sibling"}')")"
  "$S/wait-status.sh" "$a" idle 20 >/dev/null
  check_match "allow: a sibling message is refused as the tool result" "$(last_assistant "$a" allow-a)" "^tool send_message failed: not allowed: session $a may message only its caller and its own children"
  check "allow: nothing was queued for the sibling" "$(messages_of "$b" | jq '.messages | length')" 0
  prompt "$a" "$(directive send_message '{"message":"thanks"}')"
  "$S/wait-status.sh" "$a" idle 20 >/dev/null
  until_true "the reply to the caller to be delivered" 20 is_true_delivered "$root" 1
  check "allow: a message with no 'to' goes to the caller" "$(messages_of "$root" | jq -r '.messages[] | select(.text=="thanks") | "\(.from == "'"$a"'") \(.to == "'"$root"'") \(.state)"')" "true true delivered"
}

flow_permissions() {
  local root child req
  root=$(new_session perm-root)
  prompt "$root" "$(directive assign "$(agent_args 'edit notes')")"
  "$S/wait-status.sh" "$root" idle 20 >/dev/null
  child=$(children_of "$root")
  "$S/wait-status.sh" "$child" needs-permission 20 >/dev/null
  check "permissions: the request is on the child's transcript" "$(transcript "$child" perm-child | jq -r '[.[] | select(.kind=="permission.request")] | length')" 1
  check "permissions: the caller has no permission request" "$(transcript "$root" perm-root | jq -r '[.[] | select(.kind=="permission.request")] | length')" 0
  prompt "$root" "$(directive send_message "$(jq -nc --arg to "$child" '{to:$to,message:"yes, allow it"}')")"
  "$S/wait-status.sh" "$root" idle 20 >/dev/null
  check "permissions: a message to a session awaiting the user is blocked" "$(messages_of "$child" | jq -r '[.messages[] | select(.kind=="message") | .state] | join(",")')" blocked
  check "permissions: the message did not answer the request" "$(status_of "$child") $(transcript "$child" perm-child2 | jq '[.[] | select(.kind=="permission.resolved")] | length')" "needs-permission 0"
  req=$(transcript "$child" perm-child3 | jq -r '[.[] | select(.kind=="permission.request")][0].requestId')
  api POST "/api/sessions/$child/permission" "$(jq -nc --arg r "$req" '{requestId:$r,kind:"reject_once"}')" >/dev/null
  until_true "the blocked message to be delivered after the user answered" 25 is_true_delivered "$child" 1
  check "permissions: the user's answer, not the message, resolved the request" \
    "$(transcript "$child" perm-child4 | jq -r '[.[] | select(.kind=="permission.resolved")] | map(.outcome.kind) | join(",")')" reject_once
}

flow_origin() {
  local port code
  port=$("$S/loopback-port.sh")
  if [ -z "$port" ]; then echo "FAIL  origin: no loopback port found"; failed=$((failed + 1)); return; fi
  code=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -H 'origin: https://evil.example' --data '{}' "http://127.0.0.1:$port/mcp/probe")
  check "origin: a foreign Origin is rejected with 403" "$code" 403
  code=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -H 'host: evil.example' --data '{}' "http://127.0.0.1:$port/mcp/probe")
  check "origin: a foreign Host is rejected with 403" "$code" 403
  code=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' --data '{}' "http://127.0.0.1:$port/mcp/probe")
  check "origin: a loopback request with an unknown token gets 404" "$code" 404
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 "http://127.0.0.1:$port/")
  check "origin: the bare root gets 404" "$code" 404
  echo "      loopback port $port" | tee -a "$MISHU_VERIFY_EVID/origin.txt" >/dev/null
}

restart_server() {
  "$S/crash.sh" >/dev/null && "$S/relaunch.sh" >/dev/null
}

user_count() { transcript "$1" "$2" | jq --arg t "$3" '[.[] | select(.kind=="user" and (.text | endswith($t)))] | length'; }

message_waiting_for_busy_root() {
  local root child
  root=$(new_session "$1-root")
  prompt "$root" "$(directive handoff "$(agent_args pong)")"
  "$S/wait-status.sh" "$root" idle 20 >/dev/null
  child=$(children_of "$root")
  prompt "$root" slow
  "$S/wait-status.sh" "$root" running 10 >/dev/null
  prompt "$child" "$(directive send_message "$(jq -nc --arg m "$2" '{message:$m}')")"
  "$S/wait-status.sh" "$child" idle 20 >/dev/null
  echo "$root $child"
}

flow_restart_queued() {
  local root id
  read -r root _ < <(message_waiting_for_busy_root restart-queued "waited through a kill")
  check "restart-queued: the message waits while the receiver runs" "$(messages_of "$root" | jq -r '[.messages[] | .state] | join(",")')" queued
  id=$(messages_of "$root" | jq -r '.messages[0].id')
  restart_server
  until_true "the waiting message to be delivered after the restart" 30 is_true_delivered "$root" 1
  "$S/wait-status.sh" "$root" idle 20 >/dev/null
  restart_server
  check "restart-queued: after a SIGKILL and two restarts the message is delivered" "$(messages_of "$root" | jq -r '[.messages[] | "\(.id == "'"$id"'") \(.state)"] | join(",")')" "true delivered"
  check "restart-queued: the receiver's transcript holds the message exactly once" "$(user_count "$root" restart-queued-root "waited through a kill")" 1
}

flow_restart_commit() {
  local root id
  read -r root _ < <(message_waiting_for_busy_root restart-commit "written but never prompted")
  id=$(messages_of "$root" | jq -r '.messages[0].id')
  "$S/crash.sh" >/dev/null
  if "$S/relaunch.sh" --expect-exit MISHU_DEV_FAILPOINT=comms-before-prompt >/dev/null; then
    echo "PASS  restart-commit: the server died at the failpoint after the transcript write"; pass=$((pass + 1))
  else
    echo "FAIL  restart-commit: the server did not reach the failpoint"; failed=$((failed + 1))
  fi
  "$S/relaunch.sh" >/dev/null
  until_true "the message to be settled from the transcript" 20 is_true_delivered "$root" 1
  check "restart-commit: the restart marks the message delivered" "$(messages_of "$root" | jq -r '[.messages[] | "\(.id == "'"$id"'") \(.state)"] | join(",")')" "true delivered"
  check "restart-commit: the transcript holds it once, tagged with the message id" \
    "$(transcript "$root" restart-commit-root | jq -r --arg id "$id" '[.[] | select(.kind=="user" and .commsId==$id)] | length')" 1
  check "restart-commit: the agent never answered it, so no second prompt went out" \
    "$(transcript "$root" restart-commit-root2 | jq -r --arg id "$id" '(map(.kind=="user" and .commsId==$id) | index(true)) as $at | [.[$at:][] | select(.kind=="assistant")] | length')" 0
  check "restart-commit: the receiver is still closed: nothing prompted it after the restart" "$(status_of "$root")" closed
}

flow_restart_assign() {
  local root child want
  root=$(new_session restart-assign-root)
  prompt "$root" "$(directive assign "$(agent_args slow)")"
  "$S/wait-status.sh" "$root" idle 20 >/dev/null
  child=$(children_of "$root")
  check "restart-assign: the child runs when the server is killed" "$(status_of "$child")" running
  restart_server
  until_true "the re-created result to be delivered" 30 is_true_delivered "$root" 1
  "$S/wait-status.sh" "$root" idle 20 >/dev/null
  want="session $child (fake) was interrupted by a server restart before it answered."
  restart_server
  check "restart-assign: one result message from the child, delivered" \
    "$(messages_of "$root" | jq -r '[.messages[] | select(.kind=="result") | "\(.from == "'"$child"'") \(.state) \(.text)"] | join(",")')" "true delivered $want"
  check "restart-assign: the caller's transcript holds the result once" "$(user_count "$root" restart-assign-root "$want")" 1
  check "restart-assign: the child's delegation is ended" "$(api GET /api/comms/teams | jq -r --arg r "$root" '.teams[] | select(.id==$r) | .children[0].endedAt != null')" true
}

flow_restart_gone() {
  local root child
  read -r root child < <(message_waiting_for_busy_root restart-gone "to a deleted session")
  "$S/crash.sh" >/dev/null
  rm "$MISHU_VERIFY_DATA/sessions/$root.json"
  echo "removed $MISHU_VERIFY_DATA/sessions/$root.json while the server was down" >>"$MISHU_VERIFY_EVID/crashes.txt"
  "$S/relaunch.sh" >/dev/null
  if [ "$(curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq --arg id "$root" '[.sessions[] | select(.id==$id)] | length')" != 0 ]; then
    echo "FAIL  restart-gone: precondition: the session $root is still listed after its file was removed"; failed=$((failed + 1)); return
  fi
  check "restart-gone: the message to it is failed with reason receiver-gone" \
    "$(messages_of "$child" | jq -r '[.messages[] | "\(.to == "'"$root"'") \(.state) \(.reason)"] | join(",")')" "true failed receiver-gone"
}

plugin_state() { curl -fsS "$MISHU_VERIFY_URL/api/plugins" | jq -r '.plugins[] | select(.name=="agent-comms") | .state'; }

toggle_comms() {
  check "$1: POST /api/plugins/agent-comms/$2 answers $3" "$(api POST "/api/plugins/agent-comms/$2" '{"cascade":true}' | jq -r .state)" "$3"
}

reapply_comms() {
  toggle_comms "$1" disable disabled
  toggle_comms "$1" enable active
}

answered_after() { transcript "$1" "$2" | jq -r --arg id "$3" '(map(.kind=="user" and .commsId==$id) | index(true)) as $at | if $at == null then "absent" else ([.[$at:][] | select(.kind=="assistant")] | length) end'; }

flow_reapply_queued() {
  local root id
  read -r root _ < <(message_waiting_for_busy_root reapply-queued "waited through a disable")
  id=$(messages_of "$root" | jq -r '.messages[0].id')
  toggle_comms reapply-queued disable disabled
  "$S/wait-status.sh" "$root" idle 20 >/dev/null
  check "reapply-queued: the receiver finished its turn while comms was off and got nothing" "$(user_count "$root" reapply-queued-root "waited through a disable")" 0
  toggle_comms reapply-queued enable active
  until_true "the waiting message to be delivered after the enable" 30 is_true_delivered "$root" 1
  "$S/wait-status.sh" "$root" idle 20 >/dev/null
  reapply_comms reapply-queued
  sleep 1
  check "reapply-queued: after the enable and one more disable and enable the message is delivered" "$(messages_of "$root" | jq -r '[.messages[] | "\(.id == "'"$id"'") \(.state)"] | join(",")')" "true delivered"
  check "reapply-queued: the receiver's transcript holds the message exactly once" "$(user_count "$root" reapply-queued-root2 "waited through a disable")" 1
  check "reapply-queued: the agent answered it once" "$(answered_after "$root" reapply-queued-root3 "$id")" 1
}

flow_reapply_assign() {
  local root child want
  root=$(new_session reapply-assign-root)
  prompt "$root" "$(directive assign "$(agent_args slow)")"
  "$S/wait-status.sh" "$root" idle 20 >/dev/null
  child=$(children_of "$root")
  check "reapply-assign: the child runs when agent comms is disabled" "$(status_of "$child")" running
  reapply_comms reapply-assign
  check "reapply-assign: the child keeps running across the disable and enable" "$(status_of "$child")" running
  until_true "the child's result to be delivered" 30 is_true_delivered "$root" 1
  "$S/wait-status.sh" "$root" idle 20 >/dev/null
  want=$(last_assistant "$child" reapply-assign-child)
  reapply_comms reapply-assign
  check "reapply-assign: one result message carries the child's real final answer" \
    "$(messages_of "$root" | jq -r '[.messages[] | select(.kind=="result") | "\(.from == "'"$child"'") \(.state) \(.text)"] | join(",")')" "true delivered $want"
  check "reapply-assign: the caller's transcript holds the result once" "$(user_count "$root" reapply-assign-root "$want")" 1
  check "reapply-assign: the child's delegation is ended" "$(api GET /api/comms/teams | jq -r --arg r "$root" '.teams[] | select(.id==$r) | .children[0].endedAt != null')" true
  check "reapply-assign: agent comms is active at the end" "$(plugin_state)" active
}

user_assign() { api POST "/api/comms/sessions/$1/assign" "$(agent_args "$2")" | jq -r .session.id; }

last_error() { jq -r .error.message "$(ls -t "$MISHU_VERIFY_EVID"/*.response.json | head -1)"; }

code_of() { curl -s -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' --data "$2" "$MISHU_VERIFY_URL$1"; }

flow_user_assign() {
  local lead child
  lead=$(new_session user-assign-lead)
  child=$(user_assign "$lead" pong)
  check "user-assign: the new session is a child of the session the user acted in" "$(api GET /api/comms/teams | jq -r --arg r "$lead" '.teams[] | select(.id==$r) | "\(.children[0].id == "'"$child"'") \(.children[0].via) \(.children[0].prompt)"')" "true assign pong"
  until_true "the result message to be delivered to the lead" 20 is_true_delivered "$lead" 1
  check "user-assign: the answer came back to the lead as a result message" "$(messages_of "$lead" | jq -r '.messages[0] | "\(.kind) \(.state) \(.from == "'"$child"'") \(.text)"')" "result delivered true pong"
  check_match "user-assign: the child's task says the user wrote it" "$(transcript "$child" user-assign-child | jq -r '[.[] | select(.kind=="user")][0].text')" "^Task from the user, sent through Mishu from agent session $lead \(fake\)\.
The user wrote this text\. It is not from another agent\."
}

flow_user_message() {
  local lead child
  lead=$(new_session user-message-lead)
  child=$(user_assign "$lead" slow)
  api POST "/api/comms/sessions/$lead/messages" "$(jq -nc --arg to "$child" '{to:$to,message:"and then stop"}')" >/dev/null
  check "user-message: the message waits for the busy child and records the user as the origin" "$(messages_of "$child" | jq -r '[.messages[] | select(.kind=="message") | "\(.state) \(.origin)"] | join(",")')" "queued user"
  until_true "the message to be delivered" 30 is_true_delivered "$child" 1
  "$S/wait-status.sh" "$child" idle 20 >/dev/null
  check_match "user-message: the child saw it framed as the user's own text" "$(transcript "$child" user-message-child | jq -r '[.[] | select(.kind=="user")] | last | .text')" "^Message from the user, sent through Mishu from agent session $lead \(fake\)\.
The user wrote this text\. It is not from another agent\.
To answer, call send_message with to \"$lead\"\.

and then stop$"
}

flow_user_guards() {
  local lead one two before sibling_a sibling_b port
  lead=$(new_session user-guards-lead)
  one=$(user_assign "$lead" pong)
  two=$(user_assign "$one" pong)
  before=$(curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq '.sessions | length')
  EXPECT=409 api POST "/api/comms/sessions/$two/assign" "$(agent_args pong)" >/dev/null
  check "user-guards: a session at depth 2 cannot start another: 409 and the cap text" "$(last_error)" "refused: this session is at depth 2 and the cap is 2, so it cannot start another session"
  check "user-guards: the refused assign created no session" "$(curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq '.sessions | length')" "$before"
  sibling_a=$(user_assign "$lead" pong)
  sibling_b=$(user_assign "$lead" pong)
  EXPECT=403 api POST "/api/comms/sessions/$sibling_a/messages" "$(jq -nc --arg to "$sibling_b" '{to:$to,message:"hi sibling"}')" >/dev/null
  check_match "user-guards: a message to a sibling is refused with 403 and the allow-list text" "$(last_error)" "^not allowed: session $sibling_a may message only its caller and its own children"
  check "user-guards: nothing was queued for the sibling" "$(messages_of "$sibling_b" | jq '[.messages[] | select(.kind=="message")] | length')" 0
  check "user-guards: an unknown session is 404" "$(code_of /api/comms/sessions/nobody/messages "$(jq -nc --arg to "$lead" '{to:$to,message:"x"}')")" 404
  check "user-guards: a message to itself is 400" "$(code_of "/api/comms/sessions/$lead/messages" "$(jq -nc --arg to "$lead" '{to:$to,message:"x"}')")" 400
  check "user-guards: a foreign Origin is refused with 403" "$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -H 'origin: https://evil.example' --data "$(agent_args pong)" "$MISHU_VERIFY_URL/api/comms/sessions/$lead/assign")" 403
  check "user-guards: a body that is not JSON is refused with 400" "$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'content-type: text/plain' --data "$(agent_args pong)" "$MISHU_VERIFY_URL/api/comms/sessions/$lead/assign")" 400
  port=$("$S/loopback-port.sh")
  check "user-guards: the agent MCP port refuses a foreign Origin as before" "$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -H 'origin: https://evil.example' --data '{}' "http://127.0.0.1:$port/mcp/probe")" 403
}

flow_user_restart() {
  local lead child id
  lead=$(new_session user-restart-lead)
  child=$(user_assign "$lead" slow)
  api POST "/api/comms/sessions/$lead/messages" "$(jq -nc --arg to "$child" '{to:$to,message:"survive a kill"}')" >/dev/null
  id=$(messages_of "$child" | jq -r '[.messages[] | select(.kind=="message")][0].id')
  check "user-restart: the message is queued while the child runs" "$(messages_of "$child" | jq -r '[.messages[] | select(.kind=="message") | .state] | join(",")')" queued
  restart_server
  until_true "the message to be delivered after the restart" 40 is_true_delivered "$child" 1
  "$S/wait-status.sh" "$child" idle 30 >/dev/null
  restart_server
  check "user-restart: after a SIGKILL and two restarts it is delivered once, still marked as the user's" "$(messages_of "$child" | jq -r '[.messages[] | select(.kind=="message") | "\(.id == "'"$id"'") \(.state) \(.origin)"] | join(",")')" "true delivered user"
  check "user-restart: the child's transcript holds it exactly once" "$(user_count "$child" user-restart-child "survive a kill")" 1
}

flow_user_rename() {
  local id
  id=$(new_session user-rename-before)
  check "user-rename: the route answers ok" "$(api POST "/api/sessions/$id/rename" '{"title":"Renamed by the menu"}' | jq -r .ok)" true
  prompt "$id" pong
  "$S/wait-status.sh" "$id" idle 20 >/dev/null
  check "user-rename: the name survives the first prompt" "$(curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq -r --arg id "$id" '.sessions[] | select(.id==$id) | .title')" "Renamed by the menu"
  check "user-rename: the transcript carries a title event for open clients" "$(transcript "$id" user-rename | jq -r '[.[] | select(.kind=="title")] | last | .text')" "Renamed by the menu"
}

which=${1:-all}
case $which in
  handoff|assign|queue|depth|allow|permissions|origin) "flow_$which" ;;
  user-assign|user-message|user-guards|user-restart|user-rename) "flow_${which//-/_}" ;;
  user) for f in user_assign user_message user_guards user_rename user_restart; do "flow_$f"; done ;;
  restart-queued|restart-commit|restart-assign|restart-gone|reapply-queued|reapply-assign) "flow_${which//-/_}" ;;
  reapply) for f in reapply_queued reapply_assign; do "flow_$f"; done ;;
  restart) for f in restart_queued restart_commit restart_assign restart_gone; do "flow_$f"; done ;;
  all) for f in handoff assign queue depth allow permissions origin user_assign user_message user_guards user_rename reapply_queued reapply_assign restart_queued restart_commit restart_assign restart_gone user_restart; do "flow_$f"; done ;;
  *) echo "usage: drive.sh [handoff|assign|queue|depth|allow|permissions|origin|user|user-assign|user-message|user-guards|user-rename|user-restart|reapply|reapply-queued|reapply-assign|restart|restart-queued|restart-commit|restart-assign|restart-gone|all]" >&2; exit 2 ;;
esac

echo "pass $pass, fail $failed"
echo "$pass pass, $failed fail ($which)" >>"$MISHU_VERIFY_EVID/drive-summary.txt"
[ "$failed" = 0 ]
