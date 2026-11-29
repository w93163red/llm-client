#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq lsof ps
load_state

fail=0
check() {
  local label=$1; shift
  if "$@" >/dev/null 2>&1; then echo "ok    $label"; else echo "FAIL  $label"; fail=1; fi
}

check "recorded pid $MISHU_VERIFY_PID is alive" kill -0 "$MISHU_VERIFY_PID"
check "GET /api/agents lists fake as installed" \
  sh -c "curl -fsS $MISHU_VERIFY_URL/api/agents | jq -e '.agents[] | select(.id==\"fake\") | .installed'"
check "agent-comms contributes the Tasks and Messages panel tabs" \
  sh -c "curl -fsS $MISHU_VERIFY_URL/api/slots/panel.tab | jq -e '[.entries[] | select(.plugin == \"agent-comms\") | .id] | sort == [\"messages\", \"tasks\"]'"
check "GET /api/comms/teams answers with a teams array" \
  sh -c "curl -fsS $MISHU_VERIFY_URL/api/comms/teams | jq -e '.teams | type == \"array\"'"
check "GET /api/comms/messages answers with a messages array" \
  sh -c "curl -fsS $MISHU_VERIFY_URL/api/comms/messages | jq -e '.messages | type == \"array\"'"
check "the data dir, the skill library and every skill publish folder are inside the scratch folder" \
  node "$REPO/scripts/verify/isolation.ts" check "$MISHU_VERIFY_URL" "$MISHU_VERIFY_SCRATCH" "$MISHU_VERIFY_DATA"
loop=$("$(dirname "$0")/loopback-port.sh" 2>/dev/null)
check "the server process tree listens on a loopback MCP port (${loop:-none}) besides the API port" test -n "$loop"
check "the loopback port is bound to 127.0.0.1 only" \
  sh -c "lsof -nP -iTCP:$loop -sTCP:LISTEN | grep -q '127.0.0.1:$loop'"

echo "url:      $MISHU_VERIFY_URL"
echo "evidence: $MISHU_VERIFY_EVID"
exit $fail
