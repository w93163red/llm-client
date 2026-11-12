#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq lsof
load_state

if [ "${1:-}" = damage ]; then
  file=$MISHU_VERIFY_DATA/sessions/$2.events.jsonl
  awk -v n="$3" 'NR == n { print "{\"seq\":" NR ",\"ts\":\"2026-11"; next } { print }' "$file" >"$file.damaged" && mv "$file.damaged" "$file"
  exit
fi

S=$SKILL_DIR/scripts
SUMMARY=$MISHU_VERIFY_EVID/corrupt-line-summary.txt
FAILS=0
ok() { echo "PASS $*" | tee -a "$SUMMARY"; }
bad() { echo "FAIL $*" | tee -a "$SUMMARY"; FAILS=$((FAILS + 1)); }
check() { local what=$1; shift; if "$@" >/dev/null; then ok "$what"; else bad "$what"; fi; }
api() { "$S/call.sh" "$@" 2>/dev/null; }
events() {
  "$S/sse.sh" "$1" "$2" "${3:-2}" "${4:-}" >/dev/null
  grep '^data: {"seq"' "$MISHU_VERIFY_EVID/sse-$2.txt" | sed 's/^data: //'
}

ID=$(api POST /api/sessions '{"agent":"fake","cwd":"/tmp","title":"corrupt-line"}' | jq -r .id)
for _ in 1 2; do
  api POST "/api/sessions/$ID/prompt" '{"text":"pong"}' >/dev/null
  "$S/wait-status.sh" "$ID" idle 15 >/dev/null
done
FILE=$MISHU_VERIFY_DATA/sessions/$ID.events.jsonl
TOTAL=$(wc -l <"$FILE" | tr -d ' ')
LINE=3
check "the session has events on both sides of line $LINE ($TOTAL lines)" test "$TOTAL" -gt $((LINE + 1))
events "$ID" before >"$MISHU_VERIFY_EVID/events-before.jsonl"
cp "$FILE" "$MISHU_VERIFY_EVID/events-file-before.jsonl"

"$S/restart.sh" "$0" damage "$ID" "$LINE" >/dev/null
. "$STATE_DIR/current.env"
LOG=$(ls "$MISHU_VERIFY_EVID"/server-*.log | sort -V | tail -1)

check "the session is listed after the restart" \
  jq -e --arg id "$ID" '.sessions[] | select(.id == $id) | .status == "closed"' < <(api GET /api/sessions)
events "$ID" after >"$MISHU_VERIFY_EVID/events-after.jsonl"
check "the API serves the same number of events" test "$(wc -l <"$MISHU_VERIFY_EVID/events-after.jsonl" | tr -d ' ')" = "$TOTAL"
check "the seq numbers are still 1..$TOTAL" test "$(jq -s -c '[.[].seq]' <"$MISHU_VERIFY_EVID/events-after.jsonl")" = "$(jq -n -c "[range(1; $TOTAL + 1)]")"
check "line $LINE is now an app error marker with the same seq" \
  jq -e -s --argjson n "$LINE" '.[$n - 1] | .seq == $n and .kind == "error" and .source == "app" and (.message | startswith("Line \($n) of this conversation"))' <"$MISHU_VERIFY_EVID/events-after.jsonl"
check "every other event is unchanged" \
  test "$(jq -c -s --argjson n "$LINE" 'del(.[$n - 1])' <"$MISHU_VERIFY_EVID/events-after.jsonl")" = "$(jq -c -s --argjson n "$LINE" 'del(.[$n - 1])' <"$MISHU_VERIFY_EVID/events-before.jsonl")"
CURSOR_EPOCH=$(grep '^id: ' "$MISHU_VERIFY_EVID/sse-after.txt" | tail -1 | cut -c5- | cut -d. -f1)
events "$ID" resume 2 "$CURSOR_EPOCH.$((LINE - 1))" >"$MISHU_VERIFY_EVID/events-resume.jsonl"
check "SSE resume from seq $((LINE - 1)) delivers the marker and everything after it" \
  test "$(jq -s -c '[.[].seq]' <"$MISHU_VERIFY_EVID/events-resume.jsonl")" = "$(jq -n -c "[range($LINE; $TOTAL + 1)]")"
check "the original file is saved with the damaged line in it" \
  grep -q '^{"seq":'"$LINE"',"ts":"2026-11$' "$FILE".corrupt-*
check "the server reported the repair once" test "$(grep -c "^repaired .*events.jsonl: line $LINE could not be read" "$LOG")" = 1
check "no session was skipped" test "$(grep -c '^skipped' "$LOG")" = 0
cp "$FILE".corrupt-* "$MISHU_VERIFY_EVID/"

api POST "/api/sessions/$ID/prompt" '{"text":"pong"}' >/dev/null
"$S/wait-status.sh" "$ID" idle 15 >/dev/null
check "a new turn appends from seq $((TOTAL + 1))" test "$(events "$ID" later | jq -s '.[$n].seq' --argjson n "$TOTAL")" = "$((TOTAL + 1))"

echo "evidence: $MISHU_VERIFY_EVID ($FAILS failed)"
[ "$FAILS" = 0 ]
