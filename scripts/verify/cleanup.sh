#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need lsof ps
load_state

owner=$(lsof -nP -iTCP:"$MISHU_VERIFY_PORT" -sTCP:LISTEN -t 2>/dev/null | head -1)
victims=$(stop_tree "$MISHU_VERIFY_PID")

if lsof -nP -iTCP:"$MISHU_VERIFY_PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "port $MISHU_VERIFY_PORT is still listened on (listener was ${owner:-unknown}); not touching it" >&2
  status=1
else
  echo "stopped pids: $(echo $victims); port $MISHU_VERIFY_PORT is free"
  status=0
fi

rm -rf "$MISHU_VERIFY_SCRATCH"
rm -f "$STATE_DIR/current.env"
echo "evidence kept at $MISHU_VERIFY_EVID"
echo "evidence files: $(find "$MISHU_VERIFY_EVID" -type f | wc -l | tr -d " ")"
exit $status
