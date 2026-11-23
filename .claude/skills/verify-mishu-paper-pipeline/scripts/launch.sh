#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/lib.sh"
need node npm curl jq lsof python3
refuse_if_active MISHU_VERIFY_PID
SOURCE_UPSTREAM=${MISHU_PAPER_UPSTREAM:-$HOME/code/paper-auto-research}
[ -f "$SOURCE_UPSTREAM/skills/research-pipeline/scripts/canned_run.py" ] || { echo "no research-pipeline with canned_run.py at $SOURCE_UPSTREAM; set MISHU_PAPER_UPSTREAM to a paper-auto-research checkout" >&2; exit 2; }

TS=$(date +%Y%m%d-%H%M%S)
EVID=$EVIDENCE_ROOT/$TS
SCRATCH=$STATE_DIR/$TS
mkdir -p "$EVID" "$SCRATCH/data"
echo '{}' >"$SCRATCH/scenario.json"
# The checkout is pull-only: the runs and their Python byte code go to a clone of its HEAD.
git clone -q "$SOURCE_UPSTREAM" "$SCRATCH/upstream"
echo "upstream: $SOURCE_UPSTREAM at $(git -C "$SCRATCH/upstream" rev-parse --short HEAD), cloned to $SCRATCH/upstream" >"$EVID/upstream.txt"
cd "$REPO"

start_server() {
  PORT=$(pick_ports 1)
  cat >"$STATE_DIR/current.env" <<STATE_EOF
export MISHU_VERIFY_PORT=$PORT
export MISHU_VERIFY_URL=http://127.0.0.1:$PORT
export MISHU_VERIFY_EVID=$EVID
export MISHU_VERIFY_SCRATCH=$SCRATCH
export MISHU_VERIFY_DATA=$SCRATCH/data
export MISHU_VERIFY_UPSTREAM=$SCRATCH/upstream
STATE_EOF
  . "$STATE_DIR/current.env"
  serve "$EVID/server.log"
}

if ! retry_on_port_taken 5 start_server; then
  rm -rf "$SCRATCH" "$STATE_DIR/current.env"
  exit 1
fi
roles=$( { curl -fsS "http://127.0.0.1:$PORT/api/paper/settings" | jq -c '.settings.roles | keys'; python3 -B "$MISHU_VERIFY_UPSTREAM/skills/research-pipeline/scripts/pipeline.py" describe | jq -c '[.roles[].id]'; } | jq -sc 'add | unique | map({key: ., value: "fake"}) | from_entries')
curl -fsS -X POST -H 'content-type: application/json' "http://127.0.0.1:$PORT/api/paper/settings" \
  --data "$(jq -nc --arg up "$MISHU_VERIFY_UPSTREAM" --argjson roles "$roles" '{upstream:$up, runAgent:"fake", roles:$roles}')" >"$EVID/settings.json"
echo "ready: http://127.0.0.1:$PORT (pid $MISHU_VERIFY_PID)"
echo "evidence: $EVID"
echo "data dir: $SCRATCH/data"
