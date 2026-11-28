#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/lib.sh"
need node npm curl jq lsof
refuse_if_active MISHU_VERIFY_PID

TS=$(date +%Y%m%d-%H%M%S)
EVID=$EVIDENCE_ROOT/$TS
SCRATCH=$STATE_DIR/$TS
mkdir -p "$EVID" "$SCRATCH/data"
cd "$REPO"

start_server() {
  PORT=$(pick_ports 1)
  MISHU_DATA_DIR="$SCRATCH/data" MISHU_PORT="$PORT" isolated_run "$SCRATCH" npm run dev:server >"$EVID/server.log" 2>&1 &
  PID=$!
  cat >"$STATE_DIR/current.env" <<STATE_EOF
export MISHU_VERIFY_PID=$PID
export MISHU_VERIFY_PORT=$PORT
export MISHU_VERIFY_URL=http://127.0.0.1:$PORT
export MISHU_VERIFY_EVID=$EVID
export MISHU_VERIFY_SCRATCH=$SCRATCH
export MISHU_VERIFY_DATA=$SCRATCH/data
export MISHU_VERIFY_REAL_AGENTS=${MISHU_VERIFY_REAL_AGENTS:-0}
STATE_EOF
  for flag in MISHU_DEV_FAKE_CODEX MISHU_DEV_FAKE_MODES MISHU_FAKE_COMMANDS MISHU_FAKE_LIST MISHU_FAKE_LIST_PAGE MISHU_FAKE_FORK MISHU_PI_AGENT_ENTRY PI_OFFLINE; do
    if [ -n "${!flag:-}" ]; then
      echo "export $flag=${!flag}" >>"$STATE_DIR/current.env"
    fi
  done
  await_server "http://127.0.0.1:$PORT/api/agents" "$PID" "$EVID/server.log"
}

if ! retry_on_port_taken 5 start_server; then
  rm -rf "$SCRATCH" "$STATE_DIR/current.env"
  exit 1
fi
echo "ready: http://127.0.0.1:$PORT (pid $PID)"
echo "evidence: $EVID"
echo "data dir: $SCRATCH/data"
