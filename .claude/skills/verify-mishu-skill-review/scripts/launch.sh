#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/lib.sh"
need node npm curl jq lsof

fork=0
delay=0
idle=6000
real=0
while [ $# -gt 0 ]; do
  case "$1" in
    --fork) fork=1 ;;
    --delay-ms) shift; delay=$1 ;;
    --idle-ms) shift; idle=$1 ;;
    --real) real=1 ;;
    *) echo "usage: launch.sh [--fork] [--delay-ms N] [--idle-ms N] [--real]" >&2; exit 2 ;;
  esac
  shift
done

if [ "$real" = 1 ] && [ "${MISHU_REAL_REVIEW:-}" != 1 ]; then
  echo "refusing to start a server for real agents: set MISHU_REAL_REVIEW=1 (real review runs spend the user's Claude and Codex quota)" >&2
  exit 2
fi

refuse_if_active MISHU_VERIFY_PID

TS=$(date +%Y%m%d-%H%M%S)
EVID=$EVIDENCE_ROOT/$TS
SCRATCH=$STATE_DIR/$TS
mkdir -p "$EVID" "$SCRATCH/data/skill-review"
cd "$REPO"

# A real run links skills into the user's real agent folders on purpose. Every other run links into its scratch dir.
if [ "$real" = 0 ]; then
  jq -n --arg claude "$SCRATCH/agent-folders/claude-skills" --arg agents "$SCRATCH/agent-folders/agents-skills" '{publishTo: [$claude, $agents]}' >"$SCRATCH/data/skill-review/settings.json"
fi

codex_config=${CODEX_CONFIG:-}
if [ "$real" = 1 ] && [ -z "$codex_config" ]; then codex_config='{"model":"gpt-6-luna","model_reasoning_effort":"low"}'; fi
if [ -n "$codex_config" ]; then export CODEX_CONFIG="$codex_config"; fi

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
export MISHU_VERIFY_REAL=$real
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
