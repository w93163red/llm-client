#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/lib.sh"
need ps lsof
load_state

tree=$(kill_tree KILL "$MISHU_VERIFY_PID") || exit 1
for _ in $(seq 1 50); do
  lsof -nP -iTCP:"$MISHU_VERIFY_PORT" -sTCP:LISTEN >/dev/null 2>&1 || break
  sleep 0.1
done
if lsof -nP -iTCP:"$MISHU_VERIFY_PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "port $MISHU_VERIFY_PORT is still taken after SIGKILL" >&2
  exit 1
fi
echo "SIGKILL the server tree ($(echo $tree)); port $MISHU_VERIFY_PORT is free" | tee -a "$MISHU_VERIFY_EVID/crashes.txt"
