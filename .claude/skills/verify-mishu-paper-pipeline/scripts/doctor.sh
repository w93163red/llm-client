#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq python3
load_state

fail=0
check() {
  local label=$1; shift
  if "$@" >/dev/null 2>&1; then echo "ok    $label"; else echo "FAIL  $label"; fail=1; fi
}

check "recorded pid $MISHU_VERIFY_PID is alive" kill -0 "$MISHU_VERIFY_PID"
check "GET /api/agents lists fake as installed" \
  sh -c "curl -fsS $MISHU_VERIFY_URL/api/agents | jq -e '.agents[] | select(.id==\"fake\") | .installed'"
check "paper-pipeline is active" \
  sh -c "curl -fsS $MISHU_VERIFY_URL/api/plugins | jq -e '.plugins[] | select(.name==\"paper-pipeline\") | .state == \"active\"'"
check "the rail lists paper-pipeline/runs" \
  sh -c "curl -fsS $MISHU_VERIFY_URL/api/slots/rail.entry | jq -e '.entries | map(.plugin + \"/\" + .id) | index(\"paper-pipeline/runs\")'"
check "the settings point at the harness upstream and every role at fake" \
  sh -c "curl -fsS $MISHU_VERIFY_URL/api/paper/settings | jq -e '.settings.upstream == \"$MISHU_VERIFY_UPSTREAM\" and .settings.runAgent == \"fake\" and ([.settings.roles[]] | unique == [\"fake\"])'"
check "the harness loop.py and the real peer-review-drafting it calls are there" \
  test -f "$MISHU_VERIFY_UPSTREAM/skills/paper-pipeline/scripts/loop.py" -a -f "$MISHU_VERIFY_UPSTREAM/skills/peer-review-drafting/scripts/loop.py" -a -f "$MISHU_VERIFY_UPSTREAM/skills/peer-review-drafting/roles/enhancer.md"
check "the data dir, the skill library and every skill publish folder are inside the scratch folder" \
  node "$REPO/scripts/verify/isolation.ts" check "$MISHU_VERIFY_URL" "$MISHU_VERIFY_SCRATCH" "$MISHU_VERIFY_DATA"

echo "url:      $MISHU_VERIFY_URL"
echo "evidence: $MISHU_VERIFY_EVID"
exit $fail
