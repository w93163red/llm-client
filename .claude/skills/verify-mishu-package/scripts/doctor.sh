#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq lsof ps
load_state

fail=0
ok() { echo "ok   $1"; }
bad() { echo "FAIL $1"; fail=1; }

[ -f "$VERIFY_DMG" ] && ok "dmg $VERIFY_DMG" || bad "no dmg"
[ -d "$VERIFY_APP" ] && ok "app copy $VERIFY_APP" || bad "no app copy"
if alive "$VERIFY_PID" && ps -o command= -p "$VERIFY_PID" | grep -qF "$VERIFY_APP/Contents/MacOS/Mishu"; then
  ok "shell pid $VERIFY_PID runs from the copy"
else
  bad "shell pid $VERIFY_PID is not our app copy"
  exit 1
fi
[ "$(shell_state pid)" = "$VERIFY_PID" ] && ok "state file names the same pid" || bad "state file pid differs"
SPID=$(shell_state serverPid)
if [ "$SPID" != null ] && ps -o command= -p "$SPID" | grep -qF "$VERIFY_APP/Contents/Resources/runtime/node/bin/node"; then
  ok "server pid $SPID is the bundled node"
else
  bad "server pid $SPID is not the bundled node"
fi
server_url=http://127.0.0.1:$(shell_state serverPort)
node "$REPO/scripts/verify/isolation.ts" check "$server_url" "$VERIFY_SCRATCH" "$VERIFY_DATA" && ok "the data dir, the skill library and every skill publish folder are inside the scratch folder" || bad "the app writes outside the scratch folder"
[ "$(curl -s -o /dev/null -w '%{http_code}' "$(proxy_base)/api/agents")" = 403 ] && ok "front door refuses a request without the cookie" || bad "front door did not answer 403"
exit "$fail"
