#!/usr/bin/env bash
set -euo pipefail
SKILL=$(cd "$(dirname "$0")/.." && pwd)
REPO=$(cd "$SKILL/../../.." && pwd)
. "$REPO/scripts/verify/common.sh"
need go node lsof pgrep

ATTEMPTS=${1:-3}
KILL_AFTER=${KILL_AFTER:-0.1}
SCRATCH=$REPO/.scratch/formal-shell
BIN=$SCRATCH/mishu-shell
EVID=$(evidence_root "$REPO" formal-shell)/repro-data-dir-$(date +%Y%m%d-%H%M%S)
mkdir -p "$SCRATCH" "$EVID"
(cd "$REPO/apps/shell" && MACOSX_DEPLOYMENT_TARGET=13.0 go build -o "$BIN" .) 2>"$EVID/build.err"

A=0 B=0 NODE_A=""
stop_all() {
  [ "$B" != 0 ] && { kill -TERM "$B" 2>/dev/null || true; wait "$B" 2>/dev/null || true; }
  [ -n "$NODE_A" ] && kill -9 "$NODE_A" 2>/dev/null || true
  for pid in $(lsof -t "$DATA/server.log" 2>/dev/null); do kill -9 "$pid" 2>/dev/null || true; done
}
trap stop_all EXIT

shell() {
  MISHU_SHELL_HEADLESS=1 MISHU_DEV_FAKE_AGENT=1 MISHU_DATA_DIR="$DATA" \
    MISHU_SERVER_ENTRY="$REPO/apps/server/src/main.ts" "$BIN" >>"$EVID/shells.out" 2>&1 &
  echo $!
}

reproduced=0
for attempt in $(seq 1 "$ATTEMPTS"); do
  DATA=$SCRATCH/repro-data-dir/$attempt
  rm -rf "$DATA" && mkdir -p "$DATA"
  B=0 NODE_A=""
  A=$(shell)
  sleep "$KILL_AFTER"
  NODE_A=$(pgrep -P "$A" || true)
  kill -9 "$A"
  wait "$A" 2>/dev/null || true
  B=$(shell)
  together=""
  for _ in $(seq 1 400); do
    kill -0 "$NODE_A" 2>/dev/null || break
    NODE_B=$(pgrep -P "$B" || true)
    [ -n "$NODE_B" ] && { together="server $NODE_A of killed shell $A and server $NODE_B of shell $B"; break; }
  done
  if [ -n "$together" ]; then
    reproduced=$((reproduced + 1))
    echo "attempt $attempt: OVERLAP $together, both on $DATA" | tee -a "$EVID/repro.log"
  else
    echo "attempt $attempt: no overlap (server ${NODE_A:-none} of shell $A gone before shell $B started a server)" | tee -a "$EVID/repro.log"
  fi
  stop_all
  cp "$DATA/server.log" "$EVID/server-$attempt.log" 2>/dev/null || true
done
B=0 NODE_A=""
echo "F1 reproduced in $reproduced of $ATTEMPTS attempts; evidence: $EVID" | tee -a "$EVID/repro.log"
