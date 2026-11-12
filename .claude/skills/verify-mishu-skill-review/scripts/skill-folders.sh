#!/usr/bin/env bash
# Plants uniquely named probe skills in every candidate skills folder of Claude Code and Codex,
# asks each real adapter which skills it lists for a new session (no model turn), then removes them.
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need node git

PREFIX=mishu-probe
BASE=$REPO/.scratch/skill-folders
PROJECT=$BASE/project
LINKED=$BASE/linked
HOME_DIR=${HOME:?}
CLAUDE_HOME=${CLAUDE_CONFIG_DIR:-$HOME_DIR/.claude}
CODEX_HOME_DIR=${CODEX_HOME:-$HOME_DIR/.codex}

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

plant() {
  mkdir -p "$1"
  printf -- '---\nname: %s\ndescription: Probe skill, planted by verify-mishu-skill-review. Ignore it.\n---\nProbe.\n' "$(basename "$1")" >"$1/SKILL.md"
}

setup() {
  rm -rf "$BASE"
  mkdir -p "$PROJECT" "$LINKED"
  git -C "$PROJECT" init -q
  for dir in "${PLANTS[@]}"; do plant "$dir"; done
  for link in "${LINKS[@]}"; do
    plant "$LINKED/$(basename "$link")"
    mkdir -p "$(dirname "$link")"
    ln -s "$LINKED/$(basename "$link")" "$link"
  done
}

cleanup() {
  for dir in "${PLANTS[@]}"; do rm -rf "$dir"; done
  for link in "${LINKS[@]}"; do rm -f "$link"; done
  rm -rf "$BASE"
}

probe() {
  local out
  out=$EVIDENCE_ROOT/folders-$(date +%Y%m%d-%H%M%S)
  mkdir -p "$out"
  for agent in claude codex; do
    (cd "$REPO" && node .claude/skills/verify-mishu-skill-review/scripts/skills-seen.ts "$agent" "$PROJECT" "$PREFIX") | tee -a "$out/seen.jsonl"
  done
  echo "evidence: $out"
}

case "${1:-}" in
  setup) setup ;;
  probe) probe ;;
  cleanup) cleanup ;;
  all) trap cleanup EXIT; setup; probe ;;
  *) echo "usage: skill-folders.sh setup|probe|cleanup|all" >&2; exit 2 ;;
esac
