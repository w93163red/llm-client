#!/usr/bin/env bash
# wait-status.sh SESSION_ID STATUS [TIMEOUT_SECONDS]
# Polls GET /api/sessions until the session shows STATUS (idle, running, needs-permission, failed, closed).
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq
load_state

id=$1
want=$2
limit=${3:-15}
end=$(( $(date +%s) + limit ))
while [ "$(date +%s)" -le "$end" ]; do
  got=$(curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq -r --arg id "$id" '.sessions[] | select(.id==$id) | .status')
  [ "$got" = "$want" ] && { echo "$id is $want"; exit 0; }
  sleep 0.1
done
echo "timed out: $id is '${got:-missing}', wanted $want" >&2
exit 1
