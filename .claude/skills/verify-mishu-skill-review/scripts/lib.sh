#!/usr/bin/env bash
. "$(dirname "${BASH_SOURCE[0]}")/../../../../scripts/verify/common.sh"
SKILL_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
REPO=$(cd "$SKILL_DIR/../../.." && pwd)
STATE_DIR=$REPO/.scratch/verify-skill-review
EVIDENCE_ROOT=$(evidence_root "$REPO" skill-review)
export EVIDENCE_ROOT

pass=0
failed=0

ok() { echo "PASS  $1" | tee -a "${SUMMARY:-/dev/null}"; pass=$((pass + 1)); }
bad() { echo "FAIL  $1${2:+ ($2)}" | tee -a "${SUMMARY:-/dev/null}"; failed=$((failed + 1)); }
check() { local what=$1; shift; if "$@" >/dev/null 2>&1; then ok "$what"; else bad "$what"; fi; }
expect() {
  local label=$1; shift
  local n=$# json filter
  json=${!n}
  filter=${*:n-1:1}
  local args=("${@:1:n-2}")
  if echo "$json" | jq -e ${args[@]+"${args[@]}"} "$filter" >/dev/null 2>&1; then ok "$label"; else bad "$label" "$(echo "$json" | head -c 300)"; fi
}
