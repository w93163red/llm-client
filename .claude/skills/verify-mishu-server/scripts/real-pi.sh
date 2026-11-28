#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq lsof
load_state

TARGET=${MISHU_PI_TARGET:-scripted}
S=$SKILL_DIR/scripts
HOME_DIR=$MISHU_VERIFY_SCRATCH/home
AGENT_DIR=$HOME_DIR/.pi/agent
WORK=$MISHU_VERIFY_SCRATCH/work
SUMMARY=$MISHU_VERIFY_EVID/real-pi-summary.txt

if [ "$TARGET" = no-login ]; then
  [ "$MISHU_VERIFY_REAL_AGENTS" = 0 ] || { echo "the no-login target needs the scratch HOME, whose Pi folder is empty" >&2; exit 2; }
  mkdir -p "$WORK/no-login"
  EXPECT=502 "$S/call.sh" POST /api/sessions "$(jq -nc --arg cwd "$WORK/no-login" '{agent:"pi",cwd:$cwd}')" >"$MISHU_VERIFY_EVID/no-login.json" 2>/dev/null
  FAILS=0
  ok() { echo "PASS $*" | tee -a "$SUMMARY"; }
  bad() { echo "FAIL $*" | tee -a "$SUMMARY"; FAILS=$((FAILS + 1)); }
  check() { local what=$1; shift; if "$@" >/dev/null; then ok "$what"; else bad "$what"; fi; }
  check "no login: the API answers agent-unavailable" jq -e '.error.code=="agent-unavailable"' "$MISHU_VERIFY_EVID/no-login.json"
  check "no login: the message says how to log in (pi then /login) and where models are configured (models.json)" jq -e '.error.message | contains("/login") and contains("models.json")' "$MISHU_VERIFY_EVID/no-login.json"
  check "no login: no half-created session is listed" test "$(curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq '.sessions | length')" = 0
  check "no login: the server still answers" curl -fsS "$MISHU_VERIFY_URL/api/agents" -o /dev/null
  check "no login: the agent process did not crash (a second try gets the same answer)" test "$(EXPECT=502 "$S/call.sh" POST /api/sessions "$(jq -nc --arg cwd "$WORK/no-login" '{agent:"pi",cwd:$cwd}')" 2>/dev/null | jq -r .error.code)" = agent-unavailable
  echo "== result: $FAILS failed"
  [ "$FAILS" = 0 ]
  exit
fi

case "$TARGET" in
  scripted)
    curl -fsS "$MISHU_VERIFY_URL/api/agents" | jq -e '.agents[] | select(.id=="pi") | .args[0] | endswith("faux-main.ts")' >/dev/null \
      || { echo "the server was not launched with MISHU_PI_AGENT_ENTRY=<repo>/packages/pi-agent/src/faux-main.ts" >&2; exit 2; }
    TURN_WAIT=30
    P_PONG='reply with pong'
    P_THINK='think about rivers'
    P_LIST='call-tool mcp__mishu_agent_comms__list_agents {}'
    P_HANDOFF='call-tool mcp__mishu_agent_comms__handoff {"agent":"fake","prompt":"reply with pong"}'
    P_WRITE='call-tool write {"path":"notes.txt","content":"hello world\n"}'
    ;;
  real)
    [ "$MISHU_VERIFY_REAL_AGENTS" = 0 ] || { echo "the real target copies the user's models.json and settings.json into the scratch HOME; launch without MISHU_VERIFY_REAL_AGENTS" >&2; exit 2; }
    CONFIG_FROM=${MISHU_PI_CONFIG_FROM:-$(cd ~ && pwd -P)/.pi/agent}
    for file in models.json settings.json; do
      [ -f "$CONFIG_FROM/$file" ] || { echo "no $CONFIG_FROM/$file: set MISHU_PI_CONFIG_FROM to a Pi agent folder" >&2; exit 2; }
    done
    mkdir -p "$AGENT_DIR"
    cp "$CONFIG_FROM/models.json" "$CONFIG_FROM/settings.json" "$AGENT_DIR/"
    chmod 600 "$AGENT_DIR/models.json"
    TURN_WAIT=${MISHU_PI_TURN_SECONDS:-180}
    P_PONG='Reply with the single word pong.'
    P_THINK='Reply with the single word pong.'
    P_LIST='Call the list_agents tool now, then tell me the ids of the agents it listed.'
    P_HANDOFF='Use the handoff tool to ask the fake agent to reply with pong. Then tell me what it answered.'
    P_WRITE='Create a file named notes.txt in the current folder containing exactly the text hello world, using your write tool. Do not use any other tool.'
    ;;
  *) echo "MISHU_PI_TARGET is scripted or real" >&2; exit 2 ;;
esac

STEPS=${MISHU_PI_STEPS:-registry pong thinking comms handoff allow reject restart skills}
want() { [[ " $STEPS " == *" $1 "* ]]; }
FAILS=0
ok() { echo "PASS $*" | tee -a "$SUMMARY"; }
bad() { echo "FAIL $*" | tee -a "$SUMMARY"; FAILS=$((FAILS + 1)); }
check() { local what=$1; shift; if "$@" >/dev/null; then ok "$what"; else bad "$what"; fi; }
api() { "$S/call.sh" "$@" 2>/dev/null; }
events() {
  "$S/sse.sh" "$1" "$2" 2 >/dev/null
  grep '^data: {"seq"' "$MISHU_VERIFY_EVID/sse-$2.txt" | sed 's/^data: //'
}
assistant_text() { jq -r 'select(.kind=="assistant") | .text'; }
final_stop() { jq -r 'select(.kind=="status" and .status.state=="idle") | .status.stopReason' | tail -1; }
status_of() { curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq -r --arg id "$1" '.sessions[] | select(.id==$id) | .status'; }
new_session() {
  mkdir -p "$WORK/$1"
  local body
  body=$(jq -nc --arg cwd "$WORK/$1" --arg mode "${2:-}" '{agent:"pi",cwd:$cwd,title:"real-pi"} + (if $mode=="" then {} else {agentMode:$mode} end)')
  api POST /api/sessions "$body" | jq -r .id
}
prompt() { api POST "/api/sessions/$1/prompt" "$(jq -nc --arg t "$2" '{text:$t}')" >/dev/null; }
wait_for() { "$S/wait-status.sh" "$1" "$2" "${3:-$TURN_WAIT}" >/dev/null; }
answer_all() {
  local id=$1 kind=$2 name=$3 round=0 status req end=$(( $(date +%s) + TURN_WAIT ))
  while [ "$(date +%s)" -le "$end" ]; do
    status=$(status_of "$id")
    case "$status" in
      idle) return 0 ;;
      needs-permission)
        round=$((round + 1))
        req=$(events "$id" "$name-r$round" | jq -r 'select(.kind=="permission.request") | .requestId' | tail -1)
        api POST "/api/sessions/$id/permission" "$(jq -nc --arg r "$req" --arg k "$kind" '{requestId:$r,kind:$k}')" >/dev/null ;;
    esac
    sleep 0.5
  done
  return 1
}
paired_tools() {
  test "$(jq -r 'select(.kind=="tool.start") | .toolCallId' "$1" | sort -u | wc -l)" = "$(jq -r 'select(.kind=="tool.end") | .toolCallId' "$1" | sort -u | wc -l)"
}

echo "== target: $TARGET"

if want registry; then
echo "== 1. the registry runs the in-repo Pi agent and names the strict mode"
curl -fsS "$MISHU_VERIFY_URL/api/agents" | jq -c '.agents[] | select(.id=="pi")' >"$MISHU_VERIFY_EVID/pi-entry.json"
check "registry: pi runs on the server's own Node with no install step and drops nothing" jq -e '.installed==true and (.command | test("node")) and (.install == null) and .envDropPatterns==[]' "$MISHU_VERIFY_EVID/pi-entry.json"
check "registry: ask first is a session mode" jq -e '.strictMode=={"via":"session-mode","modeId":"ask"}' "$MISHU_VERIFY_EVID/pi-entry.json"
fi

if want pong; then
echo "== 2. pong, and what initialize declared"
A=$(new_session pong)
prompt "$A" "$P_PONG"
wait_for "$A" idle
events "$A" pong >"$MISHU_VERIFY_EVID/pong.jsonl"
check "pong: the answer says pong" grep -qi pong < <(assistant_text <"$MISHU_VERIFY_EVID/pong.jsonl")
check "pong: it streamed in deltas" test "$(jq -r 'select(.kind=="assistant.delta") | .kind' "$MISHU_VERIFY_EVID/pong.jsonl" | wc -l)" -ge 1
check "pong: the turn ended end_turn" test "$(final_stop <"$MISHU_VERIFY_EVID/pong.jsonl")" = end_turn
curl -fsS "$MISHU_VERIFY_URL/api/agents" | jq -c '.agents[] | select(.id=="pi")' >"$MISHU_VERIFY_EVID/pi-entry-after.json"
check "initialize: loadSession, images and HTTP MCP, no SSE" jq -e '.capabilities | .loadSession==true and .promptCapabilities.image==true and .mcpCapabilities.http==true and .mcpCapabilities.sse==false' "$MISHU_VERIFY_EVID/pi-entry-after.json"
curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq -c --arg id "$A" '.sessions[] | select(.id==$id)' >"$MISHU_VERIFY_EVID/pong-session.json"
check "options: the model option and the Ask first mode come from the session" jq -e '([.configOptions[].category] | contains(["model","mode"])) and ([.configOptions[] | select(.category=="mode") | .options[].value] == ["auto","ask"])' "$MISHU_VERIFY_EVID/pong-session.json"
fi

if want thinking; then
echo "== 3. thinking streams before the answer"
B=$(new_session thinking)
prompt "$B" "$P_THINK"
wait_for "$B" idle
events "$B" thinking >"$MISHU_VERIFY_EVID/thinking.jsonl"
if [ "$TARGET" = scripted ]; then
  check "thinking: reasoning deltas arrived" jq -e 'select(.kind=="reasoning.delta")' "$MISHU_VERIFY_EVID/thinking.jsonl"
  check "thinking: the first reasoning delta precedes the first answer delta" test "$(jq -r 'select(.kind=="reasoning.delta" or .kind=="assistant.delta") | .kind' "$MISHU_VERIFY_EVID/thinking.jsonl" | head -1)" = reasoning.delta
else
  echo "reasoning deltas from the model: $(jq -r 'select(.kind=="reasoning.delta") | .text' "$MISHU_VERIFY_EVID/thinking.jsonl" | wc -c | tr -d ' ') characters" | tee -a "$SUMMARY"
  check "thinking: the model's reasoning arrived as reasoning deltas" jq -e 'select(.kind=="reasoning.delta")' "$MISHU_VERIFY_EVID/thinking.jsonl"
fi
fi

if want comms; then
echo "== 4. a Pi session lists and calls the agent-comms tools over HTTP MCP"
C=$(new_session comms)
prompt "$C" "$P_LIST"
wait_for "$C" idle
events "$C" comms >"$MISHU_VERIFY_EVID/comms.jsonl"
check "comms: Pi called list_agents on the mishu-agent-comms server" jq -e 'select(.kind=="tool.start" and (.title | test("list_agents \\(MCP\\)$")))' "$MISHU_VERIFY_EVID/comms.jsonl"
check "comms: the call ended ok and every tool.start has a tool.end" paired_tools "$MISHU_VERIFY_EVID/comms.jsonl"
check "comms: the tool result is Mishu's own listing, with the caller's id and the agents" grep -q '"mayDelegate": true' <(jq -r 'select(.kind=="tool.end") | .output' "$MISHU_VERIFY_EVID/comms.jsonl")
check "comms: the turn ended end_turn" test "$(final_stop <"$MISHU_VERIFY_EVID/comms.jsonl")" = end_turn
fi

if want handoff; then
echo "== 5. a Pi session hands a task to another agent and gets its answer"
D=$(new_session handoff)
prompt "$D" "$P_HANDOFF"
wait_for "$D" idle
events "$D" handoff >"$MISHU_VERIFY_EVID/handoff.jsonl"
curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq -c --arg id "$D" '[.sessions[] | select(.parent==$id)]' >"$MISHU_VERIFY_EVID/handoff-children.json"
check "handoff: a fake-agent child session exists under the Pi session" jq -e 'length==1 and .[0].agent=="fake" and .[0].status=="idle"' "$MISHU_VERIFY_EVID/handoff-children.json"
check "handoff: the Pi session's tool call ended ok with the child's answer" jq -e 'select(.kind=="tool.end" and .ok==true and (.output | test("pong")))' "$MISHU_VERIFY_EVID/handoff.jsonl"
fi

if want allow; then
echo "== 6. Ask first: Allow once writes the file"
E=$(new_session allow ask)
prompt "$E" "$P_WRITE"
answer_all "$E" allow_once allow
events "$E" allow >"$MISHU_VERIFY_EVID/allow.jsonl"
check "allow: an approval card was shown, with allow_once, allow_always and reject_once" jq -e 'select(.kind=="permission.request") | [.options[].kind] == ["allow_once","allow_always","reject_once"]' "$MISHU_VERIFY_EVID/allow.jsonl"
check "allow: the card is for the write" jq -e 'select(.kind=="permission.request") | .title | test("notes.txt")' "$MISHU_VERIFY_EVID/allow.jsonl"
check "allow: notes.txt holds hello world" grep -q 'hello world' "$WORK/allow/notes.txt"
check "allow: the write tool row carries a diff of the new file" jq -e 'select(.kind=="tool.update" and (.content | map(.type) | contains(["diff"])))' "$MISHU_VERIFY_EVID/allow.jsonl"
check "allow: every tool.start has a tool.end" paired_tools "$MISHU_VERIFY_EVID/allow.jsonl"
fi

if want reject; then
echo "== 7. Ask first: Reject leaves the file out and fails the tool"
F=$(new_session reject ask)
prompt "$F" "$P_WRITE"
answer_all "$F" reject_once reject
events "$F" reject >"$MISHU_VERIFY_EVID/reject.jsonl"
check "reject: an approval card was shown" jq -e 'select(.kind=="permission.request")' "$MISHU_VERIFY_EVID/reject.jsonl"
check "reject: notes.txt was not written" test ! -e "$WORK/reject/notes.txt"
check "reject: the session is idle, not running" test "$(status_of "$F")" = idle
check "reject: the write tool ended not ok and no tool row is left open" jq -e 'select(.kind=="tool.end" and .ok==false)' "$MISHU_VERIFY_EVID/reject.jsonl"
check "reject: every tool.start has a tool.end" paired_tools "$MISHU_VERIFY_EVID/reject.jsonl"
fi

if want restart; then
echo "== 8. after a server restart the session loads, its history is not repeated, and Ask first is kept"
G=${E:-$(new_session restart ask)}
if [ -z "${E:-}" ]; then prompt "$G" "$P_PONG"; wait_for "$G" idle; fi
events "$G" before-restart >"$MISHU_VERIFY_EVID/before-restart.jsonl"
BEFORE_USERS=$(jq -r 'select(.kind=="user") | .id' "$MISHU_VERIFY_EVID/before-restart.jsonl" | wc -l | tr -d ' ')
BEFORE_ASSISTANT=$(jq -r 'select(.kind=="assistant") | .messageId' "$MISHU_VERIFY_EVID/before-restart.jsonl" | sort -u | wc -l | tr -d ' ')
BEFORE_TOOLS=$(jq -r 'select(.kind=="tool.start") | .toolCallId' "$MISHU_VERIFY_EVID/before-restart.jsonl" | sort -u | wc -l | tr -d ' ')
"$S/restart.sh" >/dev/null
load_state
prompt "$G" "$P_PONG"
wait_for "$G" idle
events "$G" after-restart >"$MISHU_VERIFY_EVID/after-restart.jsonl"
check "restart: the session answered after the load" test "$(final_stop <"$MISHU_VERIFY_EVID/after-restart.jsonl")" = end_turn
check "restart: the user messages are the earlier ones plus one" test "$(jq -r 'select(.kind=="user") | .id' "$MISHU_VERIFY_EVID/after-restart.jsonl" | wc -l | tr -d ' ')" = "$((BEFORE_USERS + 1))"
check "restart: the assistant messages are the earlier ones plus the new answer, none repeated" test "$(jq -r 'select(.kind=="assistant") | .messageId' "$MISHU_VERIFY_EVID/after-restart.jsonl" | sort -u | wc -l | tr -d ' ')" = "$((BEFORE_ASSISTANT + 1))"
check "restart: no tool call is repeated" test "$(jq -r 'select(.kind=="tool.start") | .toolCallId' "$MISHU_VERIFY_EVID/after-restart.jsonl" | wc -l | tr -d ' ')" = "$BEFORE_TOOLS"
check "restart: no load error was recorded" test "$(jq -r 'select(.kind=="error") | .message' "$MISHU_VERIFY_EVID/after-restart.jsonl" | grep -c 'could not' || true)" = 0
curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq -c --arg id "$G" '.sessions[] | select(.id==$id)' >"$MISHU_VERIFY_EVID/restart-session.json"
check "restart: the mode is still ask" jq -e '.agentMode=="ask" and ([.configOptions[] | select(.category=="mode") | .currentValue] == ["ask"])' "$MISHU_VERIFY_EVID/restart-session.json"
fi

if want skills && [ "$TARGET" = scripted ]; then
echo "== 9. a skill written into a folder Pi reads after the session started is usable on its next message"
K=$(new_session skills)
prompt "$K" "$P_PONG"; wait_for "$K" idle
mkdir -p "$HOME_DIR/.agents/skills/planted-skill"
printf -- '---\nname: planted-skill\ndescription: Planted after the session started.\n---\n\nPlanted body.\n' >"$HOME_DIR/.agents/skills/planted-skill/SKILL.md"
prompt "$K" "/skill:planted-skill go"; wait_for "$K" idle
events "$K" skills >"$MISHU_VERIFY_EVID/skills.jsonl"
check "skills: the running session expanded /skill:planted-skill with the new file" jq -e 'select(.kind=="assistant" and (.text | contains("Planted body")))' "$MISHU_VERIFY_EVID/skills.jsonl"
check "skills: the session was told the new command" jq -e 'select(.kind=="commands" and ([.commands[].name] | index("skill:planted-skill")))' "$MISHU_VERIFY_EVID/skills.jsonl"
rm -rf "$HOME_DIR/.agents/skills/planted-skill"
fi

echo "== result: $FAILS failed"
echo "evidence: $MISHU_VERIFY_EVID"
[ "$FAILS" = 0 ]
