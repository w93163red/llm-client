#!/usr/bin/env bash
set -euo pipefail
SKILL=$(cd "$(dirname "$0")/.." && pwd)
REPO=$(cd "$SKILL/../../.." && pwd)
. "$REPO/scripts/verify/common.sh"
need go node lsof pgrep

ATTEMPTS=${1:-3}
KILL_AFTER=${KILL_AFTER:-0.1}
SESSIONS=${SESSIONS:-2000}
SCRATCH=$REPO/.scratch/formal-shell
BIN=$SCRATCH/mishu-shell
EVID=$(evidence_root "$REPO" formal-shell)/repro-data-dir-$(date +%Y%m%d-%H%M%S)
SEED=$SCRATCH/seed
mkdir -p "$SCRATCH" "$EVID"
(cd "$REPO/apps/shell" && MACOSX_DEPLOYMENT_TARGET=13.0 go build -o "$BIN" .) 2>"$EVID/build.err"

rm -rf "$SEED"
node --no-warnings "$SKILL/scripts/seed-sessions.ts" "$SEED" "$SESSIONS" >"$EVID/seed.out"

A=0 B=0 NODE_A=""
stop_all() {
  [ "$B" != 0 ] && { kill -TERM "$B" 2>/dev/null || true; wait "$B" 2>/dev/null || true; }
  [ -n "$NODE_A" ] && kill -9 "$NODE_A" 2>/dev/null || true
  for pid in $(lsof -t "$DATA/server.log" 2>/dev/null); do kill -9 "$pid" 2>/dev/null || true; done
}
trap stop_all EXIT

shell() {
  MISHU_SHELL_HEADLESS=1 MISHU_DEV_FAKE_AGENT=1 MISHU_DATA_DIR="$DATA" \
    MISHU_SERVER_ENTRY="$REPO/apps/server/src/main.ts" isolated_run "$SCRATCH" "$BIN" >>"$EVID/shells.out" 2>&1 &
  echo $!
}

reproduced=0
stuck=0
churned=0
for attempt in $(seq 1 "$ATTEMPTS"); do
  DATA=$SCRATCH/repro-data-dir/$attempt
  rm -rf "$DATA" && mkdir -p "$(dirname "$DATA")" && cp -R "$SEED" "$DATA"
  B=0 NODE_A=""
  A=$(shell)
  sleep "$KILL_AFTER"
  NODE_A=$(pgrep -P "$A" || true)
  kill -9 "$A"
  wait "$A" 2>/dev/null || true
  B=$(shell)
  together=""
  for _ in $(seq 1 1000); do
    kill -0 "$NODE_A" 2>/dev/null || break
    NODE_B=$(pgrep -P "$B" || true)
    listening=$(grep -c "Mishu server listening" "$DATA/server.log" 2>/dev/null || true)
    if [ -n "$NODE_B" ] && [ "${listening:-0}" -ge 2 ]; then together="server $NODE_A of killed shell $A and server $NODE_B of shell $B, both past startup"; break; fi
  done
  if [ -n "$together" ]; then
    reproduced=$((reproduced + 1))
    echo "attempt $attempt: OVERLAP $together, both on $DATA" | tee -a "$EVID/repro.log"
  else
    served=""
    for _ in $(seq 1 200); do
      served=$(sed -n 's/.*"serverPid":\([0-9]*\).*/\1/p' "$DATA/shell-state.json" 2>/dev/null || true)
      [ -n "$served" ] && [ "$served" != 0 ] && [ "$served" != "$NODE_A" ] && break
      served=""
      sleep 0.1
    done
    if [ -n "$served" ]; then
      echo "attempt $attempt: no overlap (server ${NODE_A:-none} of shell $A was gone first; shell $B then served from $served)" | tee -a "$EVID/repro.log"
    else
      stuck=$((stuck + 1))
      echo "attempt $attempt: STUCK shell $B never got a server after server ${NODE_A:-none} of shell $A exited" | tee -a "$EVID/repro.log"
    fi
  fi
  waiting=$(grep -c "waiting for the previous server to release the data dir" "$DATA/shell.log" 2>/dev/null || true)
  crashes=$(grep -c "server exited, restarting" "$DATA/shell.log" 2>/dev/null || true)
  if [ "${waiting:-0}" -gt 1 ] || [ "${crashes:-0}" -gt 0 ]; then
    churned=$((churned + 1))
    echo "attempt $attempt: CHURN shell B logged the waiting line ${waiting:-0} times and 'server exited, restarting' ${crashes:-0} times" | tee -a "$EVID/repro.log"
  else
    echo "attempt $attempt: shell B logged the waiting line ${waiting:-0} times and no restart" | tee -a "$EVID/repro.log"
  fi
  stop_all
  cp "$DATA/shell.log" "$EVID/shell-$attempt.log" 2>/dev/null || true
  cp "$DATA/server.log" "$EVID/server-$attempt.log" 2>/dev/null || true
done
B=0 NODE_A=""
echo "overlap in $reproduced of $ATTEMPTS attempts, shell B stuck without a server in $stuck, restart churn in $churned; evidence: $EVID" | tee -a "$EVID/repro.log"
[ "$reproduced" = 0 ] && [ "$stuck" = 0 ] && [ "$churned" = 0 ]
