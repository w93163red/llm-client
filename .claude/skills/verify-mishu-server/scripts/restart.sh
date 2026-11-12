#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/lib.sh"
need npm curl lsof
load_state

stop_tree "$MISHU_VERIFY_PID" >/dev/null
if lsof -nP -iTCP:"$MISHU_VERIFY_PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "port $MISHU_VERIFY_PORT is still taken after stopping our server" >&2
  exit 1
fi

for gone in ${MISHU_VERIFY_RM:-}; do rm -f "$MISHU_VERIFY_DATA/$gone"; done
if [ "$#" -gt 0 ]; then "$@"; fi

n=$(( $(find "$MISHU_VERIFY_EVID" -name 'server*.log' | wc -l) + 1 ))
log=$MISHU_VERIFY_EVID/server-$n.log
cd "$REPO"
MISHU_DATA_DIR="$MISHU_VERIFY_DATA" MISHU_PORT="$MISHU_VERIFY_PORT" isolated_run "$MISHU_VERIFY_SCRATCH" npm run dev:server >"$log" 2>&1 &
pid=$!
sed -i '' "s/^export MISHU_VERIFY_PID=.*/export MISHU_VERIFY_PID=$pid/" "$STATE_DIR/current.env"

for _ in $(seq 1 100); do
  if curl -fsS "$MISHU_VERIFY_URL/api/agents" >/dev/null 2>&1; then
    echo "restarted: $MISHU_VERIFY_URL (pid $pid), log $log"
    exit 0
  fi
  kill -0 "$pid" 2>/dev/null || { echo "new server exited; log:" >&2; cat "$log" >&2; exit 1; }
  sleep 0.2
done
echo "new server did not answer within 20 s" >&2
exit 1
