#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/lib.sh"
need node npm curl jq lsof

fork=0
delay=0
idle=6000
real=0
folders=0
pi=0
while [ $# -gt 0 ]; do
  case "$1" in
    --fork) fork=1 ;;
    --delay-ms) shift; delay=$1 ;;
    --idle-ms) shift; idle=$1 ;;
    --real) real=1 ;;
    --real-folders) folders=1 ;;
    --pi) pi=1 ;;
    *) echo "usage: launch.sh [--fork] [--delay-ms N] [--idle-ms N] [--pi] [--real [--real-folders]]" >&2; exit 2 ;;
  esac
  shift
done

if [ "$real" = 1 ] && [ "${MISHU_REAL_REVIEW:-}" != 1 ]; then
  echo "refusing to start a server for real agents: set MISHU_REAL_REVIEW=1 (real review runs spend the user's Claude and Codex quota)" >&2
  exit 2
fi

if [ "$folders" = 1 ]; then
  [ "$real" = 1 ] || { echo "--real-folders only goes with --real" >&2; exit 2; }
  if [ "${MISHU_VERIFY_REAL_FOLDERS:-}" != 1 ]; then
    echo "refusing to publish into the user's real agent skill folders: set MISHU_VERIFY_REAL_FOLDERS=1 (real-review.sh removes its links when it ends)" >&2
    exit 2
  fi
else
  export MISHU_VERIFY_REAL_FOLDERS=0
fi

refuse_if_active MISHU_VERIFY_PID

TS=$(date +%Y%m%d-%H%M%S)
EVID=$EVIDENCE_ROOT/$TS
SCRATCH=$STATE_DIR/$TS
mkdir -p "$EVID" "$SCRATCH/data/skill-review"
cd "$REPO"

if [ "$pi" = 1 ]; then
  export MISHU_PI_AGENT_ENTRY="$REPO/packages/pi-agent/src/faux-main.ts" PI_OFFLINE=1
fi

if [ "$real" = 1 ]; then
  export MISHU_VERIFY_REAL_AGENTS=1
  export CODEX_CONFIG=${CODEX_CONFIG:-'{"model":"gpt-6-luna","model_reasoning_effort":"low"}'}; fi

start_server() {
  PORT=$(pick_ports 1)
  MISHU_DATA_DIR="$SCRATCH/data" MISHU_PORT="$PORT" \
    MISHU_FAKE_FORK=$fork MISHU_FAKE_REVIEW_DELAY_MS=$delay MISHU_SKILL_REVIEW_IDLE_MS=$idle \
    MISHU_FAKE_REVIEW_PLAN="$SCRATCH/plan.json" \
    isolated_run "$SCRATCH" npm run dev:server >"$EVID/server.log" 2>&1 &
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
export MISHU_VERIFY_PI=$pi
export MISHU_VERIFY_REAL=$real
export MISHU_VERIFY_REAL_FOLDERS=$folders
export MISHU_VERIFY_REAL_AGENTS=$real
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
