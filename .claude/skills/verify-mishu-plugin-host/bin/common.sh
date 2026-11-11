#!/usr/bin/env bash
set -euo pipefail

SKILL_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPO="$(cd "$SKILL_DIR/../../.." && pwd)"
PKG="$REPO/packages/plugin-host"
FIXTURES="$PKG/test/fixtures"
PLUGINS="$FIXTURES/plugins"
COMMON="$(cd "$(git -C "$REPO" rev-parse --path-format=absolute --git-common-dir)/.." && pwd)"
EVIDENCE_ROOT="${MISHU_EVIDENCE_ROOT:-$COMMON/.work/verify-evidence/plugin-host}"
CLI_TIMEOUT_SECONDS=30

die() {
  echo "error: $*" >&2
  exit 1
}

need_run_dir() {
  [[ -n "${RUN_DIR:-}" && -f "$RUN_DIR/meta.json" ]] || die "set RUN_DIR to the directory printed by bin/launch.sh"
}

run_cli() {
  local out="$1"
  shift
  OUT="$out"
  mkdir -p "$out"
  printf 'node packages/plugin-host/src/cli.ts %s\n' "$*" >"$out/command.txt"
  local pid watchdog rc=0
  (cd "$REPO" && exec node packages/plugin-host/src/cli.ts "$@") >"$out/report.json" 2>"$out/stderr.txt" &
  pid=$!
  (sleep "$CLI_TIMEOUT_SECONDS" && kill "$pid" 2>/dev/null) &
  watchdog=$!
  wait "$pid" || rc=$?
  kill "$watchdog" 2>/dev/null || true
  wait "$watchdog" 2>/dev/null || true
  echo "$rc" >"$out/exit-code.txt"
  return 0
}

check() {
  local out="$OUT" description="$1" filter="$2" result
  result="$(jq -r "def p(n): .plugins[] | select(.dir | endswith(\"/\" + n)); $filter" "$out/report.json" 2>&1)" || result="jq error: $result"
  if [[ "$result" == "true" ]]; then
    echo "PASS $description" | tee -a "$out/assertions.txt"
  else
    echo "FAIL $description (got: $result)" | tee -a "$out/assertions.txt"
    echo 1 >"$out/failed"
  fi
}

check_exit_code() {
  local out="$1" want="$2" got
  got="$(cat "$out/exit-code.txt")"
  if [[ "$got" == "$want" ]]; then
    echo "PASS exit code is $want" | tee -a "$out/assertions.txt"
  else
    echo "FAIL exit code is $want (got: $got)" | tee -a "$out/assertions.txt"
    echo 1 >"$out/failed"
  fi
}
