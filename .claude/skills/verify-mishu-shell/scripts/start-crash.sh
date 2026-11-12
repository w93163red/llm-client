#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq lsof ps
[ -x "$BIN" ] || (cd "$REPO" && npm run build:shell) || exit 1

begin_run start-crash
SCRATCH=$STATE_DIR/start-crash-$RUN_TS
DATA=$SCRATCH/data
STARTS=$SCRATCH/starts.log
mkdir -p "$DATA"
: >"$STARTS"

# The shell is headless and runs the wrapper as its Node: the first three starts exit at once (a server that crashes while it starts).
MISHU_SHELL_HEADLESS=1 MISHU_DEV_FAKE_AGENT=1 MISHU_DATA_DIR="$DATA" MISHU_NODE="$SKILL_DIR/scripts/crash-node.sh" \
  MISHU_VERIFY_REAL_NODE="$(command -v node)" MISHU_VERIFY_STARTS="$STARTS" MISHU_VERIFY_CRASHES=3 \
  "$BIN" >"$VERIFY_EVID/shell.stdout" 2>"$VERIFY_EVID/shell.stderr" &
SHELL_PID=$!
cleanup() {
  kill -TERM "$SHELL_PID" 2>/dev/null
  wait_until 15 bash -c "! kill -0 $SHELL_PID" || kill -9 "$SHELL_PID" 2>/dev/null
  local spid
  spid=$(jq -r '.serverPid // empty' "$DATA/shell-state.json" 2>/dev/null)
  [ -z "$spid" ] || [ "$spid" = null ] || kill -9 -- "-$spid" 2>/dev/null
  cp "$DATA/shell.log" "$VERIFY_EVID/shell.log" 2>/dev/null
  cp "$STARTS" "$VERIFY_EVID/starts.log" 2>/dev/null
  rm -rf "$SCRATCH"
}
trap cleanup EXIT

server_up() {
  local port
  port=$(jq -r '.serverPort // 0' "$DATA/shell-state.json" 2>/dev/null)
  [ -n "$port" ] && [ "$port" != 0 ]
}
check "start-crash: after three start crashes the shell brings a server up within 30 s" wait_until 30 server_up
BASE=http://127.0.0.1:$(jq -r .proxyPort "$DATA/shell-state.json")
JAR=$VERIFY_EVID/cookies.txt
curl -s -o /dev/null -c "$JAR" "$(jq -r .launchUrl "$DATA/shell-state.json")"
api() { curl -fs -b "$JAR" "$BASE$1"; }

check "start-crash: the first three starts got no safe-mode variable" bash -c "head -3 '$STARTS' | grep -c 'safe=unset crashes=unset' | grep -qx 3"
check "start-crash: the fourth start asked for safe mode and said why (3 start crashes)" bash -c "sed -n 4p '$STARTS' | grep -qx 'safe=1 crashes=3'"
check "start-crash: shell.log says it started in safe mode after repeated start crashes" grep -q 'starting in safe mode after repeated start crashes' "$DATA/shell.log"
check "start-crash: shell.log counted the three crashes as crashes" bash -c "[ \$(grep -c 'server exited, restarting' '$DATA/shell.log') = 3 ]"
api /api/plugins >"$VERIFY_EVID/plugins-safe.json"
check "start-crash: the page's plugin list says safe mode, why, and that the shell can restart it" jq -e '.safeMode == true and .server.startCrashes == 3 and .server.restart == "shell"' "$VERIFY_EVID/plugins-safe.json"
check "start-crash: every non-core plugin is held by safe mode" jq -e '[.plugins[] | select(.essential | not) | .disabledReason] | all(. == "safe-mode")' "$VERIFY_EVID/plugins-safe.json"

# A restart on request goes back to normal mode and the next crash after ready is not a start crash.
curl -s -b "$JAR" -X POST -d '{"safeMode":false}' -H 'content-type: application/json' -o /dev/null -w '%{http_code}\n' "$BASE/__mishu/restart" >"$VERIFY_EVID/restart-status.txt"
check "start-crash: Restart normally answers 202" grep -qx 202 "$VERIFY_EVID/restart-status.txt"
normal() { api /api/plugins | jq -e '.safeMode == false and (.plugins | all(.state == "active"))' >/dev/null; }
check "start-crash: the server comes back in normal mode with every plugin running" wait_until 20 normal
check "start-crash: that start was asked for MISHU_SAFE_MODE=0 and carried no crash count" bash -c "sed -n 5p '$STARTS' | grep -qx 'safe=0 crashes=unset'"
api /api/plugins >"$VERIFY_EVID/plugins-normal.json"
check "start-crash: and the page's list no longer carries the reason" jq -e '.server.startCrashes == null' "$VERIFY_EVID/plugins-normal.json"

OLD=$(jq -r .serverPid "$DATA/shell-state.json")
kill -9 "$OLD"
changed() { [ "$(jq -r .serverPid "$DATA/shell-state.json")" != "$OLD" ] && server_up; }
check "start-crash: a crash after the server was ready restarts it" wait_until 20 changed
check "start-crash: that restart is a normal start, not a safe-mode one" bash -c "sed -n 6p '$STARTS' | grep -qx 'safe=unset crashes=unset'"
check "start-crash: and it runs every plugin" wait_until 20 normal

echo "PASS $PASSES, FAIL $FAILS"
[ "$FAILS" = 0 ]
