#!/usr/bin/env bash
SKILL_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
REPO=$(cd "$SKILL_DIR/../../.." && pwd)
STATE_DIR=$REPO/.scratch/verify-shell
STATE=$STATE_DIR/current.env
export EVIDENCE_ROOT=${MISHU_VERIFY_EVIDENCE_ROOT:-/Users/ling/code/llm-client/.work/verify-evidence/shell}
export APP=$REPO/apps/shell/build/Mishu.app
export BIN=$APP/Contents/MacOS/Mishu

load_state() {
  if [ ! -f "$STATE" ]; then
    echo "no verification run is active; start one with scripts/launch.sh" >&2
    exit 2
  fi
  # shellcheck disable=SC1090
  . "$STATE"
}

need() {
  for tool in "$@"; do
    command -v "$tool" >/dev/null 2>&1 || { echo "missing tool: $tool" >&2; exit 2; }
  done
}

shell_state() { jq -r ".$1" "$VERIFY_DATA/shell-state.json" 2>/dev/null; }

alive() { kill -0 "$1" 2>/dev/null; }

group_members() { ps -axo pid=,pgid= | awk -v g="$1" '$2 == g { print $1 }'; }

wait_until() {
  local seconds=$1
  shift
  local end=$((SECONDS + seconds))
  while [ "$SECONDS" -lt "$end" ]; do
    "$@" 2>/dev/null && return 0
    perl -e 'select(undef,undef,undef,0.2)'
  done
  return 1
}

listening_pid() { lsof -nP -iTCP:"$1" -sTCP:LISTEN -t 2>/dev/null | head -1; }

PASSES=0
FAILS=0
check() {
  local name=$1
  shift
  if "$@" >/dev/null 2>&1; then
    PASSES=$((PASSES + 1))
    echo "PASS $name" | tee -a "$VERIFY_EVID/drive.log"
  else
    FAILS=$((FAILS + 1))
    echo "FAIL $name" | tee -a "$VERIFY_EVID/drive.log"
  fi
}

proxy_url() { echo "http://127.0.0.1:$(shell_state proxyPort)"; }
