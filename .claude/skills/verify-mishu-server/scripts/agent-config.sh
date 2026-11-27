#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq lsof
load_state

S=$SKILL_DIR/scripts
for flag in MISHU_DEV_FAKE_CODEX MISHU_DEV_FAKE_MODES; do
  [ "${!flag:-}" = 1 ] || { echo "launch with $flag=1: this script needs the fake Codex and the fake session-mode agent" >&2; exit 2; }
done
FAILS=0
SUMMARY=$MISHU_VERIFY_EVID/agent-config-summary.txt
ok() { echo "PASS $*" | tee -a "$SUMMARY"; }
bad() { echo "FAIL $*" | tee -a "$SUMMARY"; FAILS=$((FAILS + 1)); }
check() { local what=$1; shift; if "$@"; then ok "$what"; else bad "$what"; fi; }
api() { "$S/call.sh" "$@" 2>/dev/null; }
session() { curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq -c --arg id "$1" '.sessions[] | select(.id==$id)'; }
opt() { session "$1" | jq -r --arg o "$2" --arg f "${3:-currentValue}" '.configOptions[] | select(.id==$o) | .[$f] | tostring'; }
events() { "$S/sse.sh" "$1" "$2" 2 >/dev/null; grep '^data: {"seq"' "$MISHU_VERIFY_EVID/sse-$2.txt" | sed 's/^data: //'; }
assistant() { events "$1" "$2" | jq -r 'select(.kind=="assistant") | .text'; }
errors() { events "$1" "$2" | jq -r 'select(.kind=="error") | .message'; }
new_session() { api POST /api/sessions "$(jq -nc --arg a "$1" --arg m "${2:-}" '{agent:$a,cwd:"/tmp",title:"agent-config"} + (if $m=="" then {} else {agentMode:$m} end)')" | jq -r .id; }
set_config() { api POST "/api/sessions/$1/config" "$(jq -nc --arg c "$2" --argjson v "$3" '{configId:$c,value:$v}')"; }
prompt() { api POST "/api/sessions/$1/prompt" "$(jq -nc --arg t "$2" '{text:$t}')" >/dev/null; "$S/wait-status.sh" "$1" "${3:-idle}" 20 >/dev/null; }

echo "== 1. the advertised options are stored in the agent order with their categories"
F=$(new_session fake)
check "ids and categories follow the agent order" test "$(session "$F" | jq -c '[.configOptions[] | [.id,.category,.type]]')" = '[["model","model","select"],["thinking_level","thought_level","select"],["fast","model_config","boolean"]]'

echo "== 2. a change saves what the agent confirmed"
set_config "$F" thinking_level '"low"' >/dev/null
REPLY=$(set_config "$F" fast true)
check "the reply carries the full options and the refused boolean is still false" test "$(echo "$REPLY" | jq -r '[.ok, (.options[] | select(.id=="fast") | .currentValue)] | @csv')" = 'true,false'
check "the saved value is the confirmed false, not the requested true" test "$(session "$F" | jq -r .config.fast)" = false
set_config "$F" model '"fake-smart"' >/dev/null
set_config "$F" thinking_level '"high"' >/dev/null
set_config "$F" fast true >/dev/null
check "a value the agent does not offer is a 400" test "$(EXPECT=400 api POST "/api/sessions/$F/config" '{"configId":"thinking_level","value":"extreme"}' | jq -r .error.code)" = bad-request
check "saved order puts the effort before the model it depends on" test "$(jq -c '.config | keys_unsorted' "$MISHU_VERIFY_DATA/sessions/$F.json")" = '["thinking_level","fast","model"]'
prompt "$F" settings
check "the agent reports the choices" test "$(assistant "$F" before | tail -1)" = 'settings: model=fake-smart effort=high fast=true mode=default'

echo "== 3. after a restart the agent resets, and Mishu restores in the agent order"
"$S/restart.sh" >/dev/null
load_state
prompt "$F" settings
check "model, effort and fast are back" test "$(assistant "$F" after | tail -1)" = 'settings: model=fake-smart effort=high fast=true mode=default'
check "the restore raised no error" test -z "$(errors "$F" after)"
check "the stored options show the restored state" test "$(session "$F" | jq -c '[.configOptions[] | .currentValue]')" = '["fake-smart","high",true]'

echo "== 4. a new session inherits the last confirmed choices"
G=$(new_session fake)
check "the new fake session starts on fake-smart, high, fast on" test "$(session "$G" | jq -c '[.configOptions[] | .currentValue]')" = '["fake-smart","high",true]'
check "and records them as its own settings" test "$(session "$G" | jq -c '.config')" = '{"model":"fake-smart","thinking_level":"high","fast":true}'

echo "== 5. Codex: generic chips, a custom category, effort carried by category"
C=$(new_session codex)
check "Codex lists mode, model, effort and a custom-category option in its own order" test "$(session "$C" | jq -c '[.configOptions[] | [.id,.category]]')" = '[["mode","mode"],["model","model"],["reasoning_effort","thought_level"],["collaboration_mode","collaboration_mode"]]'
check "an effort Codex does not offer (high) leaves the agent default, no error" test "$(opt "$C" reasoning_effort)" = medium
check "no error event for it" test -z "$(errors "$C" codex)"
set_config "$C" reasoning_effort '"low"' >/dev/null
H=$(new_session fake)
check "a low effort chosen in Codex carries to the other agent's differently named effort" test "$(opt "$H" thinking_level)" = low

echo "== 6. the mode"
M=$(new_session codex read-only)
check "an explicit mode wins" test "$(opt "$M" mode)" = read-only
set_config "$M" mode '"agent-full-access"' >/dev/null
check "the confirmed mode is saved as the agent mode, not as a setting" test "$(session "$M" | jq -c '[.agentMode, (.config | has("mode"))]')" = '["agent-full-access",false]'
N=$(new_session codex)
check "a permission mode is never inherited" test "$(opt "$N" mode)" = agent
O=$(new_session opencode)
check "an agent that only lists session modes gets one mode option, set with set_mode" test "$(session "$O" | jq -c '.configOptions[0] | [.id,.category,.source,.currentValue]')" = '["mode","mode","session-mode","agent"]'
set_config "$O" mode '"read-only"' >/dev/null
prompt "$O" pong
"$S/restart.sh" >/dev/null
load_state
prompt "$O" pong
check "the session mode is restored after a restart" test "$(opt "$O" mode)" = read-only
check "without an error" test -z "$(errors "$O" mode)"

echo "== 7. a model picked before the session exists"
model_route() { curl -fsS "$MISHU_VERIFY_URL/api/agents/$1/model"; }
create_with_model() { api POST /api/sessions "$(jq -nc --arg m "$1" '{agent:"fake",cwd:"/tmp",title:"agent-config",model:$m}')"; }
opt_of_model() { jq -r '.configOptions[] | select(.id=="model") | .currentValue'; }
ROUTE=$(api GET /api/agents/fake/model)
check "the model route lists the models fake reported, current on the remembered fake-smart" test "$(echo "$ROUTE" | jq -c '[.option.id, .option.category, .option.currentValue, [.option.options[].value]]')" = '["model","model","fake-smart",["fake-fast","fake-smart"]]'
check "an agent that never ran here has no model option" test "$(api GET /api/agents/pi/model | jq -c .)" = '{"option":null}'
check "an unknown agent is a 404" test "$(EXPECT=404 api GET /api/agents/nope/model | jq -r .error.code)" = not-found
P=$(create_with_model fake-fast)
check "a session created with fake-fast starts on it, in the create reply" test "$(echo "$P" | opt_of_model)" = fake-fast
PID=$(echo "$P" | jq -r .id)
check "the stored session shows fake-fast" test "$(session "$PID" | opt_of_model)" = fake-fast
check "the model route is now current on fake-fast" test "$(model_route fake | jq -r .option.currentValue)" = fake-fast
prompt "$PID" settings
check "the agent itself runs on fake-fast" test "$(assistant "$PID" picked | tail -1)" = 'settings: model=fake-fast effort=low fast=false mode=default'
Q=$(create_with_model no-such-model)
check "a model the agent does not offer leaves the remembered fake-fast" test "$(echo "$Q" | opt_of_model)" = fake-fast
check "and raises no error" test -z "$(errors "$(echo "$Q" | jq -r .id)" unoffered)"
R=$(create_with_model fake-smart)
RID=$(echo "$R" | jq -r .id)
check "a model that differs from the agent default is applied and recorded as the session setting" test "$(session "$RID" | jq -c '[(.configOptions[] | select(.id=="model") | .currentValue), .config.model]')" = '["fake-smart","fake-smart"]'
check "an empty model is a 400" test "$(EXPECT=400 create_with_model '' | jq -r .error.code)" = bad-request
"$S/restart.sh" >/dev/null
load_state
check "after a restart the route still says fake-smart" test "$(model_route fake | jq -r .option.currentValue)" = fake-smart
check "and a session created without a model starts on it" test "$(session "$(new_session fake)" | opt_of_model)" = fake-smart

echo "$FAILS failed"
[ "$FAILS" = 0 ]
