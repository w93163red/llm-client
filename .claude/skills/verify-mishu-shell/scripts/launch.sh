#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq lsof node
MODE=${1:-headless}

refuse_if_active VERIFY_PID

ensure_app_built

TS=$(date +%Y%m%d-%H%M%S)
EVID=$EVIDENCE_ROOT/$TS
SCRATCH=$STATE_DIR/$TS
mkdir -p "$EVID" "$SCRATCH/data"

case "$MODE" in
  headless)
    MISHU_SHELL_HEADLESS=1 MISHU_DEV_FAKE_AGENT=1 MISHU_DATA_DIR="$SCRATCH/data" \
      isolated_run "$SCRATCH" "$BIN" >"$EVID/shell.stdout" 2>"$EVID/shell.stderr" &
    PID=$!
    ;;
  app)
    isolated_open_args "$SCRATCH" "$SCRATCH/data"
    open -n "$APP" "${ISOLATED_OPEN_ARGS[@]}" --env MISHU_DEV_FAKE_AGENT=1 --env MISHU_DATA_DIR="$SCRATCH/data" \
      --stdout "$EVID/shell.stdout" --stderr "$EVID/shell.stderr"
    PID=0
    ;;
  *) echo "mode must be headless or app" >&2; exit 2 ;;
esac

write_state() {
  cat >"$STATE_DIR/current.env" <<STATE_EOF
export VERIFY_MODE=$MODE
export VERIFY_PID=$1
export VERIFY_EVID=$EVID
export VERIFY_SCRATCH=$SCRATCH
export VERIFY_DATA=$SCRATCH/data
STATE_EOF
}
mkdir -p "$STATE_DIR"
write_state "$PID"

ready() {
  [ -s "$SCRATCH/data/shell-state.json" ] || return 1
  [ "$(jq -r .serverPort "$SCRATCH/data/shell-state.json")" != 0 ]
}
if ! wait_until 30 ready; then
  echo "shell did not report a ready server within 30 s" >&2
  tail -20 "$EVID/shell.stderr" "$SCRATCH/data/shell.log" 2>/dev/null >&2 || true
  exit 1
fi
PID=$(jq -r .pid "$SCRATCH/data/shell-state.json")
write_state "$PID"
assert_loopback tree "$PID" || { echo "the shell or its server listens beyond loopback; run cleanup.sh (set MISHU_VERIFY_LAN=1 to allow that)" >&2; exit 1; }

echo "ready: mode $MODE, shell pid $PID, proxy port $(jq -r .proxyPort "$SCRATCH/data/shell-state.json"), server port $(jq -r .serverPort "$SCRATCH/data/shell-state.json")"
echo "evidence: $EVID"
echo "data dir: $SCRATCH/data"
