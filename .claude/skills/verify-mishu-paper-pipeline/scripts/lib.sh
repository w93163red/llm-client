#!/usr/bin/env bash
. "$(dirname "${BASH_SOURCE[0]}")/../../../../scripts/verify/common.sh"
SKILL_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
REPO=$(cd "$SKILL_DIR/../../.." && pwd)
STATE_DIR=$REPO/.scratch/verify-paper-pipeline
EVIDENCE_ROOT=$(evidence_root "$REPO" paper-pipeline)
export EVIDENCE_ROOT
ROLE_HOOK=$SKILL_DIR/scripts/canned-role.ts
STAGES=${MISHU_PAPER_UPSTREAM:-$HOME/.worktrees/paper-auto-research-stages}
PIPELINE=$STAGES/skills/research-pipeline

# Starts the server in the background with the recorded data dir and port, records its pid in the state file, and waits for it.
serve() {
  local log=$1
  MISHU_DATA_DIR="$MISHU_VERIFY_DATA" MISHU_PORT="$MISHU_VERIFY_PORT" MISHU_FAKE_PROMPT_HOOK="$ROLE_HOOK" MISHU_PAPER_CANNED="$PIPELINE/scripts" \
    MISHU_PAPER_HARNESS="$MISHU_VERIFY_SCRATCH/scenario.json" MISHU_PAPER_HARNESS_STATE="$MISHU_VERIFY_SCRATCH/harness-state" \
    isolated_run "$MISHU_VERIFY_SCRATCH" npm run dev:server >"$log" 2>&1 &
  MISHU_VERIFY_PID=$!
  sed -i '' '/^export MISHU_VERIFY_PID=/d' "$STATE_DIR/current.env"
  echo "export MISHU_VERIFY_PID=$MISHU_VERIFY_PID" >>"$STATE_DIR/current.env"
  await_server "$MISHU_VERIFY_URL/api/agents" "$MISHU_VERIFY_PID" "$log"
}
