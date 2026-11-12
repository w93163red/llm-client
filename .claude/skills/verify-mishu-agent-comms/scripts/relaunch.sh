#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/lib.sh"
need npm curl lsof
load_state

expect_exit=0
if [ "${1:-}" = --expect-exit ]; then expect_exit=1; shift; fi
if kill -0 "$MISHU_VERIFY_PID" 2>/dev/null; then
  echo "the recorded server (pid $MISHU_VERIFY_PID) still runs; stop it with crash.sh first" >&2
  exit 1
fi

n=$(( $(find "$MISHU_VERIFY_EVID" -name 'server*.log' | wc -l) + 1 ))
log=$MISHU_VERIFY_EVID/server-$n.log
cd "$REPO"
MISHU_DATA_DIR="$MISHU_VERIFY_DATA" MISHU_PORT="$MISHU_VERIFY_PORT" isolated_run "$MISHU_VERIFY_SCRATCH" env "$@" npm run dev:server >"$log" 2>&1 &
pid=$!
sed -i '' "s/^export MISHU_VERIFY_PID=.*/export MISHU_VERIFY_PID=$pid/" "$STATE_DIR/current.env"

if [ "$expect_exit" = 1 ]; then
  for _ in $(seq 1 150); do
    if ! kill -0 "$pid" 2>/dev/null; then
      echo "relaunched with $* and the server exited as expected (pid $pid), log $log" | tee -a "$MISHU_VERIFY_EVID/crashes.txt"
      exit 0
    fi
    sleep 0.2
  done
  echo "the server relaunched with $* did not exit within 30 s" >&2
  exit 1
fi
await_server "$MISHU_VERIFY_URL/api/agents" "$pid" "$log"
echo "relaunched: $MISHU_VERIFY_URL (pid $pid) on the same data dir, log $log"
