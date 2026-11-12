#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq node shasum
load_state

AGENT=${1:-}
TARGET=${MISHU_CODEX_TARGET:-real}
case "$AGENT" in
  codex) [ "$TARGET" = fake ] || [ "${MISHU_REAL_CODEX:-}" = 1 ] || { echo "refusing to start real Codex turns: set MISHU_REAL_CODEX=1 (this spends the user's Codex quota)" >&2; exit 2; } ;;
  claude) [ "${MISHU_REAL_CLAUDE:-}" = 1 ] || { echo "refusing to start real Claude turns: set MISHU_REAL_CLAUDE=1 (this spends the user's Claude quota)" >&2; exit 2; } ;;
  *) echo "usage: real-images.sh codex|claude" >&2; exit 2 ;;
esac

[ "$TARGET" = fake ] || [ "$MISHU_VERIFY_REAL_AGENTS" = 1 ] || { echo "this server has a scratch HOME, so the agents have no login: run cleanup.sh and launch again with MISHU_VERIFY_REAL_AGENTS=1" >&2; exit 2; }

S=$SKILL_DIR/scripts
WAIT=${MISHU_REAL_TURN_SECONDS:-240}
OUT=$MISHU_VERIFY_EVID/real-images-$AGENT.txt
FIX=$MISHU_VERIFY_SCRATCH/fixtures
WORK=$MISHU_VERIFY_SCRATCH/work/$AGENT
FAILS=0
ok() { echo "PASS $*" | tee -a "$OUT"; }
bad() { echo "FAIL $*" | tee -a "$OUT"; FAILS=$((FAILS + 1)); }
check() { local what=$1; shift; if "$@"; then ok "$what"; else bad "$what"; fi; }
api() { "$S/call.sh" "$@" 2>/dev/null; }
events() { "$S/sse.sh" "$1" "$2" 3 >/dev/null; grep '^data: {"seq"' "$MISHU_VERIFY_EVID/sse-$2.txt" | sed 's/^data: //'; }
load_session() { api POST "/api/sessions/$1/config" '{"configId":"mode","value":"default"}' >/dev/null; "$S/wait-status.sh" "$1" idle "$WAIT" >/dev/null; }
sha() { shasum -a 256 "$1" | cut -d' ' -f1; }

mkdir -p "$FIX" "$WORK"
node "$S/make-png.ts" 128 128 red-noise 0 0 "$FIX/red.png"
SHA=$(sha "$FIX/red.png")
SIZE=$(wc -c <"$FIX/red.png" | tr -d ' ')
curl -fsS "$MISHU_VERIFY_URL/api/agents" | jq -e --arg a "$AGENT" '.agents[] | select(.id==$a and .installed)' >/dev/null || { echo "$AGENT is not installed" >&2; exit 2; }

ID=$(api POST /api/sessions "$(jq -nc --arg a "$AGENT" --arg c "$WORK" '{agent:$a,cwd:$c,title:"real-images"}')" | jq -r .id)
CAPS=$(curl -fsS "$MISHU_VERIFY_URL/api/agents" | jq -c --arg a "$AGENT" '.agents[] | select(.id==$a) | .capabilities.promptCapabilities')
echo "capabilities.promptCapabilities of $AGENT: $CAPS" | tee -a "$OUT"
check "the adapter reports the image prompt capability" test "$(jq -r .image <<<"$CAPS")" = true

"$S/upload.sh" "$FIX/red.png" image/png >/dev/null 2>&1
api POST "/api/sessions/$ID/prompt" "$(jq -nc --arg s "$SHA" '{text:"This image is mostly one color. Name that color in one word.",images:[$s]}')" >/dev/null
"$S/wait-status.sh" "$ID" idle "$WAIT" >/dev/null
events "$ID" "real-$AGENT-send" >"$MISHU_VERIFY_EVID/real-$AGENT-send.jsonl"
SAID=$(jq -r 'select(.kind=="assistant") | .text' "$MISHU_VERIFY_EVID/real-$AGENT-send.jsonl" | tr '\n' ' ')
echo "$AGENT said it saw: $SAID" | tee -a "$OUT"
check "the turn raised no error event" test "$(jq -r 'select(.kind=="error") | .message' "$MISHU_VERIFY_EVID/real-$AGENT-send.jsonl" | wc -l | tr -d ' ')" = 0
check "the turn ended end_turn" test "$(jq -r 'select(.kind=="status" and .status.state=="idle") | .status.stopReason' "$MISHU_VERIFY_EVID/real-$AGENT-send.jsonl" | tail -1)" = end_turn
if [ "$AGENT" = codex ] && [ "$TARGET" = fake ]; then
  check "the fake codex profile reports the exact image" test "$SAID" = "saw 1 image: image/png $SIZE bytes sha256 $SHA "
else
  check "the agent names the color red" grep -qiw red <<<"$SAID"
fi
check "the user event holds a reference and no data: URL" test "$(jq -c 'select(.kind=="user") | .images[0].id' "$MISHU_VERIFY_EVID/real-$AGENT-send.jsonl")" = "\"$SHA\""

BEFORE=$(wc -c <"$MISHU_VERIFY_DATA/sessions/$ID.events.jsonl" | tr -d ' ')
"$S/restart.sh" >/dev/null
load_state
load_session "$ID"
events "$ID" "real-$AGENT-reload" >"$MISHU_VERIFY_EVID/real-$AGENT-reload.jsonl"
AFTER=$(wc -c <"$MISHU_VERIFY_DATA/sessions/$ID.events.jsonl" | tr -d ' ')
echo "event log: $BEFORE bytes before the reload, $AFTER after (the image is $SIZE bytes, $((SIZE * 4 / 3)) as base64; the growth is what the load added, mostly the adapter's command lists)" | tee -a "$OUT"
check "after session/load the event log holds no data: URL" test "$(grep -c 'data:image' "$MISHU_VERIFY_DATA/sessions/$ID.events.jsonl")" = 0
PIXELS=$(base64 <"$FIX/red.png" | tr -d '\n' | cut -c200-260)
check "after session/load the log holds none of the image's base64" test "$(grep -c -F "$PIXELS" "$MISHU_VERIFY_DATA/sessions/$ID.events.jsonl")" = 0
check "after session/load there is still one user event with the image" test "$(jq -r 'select(.kind=="user" and (.images | length) > 0) | .id' "$MISHU_VERIFY_EVID/real-$AGENT-reload.jsonl" | wc -l | tr -d ' ')" = 1

echo "== replay of an image the transcript lacks: stop the server, drop the user events from the log and the image file, start it, load"
LOG=$MISHU_VERIFY_DATA/sessions/$ID.events.jsonl
stop_tree "$MISHU_VERIFY_PID" >/dev/null
jq -c 'select(.kind != "user")' "$LOG" >"$LOG.stripped" && mv "$LOG.stripped" "$LOG"
rm -f "$MISHU_VERIFY_DATA/attachments/$SHA".*
"$S/restart.sh" >/dev/null
load_state
load_session "$ID"
events "$ID" "real-$AGENT-mapped" >"$MISHU_VERIFY_EVID/real-$AGENT-mapped.jsonl"
check "replay: the image came back from the agent's history as a stored image with its original sha256" test "$(jq -r 'select(.kind=="user") | .images[]? | .id' "$MISHU_VERIFY_EVID/real-$AGENT-mapped.jsonl" | head -1)" = "$SHA"
check "replay: the file was written back under its hash" test -f "$MISHU_VERIFY_DATA/attachments/$SHA.png"
check "replay: the user text has no data: URL" test "$(jq -r 'select(.kind=="user") | .text' "$MISHU_VERIFY_EVID/real-$AGENT-mapped.jsonl" | grep -c 'data:')" = 0
check "replay: the event log holds no data: URL" test "$(grep -c 'data:image' "$LOG")" = 0

echo "== result: $FAILS failed"
echo "evidence: $MISHU_VERIFY_EVID"
[ "$FAILS" = 0 ]
