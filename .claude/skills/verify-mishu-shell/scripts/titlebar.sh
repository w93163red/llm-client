#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need jq perl node osascript go
[ -x "$BIN" ] || (cd "$REPO" && npm run build:shell) || exit 1

TS=$(date +%Y%m%d-%H%M%S)
VERIFY_EVID=$EVIDENCE_ROOT/titlebar-$TS
SCRATCH=$STATE_DIR/titlebar-$TS
DATA=$SCRATCH/data
mkdir -p "$VERIFY_EVID" "$DATA" "$SCRATCH/home"
: >"$VERIFY_EVID/drive.log"

APP_PID=0
winlist() { perl -e 'alarm 15; exec @ARGV' osascript -l JavaScript "$SKILL_DIR/scripts/winlist.jxa" "$1"; }
gone() { ! alive "$1"; }

stop_all() {
  if [ "$APP_PID" != 0 ] && ps -o command= -p "$APP_PID" | grep -q 'Mishu.app/Contents/MacOS/Mishu'; then
    kill -TERM "$APP_PID"
    wait_until 10 gone "$APP_PID" || kill -9 "$APP_PID"
  fi
  rm -rf "$SCRATCH"
}
trap stop_all EXIT

WIN_H=$(sed -n 's/^[[:space:]]*mainWindowHeight[[:space:]]*=[[:space:]]*\([0-9]*\)$/\1/p' "$REPO/apps/shell/windowopts.go")
WIN_W=$(sed -n 's/^[[:space:]]*mainWindowWidth[[:space:]]*=[[:space:]]*\([0-9]*\)$/\1/p' "$REPO/apps/shell/windowopts.go")
check "titlebar: the configured main window size is read from windowopts.go ($WIN_W x $WIN_H)" test -n "$WIN_W" -a -n "$WIN_H"

check "titlebar: the Go test reads the configured Wails options (transparent bar, hidden title, full-size content, unified toolbar)" \
  bash -c "cd '$REPO/apps/shell' && go test -count=1 -run 'TestMainWindowHasNoTitleBarStrip|TestMainWindowKeepsItsSizeAndPage' . 2>&1 | grep -v '^ld:' | tee '$VERIFY_EVID/go-test.txt' | grep -q '^ok'"

open -n "$APP" --env HOME="$SCRATCH/home" --env MISHU_DEV_FAKE_AGENT=1 --env MISHU_DATA_DIR="$DATA" \
  --stdout "$VERIFY_EVID/shell.stdout" --stderr "$VERIFY_EVID/shell.stderr"
wait_until 20 test -s "$DATA/shell-state.json"
APP_PID=$(jq -r .pid "$DATA/shell-state.json" 2>/dev/null || echo 0)
check "titlebar: the app is up in window mode (a Foreground app)" bash -c "lsappinfo info -only applicationtype \"\$(lsappinfo find pid=$APP_PID)\" | grep -q Foreground"

main_window() { winlist "$APP_PID" | awk '$2 == 0 && $3 >= 480 && $4 >= 360 { found = 1 } END { exit !found }'; }
check "titlebar: the main window is on screen" wait_until 20 main_window
sleep 2
winlist "$APP_PID" >"$VERIFY_EVID/windows.txt"
read -r NUMBER WIDTH HEIGHT < <(awk '$2 == 0 && $3 >= 480 && $4 >= 360 { print $1, $3, $4; exit }' "$VERIFY_EVID/windows.txt")
echo "main window $NUMBER: ${WIDTH} x ${HEIGHT} points, configured ${WIN_W} x ${WIN_H}" | tee -a "$VERIFY_EVID/drive.log"

within_two() { [ "$(( $1 > $2 ? $1 - $2 : $2 - $1 ))" -le 2 ]; }
check "titlebar: the window frame is as tall as the configured content (${HEIGHT} within 2 of ${WIN_H}); a native title bar adds 28 to 31 points on top (851 measured on main)" within_two "${HEIGHT:-0}" "$WIN_H"
check "titlebar: the window frame is as wide as configured" within_two "${WIDTH:-0}" "$WIN_W"

echo "window number for screencapture: $NUMBER" >"$VERIFY_EVID/window-number.txt"
echo "evidence: $VERIFY_EVID"
echo "PASS $PASSES, FAIL $FAILS"
[ "$FAILS" = 0 ]
