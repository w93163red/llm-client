#!/usr/bin/env bash
SKILL_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
REPO=$(cd "$SKILL_DIR/../../.." && pwd)
STATE_DIR=$REPO/.scratch/verify-server
STATE=$STATE_DIR/current.env
COMMON=$(cd "$(git -C "$REPO" rev-parse --path-format=absolute --git-common-dir)/.." && pwd)
EVIDENCE_ROOT=${MISHU_VERIFY_EVIDENCE_ROOT:-$COMMON/.work/verify-evidence/server}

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

descendants() {
  local pid
  for pid in $(pgrep -P "$1" 2>/dev/null); do descendants "$pid"; echo "$pid"; done
}

stop_tree() {
  local victims pid alive
  if ! ps -o command= -p "$1" 2>/dev/null | grep -q 'dev:server'; then
    echo "pid $1 is not our npm run dev:server any more; leaving it alone" >&2
    return 0
  fi
  victims=$(descendants "$1"; echo "$1")
  for pid in $victims; do kill "$pid" 2>/dev/null || true; done
  for _ in $(seq 1 50); do
    alive=0
    for pid in $victims; do kill -0 "$pid" 2>/dev/null && alive=1; done
    [ "$alive" = 0 ] && break
    sleep 0.1
  done
  for pid in $victims; do kill -9 "$pid" 2>/dev/null || true; done
  echo "$victims"
}
