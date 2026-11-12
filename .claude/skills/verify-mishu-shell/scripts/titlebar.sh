#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need jq perl node osascript go
[ -x "$BIN" ] || (cd "$REPO" && npm run build:shell) || exit 1

begin_run titlebar
trap stop_app EXIT

WIN_H=$(sed -n 's/^[[:space:]]*mainWindowHeight[[:space:]]*=[[:space:]]*\([0-9]*\)$/\1/p' "$REPO/apps/shell/windowopts.go")
WIN_W=$(sed -n 's/^[[:space:]]*mainWindowWidth[[:space:]]*=[[:space:]]*\([0-9]*\)$/\1/p' "$REPO/apps/shell/windowopts.go")
check "titlebar: the configured main window size is read from windowopts.go ($WIN_W x $WIN_H)" test -n "$WIN_W" -a -n "$WIN_H"

check "titlebar: the Go test reads the configured Wails options (transparent bar, hidden title, full-size content, unified toolbar)" \
  bash -c "cd '$REPO/apps/shell' && go test -count=1 -run 'TestMainWindowHasNoTitleBarStrip|TestMainWindowKeepsItsSizeAndPage' . 2>&1 | grep -v '^ld:' | tee '$VERIFY_EVID/go-test.txt' | grep -q '^ok'"

start_app titlebar
check "titlebar: the app is up in window mode (a Foreground app)" bash -c "lsappinfo info -only applicationtype \"\$(lsappinfo find pid=$APP_PID)\" | grep -q Foreground"
check "titlebar: the main window is on screen" wait_until 20 main_window
sleep 2
winlist "$APP_PID" >"$VERIFY_EVID/windows.txt"
read -r NUMBER WIDTH HEIGHT < <(awk '$2 == 0 && $3 >= 480 && $4 >= 360 { print $1, $3, $4; exit }' "$VERIFY_EVID/windows.txt")
echo "main window $NUMBER: ${WIDTH} x ${HEIGHT} points, configured ${WIN_W} x ${WIN_H}" | tee -a "$VERIFY_EVID/drive.log"

within_two() { [ "$(( $1 > $2 ? $1 - $2 : $2 - $1 ))" -le 2 ]; }
check "titlebar: the window frame is as tall as the configured content (${HEIGHT} within 2 of ${WIN_H}); a native title bar makes it taller" within_two "${HEIGHT:-0}" "$WIN_H"
check "titlebar: the window frame is as wide as configured" within_two "${WIDTH:-0}" "$WIN_W"

echo "window number for screencapture: $NUMBER" >"$VERIFY_EVID/window-number.txt"
echo "evidence: $VERIFY_EVID"
echo "PASS $PASSES, FAIL $FAILS"
[ "$FAILS" = 0 ]
