#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq lsof ps perl node osascript pgrep
[ -x "$BIN" ] || (cd "$REPO" && npm run build:shell) || exit 1

BOUND_WAIT=${MISHU_VERIFY_DIALOG_WAIT:-85}
TS=$(date +%Y%m%d-%H%M%S)
VERIFY_EVID=$EVIDENCE_ROOT/dialog-$TS
SCRATCH=$STATE_DIR/dialog-$TS
DATA=$SCRATCH/data
mkdir -p "$VERIFY_EVID" "$DATA" "$SCRATCH/home"
: >"$VERIFY_EVID/drive.log"

HOLDER=0
APP_PID=0

winlist() { perl -e 'alarm 15; exec @ARGV' osascript -l JavaScript "$SKILL_DIR/scripts/winlist.jxa" "$1"; }

stop_all() {
  if [ "$APP_PID" != 0 ] && alive "$APP_PID" && ps -o command= -p "$APP_PID" | grep -q 'Mishu.app/Contents/MacOS/Mishu'; then
    kill -TERM "$APP_PID"
    wait_until 10 bash -c "! kill -0 $APP_PID" || kill -9 "$APP_PID"
  fi
  [ "$HOLDER" != 0 ] && kill "$HOLDER" 2>/dev/null
  wait "$HOLDER" 2>/dev/null
  rm -rf "$SCRATCH"
}
trap stop_all EXIT

node --no-warnings "$SKILL_DIR/scripts/hold-data-dir.ts" "$DATA" >"$SCRATCH/holder.out" 2>&1 &
HOLDER=$!
check "dialog: a helper holds the data dir (server.lock)" wait_until 10 grep -q '^held$' "$SCRATCH/holder.out"

open -n "$APP" --env HOME="$SCRATCH/home" --env MISHU_DEV_FAKE_AGENT=1 --env MISHU_DATA_DIR="$DATA" \
  --stdout "$VERIFY_EVID/shell.stdout" --stderr "$VERIFY_EVID/shell.stderr"
wait_until 20 test -s "$DATA/shell-state.json"
APP_PID=$(jq -r .pid "$DATA/shell-state.json" 2>/dev/null || echo 0)
check "dialog: the app is up in window mode (a Foreground app)" bash -c "lsappinfo info -only applicationtype \"\$(lsappinfo find pid=$APP_PID)\" | grep -q Foreground"

main_window() { winlist "$APP_PID" | awk '$2 == 0 && $3 >= 480 && $4 >= 360 { found = 1 } END { exit !found }'; }
check "dialog: the main window is on screen before the bound" wait_until 20 main_window
winlist "$APP_PID" >"$VERIFY_EVID/windows-before.txt"
check "dialog: the shell is waiting for the data dir, not running a server" bash -c "grep -q 'waiting for the previous server to release the data dir' '$DATA/shell.log' && [ \"\$(jq -r .serverPort '$DATA/shell-state.json')\" = 0 ]"

new_window() {
  winlist "$APP_PID" >"$VERIFY_EVID/windows-after.txt"
  awk 'NR == FNR { seen[$1] = 1; next } !($1 in seen) && $3 >= 200 && $3 <= 700 && $4 >= 100 && $4 <= 700 { print; found = 1 } END { exit !found }' \
    "$VERIFY_EVID/windows-before.txt" "$VERIFY_EVID/windows-after.txt" >"$VERIFY_EVID/windows-new.txt"
}
START=$SECONDS
wait_until "$BOUND_WAIT" new_window
FOUND=$?
echo "new window after $((SECONDS - START)) s: $(tr '\n' ' ' <"$VERIFY_EVID/windows-new.txt")" >>"$VERIFY_EVID/drive.log"
check "dialog: a new alert-sized window (200-700 x 100-700) appears for the shell pid" test "$FOUND" = 0
check "dialog: it appeared only after the shell logged that it gave up on the data dir" grep -q 'gave up waiting for the data dir' "$DATA/shell.log"
check "dialog: the main window is still listed (the dialog is a second window)" awk '$2 == 0 && $3 >= 480 && $4 >= 360 { found = 1 } END { exit !found }' "$VERIFY_EVID/windows-after.txt"
grep -E 'waiting for|gave up' "$DATA/shell.log" >"$VERIFY_EVID/shell-log-lines.txt"
cat "$VERIFY_EVID/shell-log-lines.txt"

kill -TERM "$APP_PID"
if wait_until 10 bash -c "! kill -0 $APP_PID"; then
  echo "app quit on SIGTERM" >>"$VERIFY_EVID/drive.log"
else
  echo "app ignored SIGTERM with the dialog up; killed" >>"$VERIFY_EVID/drive.log"
  kill -9 "$APP_PID"
fi
cp "$DATA/shell.log" "$VERIFY_EVID/shell.log"
check "dialog: the app is gone" bash -c "! kill -0 $APP_PID"
kill "$HOLDER" 2>/dev/null
wait "$HOLDER" 2>/dev/null
HOLDER=0
check "dialog: no process holds the helper's lock or the shell lock" bash -c "test -z \"\$(lsof -t '$DATA/server.lock' '$DATA/shell.lock' 2>/dev/null)\""

echo "evidence: $VERIFY_EVID"
echo "PASS $PASSES, FAIL $FAILS"
[ "$FAILS" = 0 ]
