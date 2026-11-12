#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/lib.sh"
need ps lsof
load_state

if ! ps -o command= -p "$MISHU_VERIFY_PID" 2>/dev/null | grep -q 'dev:server'; then
  echo "pid $MISHU_VERIFY_PID is not our npm run dev:server; leaving it alone" >&2
  exit 1
fi
tree=$(descendants "$MISHU_VERIFY_PID"; echo "$MISHU_VERIFY_PID")
server=$(for pid in $tree; do ps -o pid=,command= -p "$pid" 2>/dev/null || true; done | awk '/apps\/server\/src\/main\.ts/ { print $1; exit }')
[ -n "$server" ] || { echo "no node process of apps/server/src/main.ts under pid $MISHU_VERIFY_PID" >&2; exit 1; }
kill -9 "$server"
for pid in $tree; do kill -9 "$pid" 2>/dev/null || true; done
for _ in $(seq 1 50); do
  lsof -nP -iTCP:"$MISHU_VERIFY_PORT" -sTCP:LISTEN >/dev/null 2>&1 || break
  sleep 0.1
done
if lsof -nP -iTCP:"$MISHU_VERIFY_PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "port $MISHU_VERIFY_PORT is still taken after SIGKILL" >&2
  exit 1
fi
echo "SIGKILL server pid $server and its tree ($(echo $tree)); port $MISHU_VERIFY_PORT is free" | tee -a "$MISHU_VERIFY_EVID/crashes.txt"
