#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq node shasum git
load_state

AGENT=${1:-}
case "$AGENT" in
  claude | codex | opencode | pi)
    guard=MISHU_REAL_$(tr '[:lower:]' '[:upper:]' <<<"$AGENT")
    [ "${!guard:-}" = 1 ] || { echo "refusing to start real $AGENT turns: set $guard=1 (this spends the user's $AGENT quota)" >&2; exit 2; }
    if [ "$AGENT" = pi ]; then
      [ "$MISHU_VERIFY_REAL_AGENTS" = 0 ] || { echo "Pi runs on a copy of the user's Pi config in the scratch HOME: launch without MISHU_VERIFY_REAL_AGENTS" >&2; exit 2; }
    else
      [ "$MISHU_VERIFY_REAL_AGENTS" = 1 ] || { echo "this server has a scratch HOME, so $AGENT has no login: run cleanup.sh and launch again with MISHU_VERIFY_REAL_AGENTS=1" >&2; exit 2; }
    fi ;;
  fake) ;;
  *) echo "usage: real-composer-files.sh claude|codex|opencode|pi|fake   (fake rehearses the script offline)" >&2; exit 2 ;;
esac

S=$SKILL_DIR/scripts
WAIT=${MISHU_REAL_TURN_SECONDS:-240}
OUT=$MISHU_VERIFY_EVID/real-composer-files-$AGENT.txt
FIX=$MISHU_VERIFY_SCRATCH/fixtures
WORK=$MISHU_VERIFY_SCRATCH/work/composer-$AGENT
PROMPT='Two files are attached to this message. Read both. Quote the line of mention.txt that has the word ZINNIA, and quote the sentence of the PDF that has the word MARIGOLD.'
init_checks "$OUT"

curl -fsS "$MISHU_VERIFY_URL/api/agents" | jq -e --arg a "$AGENT" '.agents[] | select(.id==$a and .installed)' >/dev/null || { echo "SKIP $AGENT is not installed" | tee -a "$OUT"; exit 0; }

if [ "$AGENT" = pi ]; then
  CONFIG_FROM=${MISHU_PI_CONFIG_FROM:-$(cd ~ && pwd -P)/.pi/agent}
  for file in models.json settings.json; do
    [ -f "$CONFIG_FROM/$file" ] || { echo "no $CONFIG_FROM/$file: set MISHU_PI_CONFIG_FROM to a Pi agent folder" >&2; exit 2; }
  done
  mkdir -p "$MISHU_VERIFY_SCRATCH/home/.pi/agent"
  cp "$CONFIG_FROM/models.json" "$CONFIG_FROM/settings.json" "$MISHU_VERIFY_SCRATCH/home/.pi/agent/"
  chmod 600 "$MISHU_VERIFY_SCRATCH/home/.pi/agent/models.json"
fi

mkdir -p "$FIX"
make_secret_pdf "$FIX/secret.pdf"
make_mention_repo "$WORK"
SHA=$(sha "$FIX/secret.pdf")
SIZE=$(wc -c <"$FIX/secret.pdf" | tr -d ' ')

REQUESTS=0
answer_all() {
  local id=$1 name=$2 round=0 status req end=$(( $(date +%s) + WAIT ))
  while [ "$(date +%s)" -le "$end" ]; do
    status=$(curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq -r --arg id "$id" '.sessions[] | select(.id==$id) | .status')
    case "$status" in
      idle | failed) return 0 ;;
      needs-permission)
        round=$((round + 1))
        events "$id" "$name-r$round" >"$MISHU_VERIFY_EVID/$name-r$round.jsonl"
        req=$(jq -r 'select(.kind=="permission.request") | .requestId' "$MISHU_VERIFY_EVID/$name-r$round.jsonl" | tail -1)
        jq -r --arg r "$req" 'select(.kind=="permission.request" and .requestId==$r) | "permission asked: \(.title) (tool call \(.toolCallId // "none"))"' "$MISHU_VERIFY_EVID/$name-r$round.jsonl" | tee -a "$OUT"
        api POST "/api/sessions/$id/permission" "$(jq -nc --arg r "$req" '{requestId:$r,kind:"allow_once"}')" >/dev/null
        REQUESTS=$((REQUESTS + 1)) ;;
    esac
    sleep 0.5
  done
  return 1
}

ID=$(new_session "$AGENT" "$WORK" real-composer-files)
check "the session was created" test -n "$ID" -a "$ID" != null
"$S/upload.sh" "$FIX/secret.pdf" application/pdf >/dev/null 2>&1
BODY=$(jq -nc --arg t "$PROMPT @mention.txt" --arg i "$SHA" '{text:$t,files:[{id:$i,name:"secret.pdf"}],mentions:["mention.txt"]}')
send_prompt "$ID" "$BODY"
check "the turn reached idle within ${WAIT}s" answer_all "$ID" "composer-$AGENT"
JSONL=$MISHU_VERIFY_EVID/composer-$AGENT.jsonl
events "$ID" "composer-$AGENT" >"$JSONL"
FINAL=$(jq -rs '[.[] | select(.kind=="assistant")] | last | .text // ""' "$JSONL")
{
  echo "permission requests answered allow_once: $REQUESTS"
  jq -r 'select(.kind=="tool.start") | "tool call: \(.title) kind=\(.toolKind) rawInput=\(.rawInput | tojson | .[0:300])"' "$JSONL"
  echo "final assistant text:"
  echo "$FINAL"
} | tee -a "$OUT"

check "the user event carries secret.pdf and the mention" jq -e 'select(.kind=="user") | .files[0].name=="secret.pdf" and .mentions==["mention.txt"]' "$JSONL"
check "the turn raised no error event" test "$(jq -r 'select(.kind=="error") | .message' "$JSONL" | wc -l | tr -d ' ')" = 0
check "the turn ended end_turn" test "$(jq -r 'select(.kind=="status" and .status.state=="idle") | .status.stopReason' "$JSONL" | tail -1)" = end_turn
if [ "$AGENT" = fake ]; then
  check "fake: the agent opened the PDF (name, bytes, sha256)" grep -qF "link secret.pdf $SIZE bytes sha256 $SHA" <<<"$FINAL"
  check "fake: the agent opened mention.txt and printed its first line" grep -qF 'first line: Mishu mention fixture' <<<"$FINAL"
  REQUESTS=0
  send_prompt "$ID" '{"text":"ask now wait"}'
  check "fake: a permission request is answered through the API and the turn ends" answer_all "$ID" "composer-fake-ask"
  check "fake: exactly one permission request was asked in the rehearsal" test "$REQUESTS" = 1
else
  check "the final answer quotes the ZINNIA line of mention.txt" grep -qF 'ZINNIA-9083' <<<"$FINAL"
  check "the final answer quotes the MARIGOLD sentence of the PDF" grep -qF 'MARIGOLD-4417' <<<"$FINAL"
fi

echo "== result: $FAILS failed"
echo "evidence: $MISHU_VERIFY_EVID"
[ "$FAILS" = 0 ]
