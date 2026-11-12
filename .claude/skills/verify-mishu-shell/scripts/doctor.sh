#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq lsof ps
load_state

fail=0
ok() { echo "ok   $1"; }
bad() { echo "FAIL $1"; fail=1; }

if alive "$VERIFY_PID" && ps -o command= -p "$VERIFY_PID" | grep -q 'Mishu.app/Contents/MacOS/Mishu'; then
  ok "shell pid $VERIFY_PID is our Mishu binary"
else
  bad "shell pid $VERIFY_PID is not a live Mishu"
  exit 1
fi

SPORT=$(shell_state serverPort)
PPORT=$(shell_state proxyPort)
SPID=$(shell_state serverPid)

[ "$(shell_state pid)" = "$VERIFY_PID" ] && ok "state file names the same pid" || bad "state file pid differs"

if lsof -nP "$VERIFY_DATA/shell.lock" 2>/dev/null | awk 'NR>1 {print $2}' | grep -qx "$VERIFY_PID"; then
  ok "shell.lock is held by pid $VERIFY_PID"
else
  bad "shell.lock is not held by the shell"
fi

[ "$(listening_pid "$PPORT")" = "$VERIFY_PID" ] && ok "proxy port $PPORT is listened on by the shell" || bad "proxy port $PPORT is not ours"
lsof -nP -iTCP:"$PPORT" -sTCP:LISTEN 2>/dev/null | grep -q '127.0.0.1:' && ok "proxy binds 127.0.0.1" || bad "proxy is not bound to 127.0.0.1"

if [ "$SPID" != null ] && alive "$SPID"; then
  [ "$(ps -o ppid= -p "$SPID" | tr -d ' ')" = "$VERIFY_PID" ] && ok "server pid $SPID is a child of the shell" || bad "server pid $SPID has another parent"
  [ "$(ps -o pgid= -p "$SPID" | tr -d ' ')" = "$SPID" ] && ok "server leads its own process group" || bad "server shares the shell's process group"
  [ "$(listening_pid "$SPORT")" = "$SPID" ] && ok "server port $SPORT is listened on by the server" || bad "server port $SPORT is not ours"
  lsof -nP -iTCP:"$SPORT" -sTCP:LISTEN 2>/dev/null | grep -q '127.0.0.1:' && ok "server binds 127.0.0.1" || bad "server is not bound to 127.0.0.1"
else
  bad "no live server pid in the state file"
fi

node "$REPO/scripts/verify/isolation.ts" check "http://127.0.0.1:$SPORT" "$VERIFY_SCRATCH" "$VERIFY_DATA" && ok "the data dir, the skill library and every skill publish folder are inside the scratch folder" || bad "the app writes outside the scratch folder"

CODE=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PPORT/api/agents")
[ "$CODE" = 403 ] && ok "proxy refuses a request without the cookie (403)" || bad "request without cookie answered $CODE"

JAR=$(mktemp "$VERIFY_SCRATCH/jar.XXXXXX")
curl -s -o /dev/null -c "$JAR" "$(shell_state launchUrl)"
BODY=$(curl -s -b "$JAR" "http://127.0.0.1:$PPORT/api/agents")
echo "$BODY" | jq -e '.agents | map(.id) | index("fake")' >/dev/null 2>&1 && ok "cookie request reaches the server: registry lists fake" || bad "registry through the proxy: $BODY"
rm -f "$JAR"

if [ "$VERIFY_MODE" = app ]; then
  lsappinfo info -only applicationtype "$(lsappinfo find pid="$VERIFY_PID")" | grep -q Foreground && ok "LaunchServices lists the app as Foreground" || bad "app is not a Foreground app"
fi

exit $fail
