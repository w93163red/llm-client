#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq lsof ps perl osascript
[ -x "$BIN" ] || (cd "$REPO" && npm run build:shell) || exit 1

begin_run hide-on-close
trap stop_app EXIT

mishu_pids() { pgrep -f 'Mishu.app/Contents/MacOS/Mishu' | sort; }
PIDS_BEFORE=$(mishu_pids)
statusbar >"$VERIFY_EVID/statusbar-before.txt"
start_app hide
check "hide-on-close: the main window is on screen" wait_until 20 main_window
check "hide-on-close: the window frame has settled" wait_until 15 frame_settled
winlist "$APP_PID" >"$VERIFY_EVID/windows-before.txt"
MAIN_NUMBER=$(awk '$2 == 0 && $3 >= 480 && $4 >= 360 { print $1; exit }' "$VERIFY_EVID/windows-before.txt")
new_item() { new_status_items >"$VERIFY_EVID/statusbar-new.txt"; }
check "hide-on-close: the tray item is in the bar before the close" wait_until 20 new_item
ITEM=$(awk 'NR == 1 { print $1 }' "$VERIFY_EVID/statusbar-new.txt")
SERVER_PID=$(jq -r .serverPid "$DATA/shell-state.json")
SERVER_PORT=$(jq -r .serverPort "$DATA/shell-state.json")
check "hide-on-close: Node is up before the close" curl -fs "http://127.0.0.1:$SERVER_PORT/api/agents" -o /dev/null

kill -USR2 "$APP_PID"
window_hidden() { ! main_window; }
check "hide-on-close: the main window leaves the on-screen list" wait_until 10 window_hidden
winlist "$APP_PID" >"$VERIFY_EVID/windows-after.txt"
check "hide-on-close: no other window of the app took its place" bash -c "! grep -q . '$VERIFY_EVID/windows-after.txt'"
check "hide-on-close: the shell process is still alive" alive "$APP_PID"
check "hide-on-close: it is still a Foreground app" bash -c "lsappinfo info -only applicationtype \"\$(lsappinfo find pid=$APP_PID)\" | grep -q Foreground"
check "hide-on-close: Node is still the same process" bash -c "[ \"\$(jq -r .serverPid '$DATA/shell-state.json')\" = $SERVER_PID ] && kill -0 $SERVER_PID"
check "hide-on-close: Node still answers on its port" curl -fs "http://127.0.0.1:$SERVER_PORT/api/agents" -o /dev/null
check "hide-on-close: the shell still holds shell.lock" bash -c "lsof -t '$DATA/shell.lock' | grep -qx $APP_PID"
statusbar >"$VERIFY_EVID/statusbar-after.txt"
check "hide-on-close: the tray item is still in the bar" awk -v n="$ITEM" '$1 == n { found = 1 } END { exit !found }' "$VERIFY_EVID/statusbar-after.txt"

# Opening the bundle again sends the running app a reopen event, as a Dock click does.
open "$APP"
check "hide-on-close: reopening the app brings the main window back" wait_until 10 main_window
winlist "$APP_PID" >"$VERIFY_EVID/windows-reopened.txt"
check "hide-on-close: it is the same window (number $MAIN_NUMBER), shown again, not a new one" awk -v n="$MAIN_NUMBER" '$1 == n && $2 == 0 { found = 1 } END { exit !found }' "$VERIFY_EVID/windows-reopened.txt"
check "hide-on-close: reopening started no second Mishu process" bash -c "[ -z \"\$(pgrep -f 'Mishu.app/Contents/MacOS/Mishu' | grep -vx -e $APP_PID $(printf -- '-e %s ' $PIDS_BEFORE))\" ]"

quit_app
check "hide-on-close: SIGTERM still quits the hidden app" gone "$APP_PID"
check "hide-on-close: Node is gone with it" bash -c "! kill -0 $SERVER_PID"
cp "$DATA/shell.log" "$VERIFY_EVID/shell.log" 2>/dev/null || true

stop_app

# A real user can close the window while the first page is still the "Starting Mishu" page, which reloads itself every second until Node answers.
# Node is held back here so the close always lands before it does, and a later page load must not show the window again.
REAL_NODE=$(command -v node)
start_app early --env MISHU_NODE="$SKILL_DIR/scripts/slow-node.sh" --env MISHU_VERIFY_REAL_NODE="$REAL_NODE" --env MISHU_VERIFY_NODE_DELAY=4
check "hide-on-close, early: the first page loaded and the window is shown" wait_until 20 at_least page_loads shown=true 1
kill -USR2 "$APP_PID"
check "hide-on-close, early: the main window leaves the on-screen list" wait_until 10 window_hidden
check "hide-on-close, early: a page loads while the window is closed and does not show it" wait_until 20 at_least page_loads shown=false 1
node_ready() { grep -q 'msg="server ready"' "$DATA/shell.log"; }
check "hide-on-close, early: Node comes up" wait_until 30 node_ready
check "hide-on-close, early: the app page itself loads after Node is up, still with the window closed" wait_until 20 app_page_loaded_closed
check "hide-on-close, early: the window is still hidden after every load" window_hidden
check "hide-on-close, early: no load showed it (shown=true was logged once, before the close)" test "$(page_loads shown=true)" = 1
cp "$DATA/shell.log" "$VERIFY_EVID/shell-early.log"

echo "evidence: $VERIFY_EVID"
echo "PASS $PASSES, FAIL $FAILS"
[ "$FAILS" = 0 ]
