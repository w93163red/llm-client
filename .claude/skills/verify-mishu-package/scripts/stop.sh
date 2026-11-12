#!/usr/bin/env bash
# Quits the recorded app with SIGTERM and waits until the shell and its server are gone.
set -uo pipefail
. "$(dirname "$0")/lib.sh"
load_state

SPID=$(shell_state serverPid)
if alive "$VERIFY_PID" && ps -o command= -p "$VERIFY_PID" | grep -q 'Mishu.app/Contents/MacOS/Mishu'; then
  kill -TERM "$VERIFY_PID"
  wait_until 15 bash -c "! kill -0 $VERIFY_PID" || kill -9 "$VERIFY_PID"
  echo "stopped shell pid $VERIFY_PID"
fi
if [ -n "$SPID" ] && [ "$SPID" != null ] && alive "$SPID"; then
  kill -9 -- "-$SPID" 2>/dev/null
  echo "killed leftover server group $SPID"
fi
VERIFY_PID=0
save_state
