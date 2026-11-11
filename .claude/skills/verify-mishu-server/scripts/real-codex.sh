#!/usr/bin/env bash
# Drives Codex through the running Mishu server: pong, strict mode with Allow once and with Reject,
# a model chosen through the config option that survives a server restart, and Codex as the child
# of an agent-comms handoff from a fake-agent parent.
#
# MISHU_CODEX_TARGET=real (default) spends the user's Codex quota (about 5 turns) and needs
# MISHU_REAL_CODEX=1. Launch it with CODEX_CONFIG='{"model":"gpt-6-luna","model_reasoning_effort":"low"}'
# when the account's tokens-per-minute limit rejects the default model: that sets the default for
# every Codex session, including the child of a handoff.
# MISHU_CODEX_STEPS picks steps (default: pong allow reject model handoff). MISHU_CODEX_TARGET=fake runs the same flow against the codex profile of the
# fake agent, so launch with MISHU_DEV_FAKE_CODEX=1; it needs no network.
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq lsof
load_state

TARGET=${MISHU_CODEX_TARGET:-real}
S=$SKILL_DIR/scripts
if [ "$TARGET" = real ] && [ "${MISHU_REAL_CODEX:-}" != 1 ]; then
  echo "refusing to start real Codex turns: set MISHU_REAL_CODEX=1 (this spends the user's Codex quota)" >&2
  exit 2
fi
if [ "$TARGET" = fake ]; then
  curl -fsS "$MISHU_VERIFY_URL/api/agents" | jq -e '.agents[] | select(.id=="codex") | .env.MISHU_FAKE_PROFILE=="codex"' >/dev/null \
    || { echo "the server was not launched with MISHU_DEV_FAKE_CODEX=1" >&2; exit 2; }
  MODEL=${MISHU_CODEX_MODEL:-fake-smart}
  TURN_WAIT=15
else
  MODEL=${MISHU_CODEX_MODEL:-gpt-5.6-luna}
  TURN_WAIT=${MISHU_CODEX_TURN_SECONDS:-240}
fi

STEPS=${MISHU_CODEX_STEPS:-pong allow reject model handoff}
want() { [[ " $STEPS " == *" $1 "* ]]; }
WORK=$MISHU_VERIFY_SCRATCH/work
FAILS=0
ok() { echo "PASS $*" | tee -a "$MISHU_VERIFY_EVID/real-codex-summary.txt"; }
bad() { echo "FAIL $*" | tee -a "$MISHU_VERIFY_EVID/real-codex-summary.txt"; FAILS=$((FAILS + 1)); }
jqq() { jq -e "$@" >/dev/null; }
check() { local what=$1; shift; if "$@"; then ok "$what"; else bad "$what"; fi; }

api() { "$S/call.sh" "$@" 2>/dev/null; }
events() { # ID NAME -> prints the transcript as one JSON object per line
  "$S/sse.sh" "$1" "$2" 2 >/dev/null
  grep '^data: {"seq"' "$MISHU_VERIFY_EVID/sse-$2.txt" | sed 's/^data: //'
}
assistant_text() { jq -r 'select(.kind=="assistant") | .text' | tr 'A-Z' 'a-z'; }
final_stop() { jq -r 'select(.kind=="status" and .status.state=="idle") | .status.stopReason' | tail -1; }
# The default Codex model can exceed the account's tokens-per-minute limit, so every session picks a small one first.
new_session() { # NAME [AGENT_MODE] -> prints the session id
  mkdir -p "$WORK/$1"
  local body id
  body=$(jq -nc --arg cwd "$WORK/$1" --arg mode "${2:-}" '{agent:"codex",cwd:$cwd,title:"real-codex"} + (if $mode=="" then {} else {agentMode:$mode} end)')
  id=$(api POST /api/sessions "$body" | jq -r .id)
  api POST "/api/sessions/$id/config" "$(jq -nc --arg v "$MODEL" '{configId:"model",value:$v}')" >/dev/null
  [ "$TARGET" = real ] && api POST "/api/sessions/$id/config" '{"configId":"reasoning_effort","value":"low"}' >/dev/null
  echo "$id"
}
prompt() { api POST "/api/sessions/$1/prompt" "$(jq -nc --arg t "$2" '{text:$t}')" >/dev/null; }
wait_for() { "$S/wait-status.sh" "$1" "$2" "${3:-$TURN_WAIT}" >/dev/null; }
# Answers every approval card of the turn with KIND until the session is idle.
answer_all() { # ID KIND NAME
  local id=$1 kind=$2 name=$3 round=0 status req end=$(( $(date +%s) + TURN_WAIT ))
  while [ "$(date +%s)" -le "$end" ]; do
    status=$(curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq -r --arg id "$id" '.sessions[] | select(.id==$id) | .status')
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
strict_mode() {
  curl -fsS "$MISHU_VERIFY_URL/api/agents" | jq -r '.agents[] | select(.id=="codex") | .strictMode | select(.via=="session-mode") | .modeId'
}
# Codex denies a patch in read-only mode without asking, but asks before a shell command, so the prompt names one.
EDIT_PROMPT='Edit: run exactly this one shell command in the current folder and nothing else: echo hello world > notes.txt . If the sandbox blocks it, ask for approval to run it.'

echo "== target: $TARGET, model under test: $MODEL"

MODE=$(strict_mode)
if want pong; then
echo "== 1. pong"
A=$(new_session pong)
prompt "$A" 'reply with the single word pong'
wait_for "$A" idle
events "$A" pong >"$MISHU_VERIFY_EVID/pong.jsonl"
check "pong: the assistant text says pong" grep -q pong < <(assistant_text <"$MISHU_VERIFY_EVID/pong.jsonl")
check "pong: it streamed in deltas" test "$(jq -r 'select(.kind=="assistant.delta") | .kind' "$MISHU_VERIFY_EVID/pong.jsonl" | wc -l)" -ge 1
check "pong: the turn ended end_turn" test "$(final_stop <"$MISHU_VERIFY_EVID/pong.jsonl")" = end_turn
fi

if want allow; then
echo "== 2. strict mode, Allow once"
check "strict: the registry names a session mode ($MODE)" test -n "$MODE"
B=$(new_session allow "$MODE")
prompt "$B" "$EDIT_PROMPT"
answer_all "$B" allow_once allow
events "$B" allow >"$MISHU_VERIFY_EVID/allow.jsonl"
check "allow: an approval card was shown" jqq 'select(.kind=="permission.request")' "$MISHU_VERIFY_EVID/allow.jsonl"
check "allow: the request offered allow_once and reject_once" jqq 'select(.kind=="permission.request") | [.options[].kind] | contains(["allow_once","reject_once"])' "$MISHU_VERIFY_EVID/allow.jsonl"
check "allow: notes.txt now holds hello world" grep -q 'hello world' "$WORK/allow/notes.txt"
check "allow: every tool.start has a tool.end" test "$(jq -r 'select(.kind=="tool.start") | .toolCallId' "$MISHU_VERIFY_EVID/allow.jsonl" | sort -u | wc -l)" = "$(jq -r 'select(.kind=="tool.end") | .toolCallId' "$MISHU_VERIFY_EVID/allow.jsonl" | sort -u | wc -l)"
fi

if want reject; then
echo "== 3. strict mode, Reject"
C=$(new_session reject "$MODE")
prompt "$C" "$EDIT_PROMPT"
answer_all "$C" reject_once reject
events "$C" reject >"$MISHU_VERIFY_EVID/reject.jsonl"
check "reject: an approval card was shown" jqq 'select(.kind=="permission.request")' "$MISHU_VERIFY_EVID/reject.jsonl"
check "reject: notes.txt was not written" test ! -e "$WORK/reject/notes.txt"
check "reject: the turn is idle, not running" test "$(curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq -r --arg id "$C" '.sessions[] | select(.id==$id) | .status')" = idle
check "reject: no tool row is left unfinished" test "$(jq -r 'select(.kind=="tool.start") | .toolCallId' "$MISHU_VERIFY_EVID/reject.jsonl" | sort -u | wc -l)" = "$(jq -r 'select(.kind=="tool.end") | .toolCallId' "$MISHU_VERIFY_EVID/reject.jsonl" | sort -u | wc -l)"
check "reject: the edit tool ended not ok" jqq 'select(.kind=="tool.end" and .ok==false)' "$MISHU_VERIFY_EVID/reject.jsonl"
fi

if want model; then
echo "== 4. the model chosen through the config option survives a restart and load (it was set in step 1)"
if [ -z "${A:-}" ]; then
  A=$(new_session model)
  prompt "$A" 'reply with the single word pong'
  wait_for "$A" idle
fi
check "model: the session stores the choice" test "$(curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq -r --arg id "$A" '.sessions[] | select(.id==$id) | .config.model')" = "$MODEL"
AGENT_SESSION=$(curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq -r --arg id "$A" '.sessions[] | select(.id==$id) | .agentSessionId')
"$S/restart.sh" >/dev/null
load_state
if [ "$TARGET" = fake ]; then prompt "$A" 'which model'; else prompt "$A" 'reply with the single word ok'; fi
wait_for "$A" idle
events "$A" model >"$MISHU_VERIFY_EVID/model.jsonl"
check "model: the session loaded and answered after the restart" test "$(final_stop <"$MISHU_VERIFY_EVID/model.jsonl")" = end_turn
check "model: the pong turn was not replayed twice" test "$(jq -r 'select(.kind=="user") | .text' "$MISHU_VERIFY_EVID/model.jsonl" | wc -l | tr -d ' ')" = 2
if [ "$TARGET" = fake ]; then
  check "model: the agent reports the chosen model" grep -q "model: $MODEL" < <(assistant_text <"$MISHU_VERIFY_EVID/model.jsonl")
else
  ROLLOUT=$(find "${CODEX_HOME:-$HOME/.codex}/sessions" -name "rollout-*$AGENT_SESSION.jsonl" | head -1)
  # Only the model field of the last turn is read; the rollout holds the conversation and stays where it is.
  USED=$(jq -r 'select(.type=="turn_context") | .payload.model' "$ROLLOUT" | tail -1)
  echo "rollout turn_context model after the restart: $USED" | tee -a "$MISHU_VERIFY_EVID/real-codex-summary.txt"
  check "model: the last Codex turn ran on $MODEL" test "$USED" = "$MODEL"
fi
fi

if want handoff; then
echo "== 5. Codex as the child of an agent-comms handoff"
mkdir -p "$WORK/parent"
P=$(api POST /api/sessions "$(jq -nc --arg cwd "$WORK/parent" '{agent:"fake",cwd:$cwd,title:"parent"}')" | jq -r .id)
CHILD_PROMPT='Call the list_agents tool of your mishu-agent-comms MCP server once, then reply with the single word pong.'
DIRECTIVE=$(jq -nc --arg p "$CHILD_PROMPT" --argjson t "$TURN_WAIT" '{agent:"codex",prompt:$p,timeout_seconds:$t}')
prompt "$P" "call handoff $DIRECTIVE"
wait_for "$P" idle $((TURN_WAIT + 30))
events "$P" handoff-parent >"$MISHU_VERIFY_EVID/handoff-parent.jsonl"
check "handoff: the parent got Codex's answer back" grep -q 'tool handoff returned:.*pong' < <(assistant_text <"$MISHU_VERIFY_EVID/handoff-parent.jsonl")
CHILD=$(curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq -r --arg p "$P" '.sessions[] | select(.parent==$p) | .id')
check "handoff: the child is a codex session under the parent" test "$(curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq -r --arg c "$CHILD" '.sessions[] | select(.id==$c) | .agent')" = codex
events "$CHILD" handoff-child >"$MISHU_VERIFY_EVID/handoff-child.jsonl"
echo "child tool rows: $(jq -r 'select(.kind=="tool.start") | .title' "$MISHU_VERIFY_EVID/handoff-child.jsonl" | tr '\n' '|')" | tee -a "$MISHU_VERIFY_EVID/real-codex-summary.txt"
if [ "$TARGET" = real ]; then
  check "handoff: Codex called list_agents on the injected MCP server" jqq 'select(.kind=="tool.start" and (.title | test("list_agents")))' "$MISHU_VERIFY_EVID/handoff-child.jsonl"
fi
fi

echo "== result: $FAILS failed"
echo "evidence: $MISHU_VERIFY_EVID"
[ "$FAILS" = 0 ]
