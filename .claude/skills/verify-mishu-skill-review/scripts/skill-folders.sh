#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need node git

PREFIX=mishu-probe
BASE=${MISHU_SKILL_FOLDERS_BASE:-$REPO/.scratch/skill-folders}
PROJECT=$BASE/project
LINKED=$BASE/linked
LOGIN_HOME=${HOME:?}

if [ "${MISHU_VERIFY_REAL_FOLDERS:-}" = 1 ]; then
  HOME_DIR=$LOGIN_HOME
  CLAUDE_HOME=${CLAUDE_CONFIG_DIR:-$HOME_DIR/.claude}
  CODEX_HOME_DIR=${CODEX_HOME:-$HOME_DIR/.codex}
  PROBE_ENV=()
else
  HOME_DIR=$BASE/home
  CLAUDE_HOME=$HOME_DIR/.claude
  CODEX_HOME_DIR=$HOME_DIR/.codex
  PROBE_ENV=()
  while IFS= read -r pair; do PROBE_ENV+=("$pair"); done < <(isolation_cli env "$BASE")
fi

PLANTS=(
  "$CLAUDE_HOME/skills/$PREFIX-user-claude"
  "$HOME_DIR/.agents/skills/$PREFIX-user-agents"
  "$CODEX_HOME_DIR/skills/$PREFIX-user-codexhome"
  "$PROJECT/.claude/skills/$PREFIX-project-claude"
  "$PROJECT/.agents/skills/$PREFIX-project-agents"
  "$PROJECT/.codex/skills/$PREFIX-project-codex"
)
LINKS=(
  "$CLAUDE_HOME/skills/$PREFIX-link-claude"
  "$HOME_DIR/.agents/skills/$PREFIX-link-agents"
)
LOGIN_LINKS=()
if [ "${MISHU_VERIFY_REAL_FOLDERS:-}" != 1 ]; then
  LOGIN_LINKS=(
    "$HOME_DIR/Library/Keychains|$LOGIN_HOME/Library/Keychains"
    "$HOME_DIR/.codex/auth.json|$LOGIN_HOME/.codex/auth.json"
  )
fi

plant() {
  mkdir -p "$1"
  printf -- '---\nname: %s\ndescription: Probe skill, planted by verify-mishu-skill-review. Ignore it.\n---\nProbe.\n' "$(basename "$1")" >"$1/SKILL.md"
}

link_logins() {
  local pair link target
  for pair in ${LOGIN_LINKS[@]+"${LOGIN_LINKS[@]}"}; do
    link=${pair%%|*}
    target=${pair#*|}
    [ -e "$target" ] || continue
    mkdir -p "$(dirname "$link")"
    ln -s "$target" "$link"
  done
}

setup() {
  rm -rf "$BASE"
  mkdir -p "$PROJECT" "$LINKED" "$HOME_DIR"
  git -C "$PROJECT" init -q
  for dir in "${PLANTS[@]}"; do plant "$dir"; done
  for link in "${LINKS[@]}"; do
    plant "$LINKED/$(basename "$link")"
    mkdir -p "$(dirname "$link")"
    ln -s "$LINKED/$(basename "$link")" "$link"
  done
  link_logins
}

cleanup() {
  for dir in "${PLANTS[@]}"; do rm -rf "$dir"; done
  for link in "${LINKS[@]}"; do rm -f "$link"; done
  for pair in ${LOGIN_LINKS[@]+"${LOGIN_LINKS[@]}"}; do rm -f "${pair%%|*}"; done
  rm -rf "$BASE"
}

probe() {
  local out
  out=$EVIDENCE_ROOT/folders-$(date +%Y%m%d-%H%M%S)
  mkdir -p "$out"
  for agent in claude codex; do
    (cd "$REPO" && env ${PROBE_ENV[@]+"${PROBE_ENV[@]}"} node .claude/skills/verify-mishu-skill-review/scripts/skills-seen.ts "$agent" "$PROJECT" "$PREFIX") | tee -a "$out/seen.jsonl"
  done
  echo "evidence: $out"
}

case "${1:-}" in
  setup) setup ;;
  probe) probe ;;
  cleanup) cleanup ;;
  all) trap cleanup EXIT; setup; probe ;;
  *) echo "usage: [MISHU_VERIFY_REAL_FOLDERS=1] skill-folders.sh setup|probe|cleanup|all" >&2; exit 2 ;;
esac
