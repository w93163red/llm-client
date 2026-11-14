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
check() { local what=$1; shift; if "$@" >/dev/null; then ok "$what"; else bad "$what"; fi; }
expect() {
  local label=$1; shift
  local n=$# json filter
  json=${!n}
  filter=${*:n-1:1}
  local args=("${@:1:n-2}")
  if echo "$json" | jq -e ${args[@]+"${args[@]}"} "$filter" >/dev/null 2>&1; then ok "$label"; else bad "$label" "$(echo "$json" | head -c 300)"; fi
}

PAPER_SRC=${MISHU_PAPER_WRITING_SRC:-$HOME/.zcode/skills/paper-writing}
PAPER_BACKUP=${MISHU_PAPER_WRITING_BACKUP:-$EVIDENCE_ROOT/../../skill-backups/paper-writing-20261113}
REAL_CLONE=${MISHU_PAPER_AUTO_RESEARCH_DIR:-$HOME/code/paper-auto-research}

user_folders_state() {
  echo "paper-auto-research HEAD: $(git -C "$REAL_CLONE" rev-parse HEAD 2>&1)"
  echo "paper-auto-research status:"
  GIT_OPTIONAL_LOCKS=0 git -C "$REAL_CLONE" status --porcelain 2>&1
  echo "paper-writing against its backup:"
  if [ -d "$PAPER_SRC" ] && [ -d "$PAPER_BACKUP" ]; then diff -r "$PAPER_SRC" "$PAPER_BACKUP" 2>&1 && echo identical; else echo "not checked (no folder or no backup)"; fi
}

guard_user_folders() {
  if [ "$1" = before ]; then
    user_folders_state >"$MISHU_VERIFY_EVID/user-folders-before.txt"
  else
    user_folders_state >"$MISHU_VERIFY_EVID/user-folders-after.txt"
    if diff "$MISHU_VERIFY_EVID/user-folders-before.txt" "$MISHU_VERIFY_EVID/user-folders-after.txt" >"$MISHU_VERIFY_EVID/user-folders.diff"; then ok "the user's paper-auto-research clone and paper-writing folder are as they were before the run"; else bad "a folder of the user changed during the run" "$(head -c 200 "$MISHU_VERIFY_EVID/user-folders.diff")"; fi
  fi
}
