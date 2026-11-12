#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/lib.sh"
need ps lsof
load_state

tree=$(dev_server_tree "$MISHU_VERIFY_PID") || exit 1
server=$(for pid in $tree; do ps -o pid=,command= -p "$pid" 2>/dev/null || true; done | awk '/apps\/server\/src\/main\.ts/ { print $1; exit }')
[ -n "$server" ] || { echo "no node process of apps/server/src/main.ts under pid $MISHU_VERIFY_PID" >&2; exit 1; }
kill_tree KILL "$MISHU_VERIFY_PID" >/dev/null
for _ in $(seq 1 50); do
  lsof -nP -iTCP:"$MISHU_VERIFY_PORT" -sTCP:LISTEN >/dev/null 2>&1 || break
  sleep 0.1
done
if lsof -nP -iTCP:"$MISHU_VERIFY_PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "port $MISHU_VERIFY_PORT is still taken after SIGKILL" >&2
  exit 1
fi
echo "SIGKILL server pid $server and its tree ($(echo $tree)); port $MISHU_VERIFY_PORT is free" | tee -a "$MISHU_VERIFY_EVID/crashes.txt"
