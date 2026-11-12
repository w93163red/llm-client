#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq lsof ps perl osascript
ensure_app_built || exit 1

begin_run folder-dialog
trap stop_app EXIT

panel_window() {
  winlist "$APP_PID" >"$VERIFY_EVID/$1-after.txt"
  awk 'NR == FNR { seen[$1] = 1; next } !($1 in seen) && $3 >= 200 && $3 <= 1100 && $4 >= 100 && $4 <= 900 { print; found = 1 } END { exit !found }' \
    "$VERIFY_EVID/$1-before.txt" "$VERIFY_EVID/$1-after.txt" >"$VERIFY_EVID/$1-new.txt"
}

browse_logged() { grep -q 'msg="folder chooser opened"' "$DATA/shell.log"; }
page_is_the_app() { ask_report && [ "$(report_field shell)" = macos ] && [ -n "$(report_field sidebarPadLeft)" ]; }

start_app panel --env MISHU_VERIFY_HOOKS=1
check "folder-dialog: the main window is on screen" wait_until 20 main_window
check "folder-dialog: the shell's Node server is up" wait_until 30 server_up
check "folder-dialog: WKWebView loaded the app page and reports through the bridge" wait_until 30 page_is_the_app
winlist "$APP_PID" >"$VERIFY_EVID/panel-before.txt"
check "folder-dialog: before the click no chooser was opened" bash -c "! grep -q 'folder chooser opened' '$DATA/shell.log'"

poke browse
check "folder-dialog: clicking Browse in the page reaches the shell's route (shell.log: folder chooser opened)" wait_until 15 browse_logged
check "folder-dialog: a new window of 200-1100 x 100-900 appears for the shell pid, the native open panel" wait_until 15 panel_window panel
echo "new window (number layer width height x y): $(tr '\n' ' ' <"$VERIFY_EVID/panel-new.txt")" >>"$VERIFY_EVID/drive.log"
check "folder-dialog: the main window is still listed behind it" awk '$2 == 0 && $3 >= 480 && $4 >= 360 { found = 1 } END { exit !found }' "$VERIFY_EVID/panel-after.txt"
check "folder-dialog: the app is still alive" alive "$APP_PID"
check "folder-dialog: the chooser has not closed (no choice made, the panel waits for the user)" bash -c "! grep -q 'folder chooser closed' '$DATA/shell.log'"
cp "$DATA/shell.log" "$VERIFY_EVID/shell.log" 2>/dev/null || true

quit_app
check "folder-dialog: SIGTERM ends the app with the panel open" gone "$APP_PID"
cp "$DATA/shell.log" "$VERIFY_EVID/shell.log" 2>/dev/null || true

echo "evidence: $VERIFY_EVID"
echo "PASS $PASSES, FAIL $FAILS"
[ "$FAILS" = 0 ]
