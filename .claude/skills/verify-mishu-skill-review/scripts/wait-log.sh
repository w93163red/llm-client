#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq
load_state

want=$1
limit=${2:-20}
end=$(( $(date +%s) + limit ))
while [ "$(date +%s)" -le "$end" ]; do
  got=$(curl -fsS "$MISHU_VERIFY_URL/api/skill-review/log" | jq '.entries | length')
  [ "$got" -ge "$want" ] && { echo "log has $got entries"; exit 0; }
  sleep 0.2
done
echo "timed out: log has ${got:-0} entries, wanted $want" >&2
exit 1
