#!/usr/bin/env bash
# Starts `npm run dev:server` on a free port with a throwaway data dir, waits until it answers,
# and records the run in .scratch/verify-server/current.env.
set -euo pipefail
. "$(dirname "$0")/lib.sh"
need node npm curl jq lsof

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
PORT=$(node "$SKILL_DIR/scripts/free-port.mjs")

cd "$REPO"
MISHU_DATA_DIR="$SCRATCH/data" MISHU_PORT="$PORT" npm run dev:server >"$EVID/server.log" 2>&1 &
PID=$!

cat >"$STATE" <<STATE_EOF
export MISHU_VERIFY_PID=$PID
export MISHU_VERIFY_PORT=$PORT
export MISHU_VERIFY_URL=http://127.0.0.1:$PORT
export MISHU_VERIFY_EVID=$EVID
export MISHU_VERIFY_SCRATCH=$SCRATCH
export MISHU_VERIFY_DATA=$SCRATCH/data
STATE_EOF

for _ in $(seq 1 100); do
  if curl -fsS "http://127.0.0.1:$PORT/api/agents" >/dev/null 2>&1; then
    echo "ready: http://127.0.0.1:$PORT (pid $PID)"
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
