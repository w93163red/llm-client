#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq lsof ps perl osascript
[ -x "$BIN" ] || (cd "$REPO" && npm run build:shell) || exit 1

begin_run quit-dialog
trap stop_app EXIT

alert_window() {
  winlist "$APP_PID" >"$VERIFY_EVID/$1-after.txt"
  awk 'NR == FNR { seen[$1] = 1; next } !($1 in seen) && $3 >= 200 && $3 <= 700 && $4 >= 100 && $4 <= 700 { print; found = 1 } END { exit !found }' \
    "$VERIFY_EVID/$1-before.txt" "$VERIFY_EVID/$1-after.txt" >"$VERIFY_EVID/$1-new.txt"
}

# SIGUSR1 asks the shell to quit the way Cmd+Q does, through ShouldQuit.
start_app idle
check "quit-dialog: idle: the main window is on screen" wait_until 20 main_window
kill -USR1 "$APP_PID"
check "quit-dialog: idle: with no running session the app quits at once, no dialog" wait_until 10 gone "$APP_PID"
stop_app

# A session that stays "running": the fake agent waits 20 s between its ten chunks.
start_app busy --env MISHU_FAKE_AGENT_SLOW_CHUNK_MS=20000
check "quit-dialog: busy: the main window is on screen" wait_until 20 main_window
BASE=http://127.0.0.1:$(jq -r .proxyPort "$DATA/shell-state.json")
JAR=$VERIFY_EVID/cookies.txt
curl -s -c "$JAR" -o /dev/null "$(jq -r .launchUrl "$DATA/shell-state.json")"
SID=$(curl -s -b "$JAR" -X POST -H 'content-type: application/json' -d "{\"agent\":\"fake\",\"cwd\":\"$SCRATCH\",\"title\":\"quit-dialog\"}" "$BASE/api/sessions" | jq -r .id)
curl -s -b "$JAR" -X POST -H 'content-type: application/json' -d '{"text":"slow"}' -o /dev/null "$BASE/api/sessions/$SID/prompt"
running() { [ "$(curl -s -b "$JAR" "$BASE/api/sessions" | jq '[.sessions[] | select(.status == "running")] | length')" = 1 ]; }
check "quit-dialog: busy: the shell's front door reports one running session" wait_until 10 running
winlist "$APP_PID" >"$VERIFY_EVID/busy-before.txt"

kill -USR1 "$APP_PID"
check "quit-dialog: busy: a new alert-sized window (200-700 x 100-700) appears for the shell pid" wait_until 15 alert_window busy
echo "new window (number layer width height): $(tr '\n' ' ' <"$VERIFY_EVID/busy-new.txt")" >>"$VERIFY_EVID/drive.log"
check "quit-dialog: busy: the main window is still listed behind it" awk '$2 == 0 && $3 >= 480 && $4 >= 360 { found = 1 } END { exit !found }' "$VERIFY_EVID/busy-after.txt"
check "quit-dialog: busy: the app is still alive, the quit was refused" alive "$APP_PID"
check "quit-dialog: busy: the session is still running" running

# The Quit button forces the next quit, which SIGTERM also does; the buttons themselves are Go tests.
quit_app
check "quit-dialog: busy: SIGTERM ends the app with the dialog open" gone "$APP_PID"
cp "$DATA/shell.log" "$VERIFY_EVID/shell.log" 2>/dev/null || true

echo "evidence: $VERIFY_EVID"
echo "PASS $PASSES, FAIL $FAILS"
[ "$FAILS" = 0 ]
