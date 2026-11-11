#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/lib.sh"
need node npm curl jq lsof

fork=0
delay=0
idle=6000
while [ $# -gt 0 ]; do
  case "$1" in
    --fork) fork=1 ;;
    --delay-ms) shift; delay=$1 ;;
    --idle-ms) shift; idle=$1 ;;
    *) echo "usage: launch.sh [--fork] [--delay-ms N] [--idle-ms N]" >&2; exit 2 ;;
  esac
  shift
done

if [ -f "$STATE" ]; then
  . "$STATE"
  if kill -0 "$MISHU_VERIFY_PID" 2>/dev/null; then
    echo "a run is already active (pid $MISHU_VERIFY_PID, $MISHU_VERIFY_URL); run scripts/cleanup.sh first" >&2
    exit 1
  fi
  rm -f "$STATE"
fi

TS=$(date +%Y%m%d-%H%M%S)
EVID=$EVIDENCE_ROOT/$TS
SCRATCH=$STATE_DIR/$TS
mkdir -p "$EVID" "$SCRATCH/data"
PORT=$(node "$SKILL_DIR/scripts/free-port.ts")

cd "$REPO"
MISHU_DATA_DIR="$SCRATCH/data" MISHU_PORT="$PORT" \
  MISHU_FAKE_FORK=$fork MISHU_FAKE_REVIEW_DELAY_MS=$delay MISHU_SKILL_REVIEW_IDLE_MS=$idle \
  MISHU_FAKE_REVIEW_PLAN="$SCRATCH/plan.json" \
  npm run dev:server >"$EVID/server.log" 2>&1 &
PID=$!

cat >"$STATE" <<STATE_EOF
export MISHU_VERIFY_PID=$PID
export MISHU_VERIFY_PORT=$PORT
export MISHU_VERIFY_URL=http://127.0.0.1:$PORT
export MISHU_VERIFY_EVID=$EVID
export MISHU_VERIFY_SCRATCH=$SCRATCH
export MISHU_VERIFY_DATA=$SCRATCH/data
export MISHU_VERIFY_FORK=$fork
export MISHU_VERIFY_IDLE_MS=$idle
STATE_EOF

for _ in $(seq 1 100); do
  if curl -fsS "http://127.0.0.1:$PORT/api/skill-review/settings" >/dev/null 2>&1; then
    echo "ready: http://127.0.0.1:$PORT (pid $PID, fork support $fork, review delay $delay ms, idle fallback $idle ms)"
    echo "evidence: $EVID"
    echo "data dir: $SCRATCH/data"
    exit 0
  fi
  if ! kill -0 "$PID" 2>/dev/null; then
    echo "server exited before it answered; log follows" >&2
    cat "$EVID/server.log" >&2
    rm -rf "$SCRATCH"
    rm -f "$STATE"
    exit 1
  fi
  sleep 0.2
done
echo "server did not answer within 20 s; log follows" >&2
cat "$EVID/server.log" >&2
stop_tree "$PID" >/dev/null
rm -rf "$SCRATCH"
rm -f "$STATE"
exit 1
