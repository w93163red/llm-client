#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq lsof ps
load_state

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

settings=$(curl -fsS "$MISHU_VERIFY_URL/api/skill-review/settings" 2>/dev/null)
check "GET /api/skill-review/settings answers" test -n "$settings"
settings_has() { printf '%s' "$settings" | jq -e "$@"; }
check "defaults are on, 15 calls, inline" settings_has '.settings | .enabled == true and .threshold == 15 and .style == "inline"'
check "library lives under our data dir" settings_has --arg lib "$MISHU_VERIFY_DATA/skills" '.settings.library == $lib'
check "publishTo names three agent folders: Claude, the shared agents folder and Pi" settings_has --arg pi "$MISHU_VERIFY_SCRATCH/home/.pi/agent/skills" '.settings.publishTo | length == 3 and .[2] == $pi'
check "the ownership registry of the user is the scratch one, not the real one" settings_has --arg reg "$MISHU_VERIFY_SCRATCH/home/.claude/state/skill-provenance.json" '.settings.userRegistry == $reg'
check "the skill sources sync every 6 hours by default" settings_has '.settings.sourceSyncHours == 6'
check "GET /api/skill-review/sources answers with a list" sh -c "curl -fsS $MISHU_VERIFY_URL/api/skill-review/sources | jq -e '.sources | type == \"array\"'"
check "the writing skill is paper-writing" settings_has '.settings.writingSkill == "paper-writing"'
check "GET /api/skill-review/snapshots answers" sh -c "curl -fsS $MISHU_VERIFY_URL/api/skill-review/snapshots | jq -e '.snapshots | type == \"array\"'"
check "the data dir, the skill library and every skill publish folder are inside the scratch folder (or the real folders MISHU_VERIFY_REAL_FOLDERS=1 asked for)" \
  node "$REPO/scripts/verify/isolation.ts" check "$MISHU_VERIFY_URL" "$MISHU_VERIFY_SCRATCH" "$MISHU_VERIFY_DATA"
check "skill-review plugin is active in the settings.section slot" sh -c "curl -fsS $MISHU_VERIFY_URL/api/slots/settings.section | jq -e '.entries[0].plugin == \"skill-review\"'"
check "fake agent is installed" sh -c "curl -fsS $MISHU_VERIFY_URL/api/agents | jq -e '.agents[] | select(.id==\"fake\") | .installed'"
check "server log names our data dir" grep -qF "$MISHU_VERIFY_DATA" "$MISHU_VERIFY_EVID/server.log"

echo "url:      $MISHU_VERIFY_URL"
echo "evidence: $MISHU_VERIFY_EVID"
echo "fork support in the fake agent: $MISHU_VERIFY_FORK"
[ "$failed" = 0 ]
