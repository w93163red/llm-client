#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq lsof
load_state

S=$SKILL_DIR/scripts
[ "${MISHU_DEV_FAKE_CODEX:-}" = 1 ] || curl -fsS "$MISHU_VERIFY_URL/api/agents" | jq -e '.agents[] | select(.id=="codex") | .env.MISHU_FAKE_PROFILE=="codex"' >/dev/null \
  || { echo "launch with MISHU_DEV_FAKE_CODEX=1: this script needs the fake Codex profile" >&2; exit 2; }
FAILS=0
SUMMARY=$MISHU_VERIFY_EVID/codex-failure-summary.txt
ok() { echo "PASS $*" | tee -a "$SUMMARY"; }
bad() { echo "FAIL $*" | tee -a "$SUMMARY"; FAILS=$((FAILS + 1)); }
check() { local what=$1; shift; if "$@"; then ok "$what"; else bad "$what"; fi; }
api() { "$S/call.sh" "$@" 2>/dev/null; }
events() { "$S/sse.sh" "$1" "$2" 2 >/dev/null; grep '^data: {"seq"' "$MISHU_VERIFY_EVID/sse-$2.txt" | sed 's/^data: //'; }
shape() { jq -c 'select(.kind=="error" or .kind=="assistant") | [.kind, .message, .text, .messageId, .notices, .retry]' "$1"; }
LIMIT='Limit 10000, Requested 18451'

echo "== 1. a tokens-per-minute failure with the transport warning"
ID=$(api POST /api/sessions "$(jq -nc '{agent:"codex",cwd:"/tmp",title:"codex-failure"}')" | jq -r .id)
api POST "/api/sessions/$ID/prompt" '{"text":"ratelimit"}' >/dev/null
"$S/wait-status.sh" "$ID" idle 20 >/dev/null
events "$ID" before >"$MISHU_VERIFY_EVID/events-before.jsonl"
check "one error event" test "$(jq -s '[.[] | select(.kind=="error")] | length' "$MISHU_VERIFY_EVID/events-before.jsonl")" = 1
check "it holds the limit text once" test "$(jq -rs '[.[] | select(.kind=="error")][0].message' "$MISHU_VERIFY_EVID/events-before.jsonl" | grep -o "$LIMIT" | wc -l | tr -d ' ')" = 1
check "it names the assistant message it quotes" test "$(jq -rs '[.[] | select(.kind=="error")][0].messageId' "$MISHU_VERIFY_EVID/events-before.jsonl")" = message-1
check "the transport warning is a separate notice" test "$(jq -cs '[.[] | select(.kind=="error")][0].notices' "$MISHU_VERIFY_EVID/events-before.jsonl")" = '["Falling back from WebSockets to HTTPS transport."]'
check "the error does not carry the warning" test "$(jq -rs '[.[] | select(.kind=="error")][0].message' "$MISHU_VERIFY_EVID/events-before.jsonl" | grep -c 'Falling back')" = 0
check "it offers to pick another model" test "$(jq -cs '[.[] | select(.kind=="error")][0].retry' "$MISHU_VERIFY_EVID/events-before.jsonl")" = '{"action":"pick-model"}'
check "the agent's own text stays in the transcript as one assistant event" test "$(jq -s '[.[] | select(.kind=="assistant")] | length' "$MISHU_VERIFY_EVID/events-before.jsonl")" = 1
check "the turn ended end_turn, not failed" test "$(jq -rs '[.[] | select(.kind=="status" and .status.state=="idle")] | last | .status.stopReason' "$MISHU_VERIFY_EVID/events-before.jsonl")" = end_turn

echo "== 2. the same events after a restart"
"$S/restart.sh" >/dev/null
load_state
events "$ID" after >"$MISHU_VERIFY_EVID/events-after.jsonl"
check "the stored events replay unchanged" diff <(shape "$MISHU_VERIFY_EVID/events-before.jsonl") <(shape "$MISHU_VERIFY_EVID/events-after.jsonl")

echo "== 3. a failure with no text is still one error"
SILENT=$(api POST /api/sessions "$(jq -nc '{agent:"codex",cwd:"/tmp",title:"codex-silent"}')" | jq -r .id)
api POST "/api/sessions/$SILENT/prompt" '{"text":"silenterr"}' >/dev/null
"$S/wait-status.sh" "$SILENT" idle 20 >/dev/null
check "one error that says the agent reported a system error" test "$(events "$SILENT" silent | jq -c 'select(.kind=="error") | .message' | tr '\n' '|')" = '"The agent reported a system error."|'

echo "$FAILS failed"
[ "$FAILS" = 0 ]
