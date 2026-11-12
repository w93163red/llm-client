#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq lsof ps perl osascript
[ -x "$BIN" ] || (cd "$REPO" && npm run build:shell) || exit 1

begin_run hide-on-close
trap stop_app EXIT

start_app hide
check "hide-on-close: the main window is on screen" wait_until 20 main_window
winlist "$APP_PID" >"$VERIFY_EVID/windows-before.txt"
statusbar >"$VERIFY_EVID/statusbar-before.txt"
SERVER_PID=$(jq -r .serverPid "$DATA/shell-state.json")
SERVER_PORT=$(jq -r .serverPort "$DATA/shell-state.json")
check "hide-on-close: Node is up before the close" curl -fs "http://127.0.0.1:$SERVER_PORT/api/agents" -o /dev/null

# SIGUSR2 makes the shell emit the same WindowClosing event the red button does.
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
check "hide-on-close: the tray item is still in the bar" diff -q "$VERIFY_EVID/statusbar-before.txt" "$VERIFY_EVID/statusbar-after.txt"

quit_app
check "hide-on-close: SIGTERM still quits the hidden app" gone "$APP_PID"
check "hide-on-close: Node is gone with it" bash -c "! kill -0 $SERVER_PID"
cp "$DATA/shell.log" "$VERIFY_EVID/shell.log" 2>/dev/null || true

echo "evidence: $VERIFY_EVID"
echo "PASS $PASSES, FAIL $FAILS"
[ "$FAILS" = 0 ]
