#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/lib.sh"
need npm curl lsof
load_state

if kill -0 "$MISHU_VERIFY_PID" 2>/dev/null; then
  echo "the recorded server (pid $MISHU_VERIFY_PID) still runs; stop it with crash.sh first" >&2
  exit 1
fi
n=$(( $(find "$MISHU_VERIFY_EVID" -name 'server*.log' | wc -l) + 1 ))
log=$MISHU_VERIFY_EVID/server-$n.log
cd "$REPO"
serve >"$log" 2>&1 &
pid=$!
sed -i '' "s/^export MISHU_VERIFY_PID=.*/export MISHU_VERIFY_PID=$pid/" "$STATE_DIR/current.env"
await_server "$MISHU_VERIFY_URL/api/agents" "$pid" "$log"
echo "relaunched: $MISHU_VERIFY_URL (pid $pid) on the same data dir, log $log"
