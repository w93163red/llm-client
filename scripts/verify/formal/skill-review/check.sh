#!/usr/bin/env bash
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
. "$here/../../common.sh"
out="$(evidence_root "$here" formal-skill-review)/$(date +%Y%m%d-%H%M%S)"
mkdir -p "$out"
git -C "$here" rev-parse HEAD >"$out/commit.txt"
echo "TLC output: $out"

expect() {
  case "$1" in
    regression | regression-threshold-2 | failed-turn-is-due | inline-runs-after-interruption | inline-failure | message-during-conclude | job-queued-during-review | close-before-side-turn) echo pass ;;
    break-reset-after-snapshot) echo ReviewNeverLost ;;
    break-restore-at-end) echo ReviewNeverLost ;;
    break-no-restore-agent-cancel) echo ReviewNeverLost ;;
    break-no-cancel-after-start) echo UserMessageWins ;;
    break-no-running-guard) echo AtMostOneReview ;;
    break-cancel-in-conclude) echo NoRepeatReview ;;
    break-inline-ignores-interruption) echo UserMessageWins ;;
    break-close-ignores-starting-side) echo CloseCancelsSideTurn ;;
    break-inline-failure-not-restored) echo ReviewNeverLost ;;
    break-inline-starts-while-busy) echo NoRepeatReview ;;
    break-keep-timer-on-close) echo CloseClearsTimer ;;
    break-no-timer) echo QueuedJobStarts ;;
    break-source-ignores-running | break-pump-ignores-source) echo SourceExcludesReview ;;
    break-snapshot-fail-not-restored) echo ReviewNeverLost ;;
    *) echo unknown ;;
  esac
}

result() {
  if grep -q 'Model checking completed. No error has been found.' "$1"; then
    echo pass
  elif grep -q 'Temporal properties were violated' "$1"; then
    sed -n 's/^PROPERTIES //p' "$2"
  else
    sed -n 's/^Error: Invariant \([A-Za-z]*\) is violated\.$/\1/p' "$1" | head -n 1 | grep . || echo error
  fi
}

failed=0
for cfg in "$here"/cfg/*.cfg; do
  name=$(basename "$cfg" .cfg)
  log="$out/$name.out"
  "$here/../tlc.sh" "$here/SkillReview.tla" "$cfg" >"$log" 2>&1 || true
  want=$(expect "$name")
  got=$(result "$log" "$cfg")
  if [ "$got" = "$want" ]; then
    printf 'ok    %-42s %s\n' "$name" "$got"
  else
    printf 'FAIL  %-42s expected %s, got %s (see %s)\n' "$name" "$want" "$got" "$log"
    failed=1
  fi
done
exit "$failed"
