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

owner=$(lsof -nP -iTCP:"$MISHU_VERIFY_PORT" -sTCP:LISTEN -t 2>/dev/null | head -1)
is_ours() {
  local pid=$owner
  while [ -n "$pid" ] && [ "$pid" != 1 ] && [ "$pid" != 0 ]; do
    [ "$pid" = "$MISHU_VERIFY_PID" ] && return 0
    pid=$(ps -o ppid= -p "$pid" 2>/dev/null | tr -d ' ')
  done
  return 1
}
check "port $MISHU_VERIFY_PORT is listened on by our process tree (listener pid ${owner:-none})" is_ours

agents=$(curl -fsS "$MISHU_VERIFY_URL/api/agents" 2>/dev/null)
check "GET /api/agents answers" test -n "$agents"
check "registry lists claude, codex, opencode, dsh, pi and fake" \
  sh -c "echo '$agents' | jq -e '[.agents[].id] == [\"claude\",\"codex\",\"opencode\",\"dsh\",\"pi\",\"fake\"]'"
check "fake agent is installed" sh -c "echo '$agents' | jq -e '.agents[] | select(.id==\"fake\") | .installed'"
check "the data dir, the skill library and every skill publish folder are inside the scratch folder" \
  node "$REPO/scripts/verify/isolation.ts" check "$MISHU_VERIFY_URL" "$MISHU_VERIFY_SCRATCH" "$MISHU_VERIFY_DATA"
check "server log names our data dir" grep -qF "$MISHU_VERIFY_DATA" "$MISHU_VERIFY_EVID/server.log"
check "unknown routes answer 404 JSON" sh -c "curl -s -o /dev/null -w '%{http_code}' $MISHU_VERIFY_URL/api/nope | grep -qx 404"

check "a pty can spawn a shell (the native module loads and spawn-helper is executable)" \
  sh -c "cd '$REPO' && node -e 'const p=require(\"@lydell/node-pty\");const t=p.spawn(\"/bin/sh\",[\"-c\",\"exit 0\"],{});t.onExit((e)=>process.exit(e.exitCode))'"

echo "url:      $MISHU_VERIFY_URL"
echo "evidence: $MISHU_VERIFY_EVID"
exit $fail
