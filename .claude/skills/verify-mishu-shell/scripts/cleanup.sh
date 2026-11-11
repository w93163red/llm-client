#!/usr/bin/env bash
# Stops only the shell this run started (by recorded pid) and the server group it recorded; keeps the evidence.
set -uo pipefail
. "$(dirname "$0")/lib.sh"
load_state

SPID=$(shell_state serverPid 2>/dev/null)
if alive "$VERIFY_PID" && ps -o command= -p "$VERIFY_PID" | grep -q 'Mishu.app/Contents/MacOS/Mishu'; then
  kill -TERM "$VERIFY_PID"
  wait_until 15 bash -c "! kill -0 $VERIFY_PID" || kill -9 "$VERIFY_PID"
  echo "stopped shell pid $VERIFY_PID"
fi
if [ -n "$SPID" ] && [ "$SPID" != null ] && [ -n "$(group_members "$SPID")" ]; then
  kill -9 -- "-$SPID" 2>/dev/null
  echo "killed leftover server group $SPID"
fi

rm -rf "$VERIFY_SCRATCH"
rm -f "$STATE"
echo "evidence kept at $VERIFY_EVID"
echo "evidence files: $(find "$VERIFY_EVID" -type f | wc -l | tr -d ' ')"
