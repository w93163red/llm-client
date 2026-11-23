#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/lib.sh"
need node npm curl jq lsof python3
refuse_if_active MISHU_VERIFY_PID
[ -f "$PIPELINE/scripts/pipeline.py" ] && [ -f "$PIPELINE/scripts/canned_run.py" ] || { echo "no research-pipeline with canned_run.py at $STAGES; set MISHU_PAPER_UPSTREAM to a paper-auto-research checkout" >&2; exit 2; }

TS=$(date +%Y%m%d-%H%M%S)
EVID=$EVIDENCE_ROOT/$TS
SCRATCH=$STATE_DIR/$TS
mkdir -p "$EVID" "$SCRATCH/data"
echo '{}' >"$SCRATCH/scenario.json"
echo "upstream: $STAGES at $(git -C "$STAGES" rev-parse --short HEAD)" >"$EVID/upstream.txt"
cd "$REPO"

start_server() {
  PORT=$(pick_ports 1)
  cat >"$STATE_DIR/current.env" <<STATE_EOF
export MISHU_VERIFY_PORT=$PORT
export MISHU_VERIFY_URL=http://127.0.0.1:$PORT
export MISHU_VERIFY_EVID=$EVID
export MISHU_VERIFY_SCRATCH=$SCRATCH
export MISHU_VERIFY_DATA=$SCRATCH/data
export MISHU_VERIFY_UPSTREAM=$STAGES
STATE_EOF
  . "$STATE_DIR/current.env"
  serve >"$EVID/server.log" 2>&1 &
  PID=$!
  echo "export MISHU_VERIFY_PID=$PID" >>"$STATE_DIR/current.env"
  await_server "http://127.0.0.1:$PORT/api/agents" "$PID" "$EVID/server.log"
}

if ! retry_on_port_taken 5 start_server; then
  rm -rf "$SCRATCH" "$STATE_DIR/current.env"
  exit 1
fi
roles=$( { curl -fsS "http://127.0.0.1:$PORT/api/paper/settings" | jq -c '.settings.roles | keys'; python3 "$PIPELINE/scripts/pipeline.py" describe | jq -c '[.roles[].id]'; } | jq -sc 'add | unique | map({key: ., value: "fake"}) | from_entries')
curl -fsS -X POST -H 'content-type: application/json' "http://127.0.0.1:$PORT/api/paper/settings" \
  --data "$(jq -nc --arg up "$STAGES" --argjson roles "$roles" '{upstream:$up, runAgent:"fake", roles:$roles}')" >"$EVID/settings.json"
echo "ready: http://127.0.0.1:$PORT (pid $PID)"
echo "evidence: $EVID"
echo "data dir: $SCRATCH/data"
