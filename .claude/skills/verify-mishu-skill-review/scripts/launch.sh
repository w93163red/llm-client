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

refuse_if_active MISHU_VERIFY_PID

TS=$(date +%Y%m%d-%H%M%S)
EVID=$EVIDENCE_ROOT/$TS
SCRATCH=$STATE_DIR/$TS
mkdir -p "$EVID" "$SCRATCH/data"
cd "$REPO"

start_server() {
  PORT=$(pick_ports 1)
  MISHU_DATA_DIR="$SCRATCH/data" MISHU_PORT="$PORT" \
    MISHU_FAKE_FORK=$fork MISHU_FAKE_REVIEW_DELAY_MS=$delay MISHU_SKILL_REVIEW_IDLE_MS=$idle \
    MISHU_FAKE_REVIEW_PLAN="$SCRATCH/plan.json" \
    npm run dev:server >"$EVID/server.log" 2>&1 &
  PID=$!
  cat >"$STATE_DIR/current.env" <<STATE_EOF
export MISHU_VERIFY_PID=$PID
export MISHU_VERIFY_PORT=$PORT
export MISHU_VERIFY_URL=http://127.0.0.1:$PORT
export MISHU_VERIFY_EVID=$EVID
export MISHU_VERIFY_SCRATCH=$SCRATCH
export MISHU_VERIFY_DATA=$SCRATCH/data
export MISHU_VERIFY_FORK=$fork
export MISHU_VERIFY_IDLE_MS=$idle
STATE_EOF
  await_server "http://127.0.0.1:$PORT/api/skill-review/settings" "$PID" "$EVID/server.log"
}

if ! retry_on_port_taken 5 start_server; then
  rm -rf "$SCRATCH" "$STATE_DIR/current.env"
  exit 1
fi
echo "ready: http://127.0.0.1:$PORT (pid $PID, fork support $fork, review delay $delay ms, idle fallback $idle ms)"
echo "evidence: $EVID"
echo "data dir: $SCRATCH/data"
