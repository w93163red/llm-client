#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq lsof pgrep node
load_state

S=$SKILL_DIR/scripts
SUMMARY=$MISHU_VERIFY_EVID/terminals-summary.txt
WS_URL=ws://${MISHU_VERIFY_URL#http://}
FAILS=0
ok() { echo "PASS $*" | tee -a "$SUMMARY"; }
bad() { echo "FAIL $*" | tee -a "$SUMMARY"; FAILS=$((FAILS + 1)); }
check() { local what=$1; shift; if "$@" >/dev/null; then ok "$what"; else bad "$what"; fi; }
api() { "$S/call.sh" "$@" 2>/dev/null; }
alive() { kill -0 "$1" 2>/dev/null; }
gone() { local pid=$1 _; for _ in $(seq 1 50); do alive "$pid" || return 0; sleep 0.1; done; return 1; }
upgrade_status() {
  curl -s -o /dev/null -m 2 -w '%{http_code}' -H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Version: 13' \
    -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==' "$@"
}
ticket() { api POST "/api/terminals/$1/ticket" | jq -r .ticket; }
ws() { local name=$1 tid=$2 query=$3; shift 3; node "$S/terminal-ws.ts" "$WS_URL/api/terminals/$tid/connect?ticket=$(ticket "$tid")$query" "$name" "$@"; }

WORK=$MISHU_VERIFY_SCRATCH/work/terminals
mkdir -p "$WORK"
WORK=$(cd "$WORK" && pwd -P)
new_session() { api POST /api/sessions "$(jq -nc --arg cwd "$WORK" '{agent:"fake",cwd:$cwd,title:"terminals"}')" | jq -r .id; }
new_terminal() { api POST "/api/sessions/$1/terminals" '{"cols":90,"rows":20}'; }

SID=$(new_session)
TERM_JSON=$(new_terminal "$SID")
TID=$(jq -r .id <<<"$TERM_JSON")
PID=$(jq -r .pid <<<"$TERM_JSON")
check "create answers with the session folder, the size and a live pid" \
  jq -e --arg cwd "$WORK" '.cwd==$cwd and .cols==90 and .rows==20 and .cursor==0 and (.exit|not)' <<<"$TERM_JSON"
check "the shell pid $PID is alive" alive "$PID"
check "list shows the terminal under its session" jq -e --arg id "$TID" '.terminals|map(.id)==[$id]' < <(api GET "/api/sessions/$SID/terminals")

FIRST=$(ws marker "$TID" "" --send 'echo "MARK-$((20+22)) CWD=$PWD"' --expect "MARK-42 CWD=$WORK")
check "a marker typed over the socket comes back, from the session folder" jq -e '.matched==true' <<<"$FIRST"
END=$(jq -r .endCursor <<<"$FIRST")

REPLAY=$(ws replay "$TID" "" --expect "MARK-42 CWD=$WORK")
check "a new connection with no cursor replays the marker from byte 0" jq -e '.matched==true and .synced.from==0' <<<"$REPLAY"

TAIL=$(ws tail "$TID" "&cursor=$END" --send 'echo "AFTER-$((1+2))"' --expect 'AFTER-3')
check "a connection that sends its cursor gets only the new output" jq -e --argjson end "$END" '.matched==true and .synced.from==$end' <<<"$TAIL"
check "that tail does not contain the earlier marker" bash -c "! grep -q 'MARK-42' '$MISHU_VERIFY_EVID/ws-tail.txt'"

RESIZE=$(ws resize "$TID" "" --resize 120x33 --send 'stty size' --expect '33 120')
check "a resize frame changes the pty, and stty size says so" jq -e '.matched==true' <<<"$RESIZE"
check "the terminal list shows the new size" jq -e '.terminals[0]|.cols==120 and .rows==33' < <(api GET "/api/sessions/$SID/terminals")

used=$(ticket "$TID")
node "$S/terminal-ws.ts" "$WS_URL/api/terminals/$TID/connect?ticket=$used" used-once --seconds 1 >/dev/null 2>&1
check "a used ticket is refused (401)" test "$(upgrade_status "$MISHU_VERIFY_URL/api/terminals/$TID/connect?ticket=$used")" = 401
check "a missing ticket is refused (401)" test "$(upgrade_status "$MISHU_VERIFY_URL/api/terminals/$TID/connect")" = 401
check "a foreign Origin is refused (403)" test "$(upgrade_status -H 'Origin: https://evil.example' "$MISHU_VERIFY_URL/api/terminals/$TID/connect?ticket=$(ticket "$TID")")" = 403
check "a rebinding Host is refused (403)" test "$(upgrade_status -H 'Host: rebind.example' "$MISHU_VERIFY_URL/api/terminals/$TID/connect?ticket=$(ticket "$TID")")" = 403
check "a foreign Origin is refused over plain HTTP too (403)" test "$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Origin: https://evil.example' "$MISHU_VERIFY_URL/api/terminals/$TID/ticket")" = 403

node "$S/terminal-ws.ts" "$WS_URL/api/terminals/$TID/connect?ticket=$(ticket "$TID")" sleeper --send 'sleep 4747' --seconds 2 >/dev/null 2>&1
check "a command is running in the shell before the terminal is closed" pgrep -f 'sleep 4747' >/dev/null
api DELETE "/api/terminals/$TID" >/dev/null
check "DELETE of a terminal kills the shell (pid $PID)" gone "$PID"
check "and the command running in it" bash -c "! pgrep -f 'sleep 4747' >/dev/null"
check "the terminal is no longer listed" jq -e '.terminals==[]' < <(api GET "/api/sessions/$SID/terminals")

BID=$(new_session)
B_JSON=$(new_terminal "$BID")
B_PID=$(jq -r .pid <<<"$B_JSON")
api DELETE "/api/sessions/$BID" >/dev/null
check "DELETE of a session kills its shell (pid $B_PID)" gone "$B_PID"
check "and removes the session and its files" bash -c "! test -e '$MISHU_VERIFY_DATA/sessions/$BID.json' && ! curl -fsS '$MISHU_VERIFY_URL/api/sessions' | jq -e --arg id '$BID' '.sessions|map(.id)|index(\$id)' >/dev/null"

TOOL_SID=$(new_session)
api POST "/api/sessions/$TOOL_SID/prompt" '{"text":"termout"}' >/dev/null
"$S/wait-status.sh" "$TOOL_SID" idle 15 >/dev/null
"$S/sse.sh" "$TOOL_SID" termout 2 >/dev/null
EVENTS=$(grep '^data: {"seq"' "$MISHU_VERIFY_EVID/sse-termout.txt" | sed 's/^data: //')
check "the display terminal of a tool call arrives as terminal chunks and an exit status" \
  jq -es '[.[]|select(.kind=="tool.update" and .terminal!=null)|.terminal]|(map(.data//"")|join("")|contains("TERMINAL-MARKER")) and (map(.exit.code?)|index(0)!=null)' <<<"$EVENTS"
check "the tool.end preview holds the output without ANSI codes" jq -es '[.[]|select(.kind=="tool.end")|.output]|map(contains("TERMINAL-MARKER first"))|any' <<<"$EVENTS"

C_JSON=$(new_terminal "$SID")
C_PID=$(jq -r .pid <<<"$C_JSON")
C_ID=$(jq -r .id <<<"$C_JSON")
node "$S/terminal-ws.ts" "$WS_URL/api/terminals/$C_ID/connect?ticket=$(ticket "$C_ID")" holdout --send 'trap "" HUP; sleep 5151' --seconds 2 >/dev/null 2>&1
HOLD_PID=
for _ in $(seq 1 50); do
  HOLD_PID=$(pgrep -f 'sleep 5151' | head -1)
  [ -n "$HOLD_PID" ] && break
  sleep 0.1
done
check "a command that ignores SIGHUP is running in a shell for the shutdown check" test -n "$HOLD_PID"
D_PID=$(jq -r .pid < <(new_terminal "$TOOL_SID"))
SERVER_PID=$(lsof -nP -iTCP:"$MISHU_VERIFY_PORT" -sTCP:LISTEN -t | head -1)
kill -TERM "$SERVER_PID"
check "SIGTERM on the server kills every shell, and a command that ignores SIGHUP (pids $C_PID $D_PID ${HOLD_PID:-none})" bash -c "$(declare -f gone alive); gone $C_PID && gone $D_PID && gone ${HOLD_PID:-0}"
[ -n "$HOLD_PID" ] && kill -KILL "$HOLD_PID" 2>/dev/null
for _ in $(seq 1 50); do lsof -nP -iTCP:"$MISHU_VERIFY_PORT" -sTCP:LISTEN >/dev/null 2>&1 || break; sleep 0.1; done
"$S/restart.sh" >/dev/null
. "$STATE_DIR/current.env"

E_SID=$(new_session)
E_PID=$(jq -r .pid < <(new_terminal "$E_SID"))
SERVER_PID=$(lsof -nP -iTCP:"$MISHU_VERIFY_PORT" -sTCP:LISTEN -t | head -1)
kill -KILL "$SERVER_PID"
check "SIGKILL on the server still ends the shell (pid $E_PID)" gone "$E_PID"
"$S/restart.sh" >/dev/null

echo "failures: $FAILS" | tee -a "$SUMMARY"
[ "$FAILS" = 0 ]
