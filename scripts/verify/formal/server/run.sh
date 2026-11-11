#!/usr/bin/env bash
# Usage: scripts/verify/formal/server/run.sh [--mutants]
set -euo pipefail
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
REPO=$(cd "$HERE/../../../.." && pwd)
. "$REPO/scripts/verify/common.sh"
TLC=$REPO/scripts/verify/formal/tlc.sh
OUT=$(evidence_root "$REPO" formal-server)/$(date +%Y%m%d-%H%M%S)
mkdir -p "$OUT"
mismatches=0

report() {
  local label=$1 expect=$2 got=$3 log=$4
  if [ "$got" = "$expect" ]; then
    printf 'ok        %-34s %s\n' "$label" "$got"
  else
    printf 'MISMATCH  %-34s expected %s, got %s (%s)\n' "$label" "$expect" "$got" "$log"
    mismatches=$((mismatches + 1))
  fi
}

tlc_outcome() {
  local log=$1 violated
  if grep -q 'No error has been found' "$log"; then
    echo pass
  elif violated=$(grep -m1 -oE 'Invariant [A-Za-z]+ is violated|Action property [A-Za-z]+ is violated|Temporal properties were violated' "$log"); then
    echo "fail ($violated)"
  else
    echo "error"
  fi
}

check_tlc() {
  local label=$1 spec=$2 cfg=$3 expect=$4
  local log="$OUT/$label.out"
  "$TLC" "$spec" "$cfg" >"$log" 2>&1 || true
  report "$label" "$expect" "$(tlc_outcome "$log")" "$log"
}

check_prop() {
  local label=$1 file=$2 expect=$3 got=pass
  local log="$OUT/$label.out"
  (cd "$REPO" && npx vitest run --config "$HERE/vitest.config.ts" "$HERE/$file") >"$log" 2>&1 || got=fail
  report "$label" "$expect" "$got" "$log"
}

# A mutant is checked against the one property it is meant to break, so each
# property is seen failing at least once.
mutant() {
  local label=$1 spec=$2 base=$3 target=$4 expect=$5 before=$6 after=$7
  local dir="$OUT/mutants/$label"
  node "$HERE/mutate.ts" "$HERE/$spec" "$dir" "$before" "$after"
  {
    sed -n '/^INVARIANTS/q;/^PROPERTIES/q;p' "$HERE/$base"
    echo "$target"
    grep '^CHECK_DEADLOCK' "$HERE/$base" || true
  } >"$dir/$base"
  check_tlc "mutant $label" "$dir/$spec" "$dir/$base" "$expect"
}

echo "evidence: $OUT"
check_tlc ServerEvents "$HERE/ServerEvents.tla" "$HERE/ServerEvents.cfg" pass
check_tlc "ServerEvents F1" "$HERE/ServerEvents.tla" "$HERE/ServerEvents.F1.cfg" 'fail (Invariant SessionSurvives is violated)'
check_tlc PermissionLifecycle "$HERE/PermissionLifecycle.tla" "$HERE/PermissionLifecycle.cfg" pass
check_tlc "PermissionLifecycle F2" "$HERE/PermissionLifecycle.tla" "$HERE/PermissionLifecycle.F2.cfg" 'fail (Invariant NoneLeftPending is violated)'
check_tlc PermissionCooperative "$HERE/PermissionLifecycle.tla" "$HERE/PermissionCooperative.cfg" pass
check_tlc "PermissionCooperative F3" "$HERE/PermissionLifecycle.tla" "$HERE/PermissionCooperative.F3.cfg" 'fail (Temporal properties were violated)'
check_prop resume.prop resume.prop.ts pass
check_prop "survives.prop F1" survives.prop.ts fail

if [ "${1:-}" = --mutants ]; then
  mutant epoch-ignored ServerEvents.tla ServerEvents.cfg 'INVARIANT OneEpoch' 'fail (Invariant OneEpoch is violated)' \
    '    ELSE IF cursor.e # epoch THEN [after |-> 0, reset |-> TRUE]' ''
  mutant epoch-reused ServerEvents.tla ServerEvents.cfg 'INVARIANT Agrees' 'fail (Invariant Agrees is violated)' \
    "/\\ epoch' = epoch + 1" "/\\ epoch' = epoch"
  mutant cursor-ignored ServerEvents.tla ServerEvents.cfg 'INVARIANT GapFree' 'fail (Invariant GapFree is violated)' \
    'Replay(st.after)' 'Replay(0)'
  mutant no-live-frame ServerEvents.tla ServerEvents.cfg 'INVARIANT CaughtUp' 'fail (Invariant CaughtUp is violated)' \
    'THEN Append(outbox, Frame("event", epoch, Len(log) + 1, nextId))' 'THEN outbox'
  mutant no-reset-frame ServerEvents.tla ServerEvents.cfg 'INVARIANT GapFree' 'fail (Invariant GapFree is violated)' \
    'IF st.reset THEN <<ResetFrame>>' 'IF FALSE THEN <<ResetFrame>>'
  mutant unchained-writes ServerEvents.tla ServerEvents.cfg 'PROPERTY RestartKeepsPrefix' 'fail (Action property RestartKeepsPrefix is violated)' \
    "disk' = Append(disk, [id |-> Head(queue), whole |-> TRUE])
    /\\ queue' = Tail(queue)" "disk' = Append(disk, [id |-> queue[Len(queue)], whole |-> TRUE])
    /\\ queue' = SubSeq(queue, 1, Len(queue) - 1)"
  mutant fix-torn-tail ServerEvents.tla ServerEvents.F1.cfg 'INVARIANT SessionSurvives' pass \
    "/\\ disk' = crashed" "/\\ disk' = SelectSeq(crashed, LAMBDA line : line.whole)"
  mutant answer-twice PermissionLifecycle.tla PermissionCooperative.cfg 'INVARIANT AnsweredAtMostOnce' 'fail (Invariant AnsweredAtMostOnce is violated)' \
    "/\\ pending' = pending \\ S" "/\\ pending' = pending"
  mutant prompt-while-running PermissionLifecycle.tla PermissionCooperative.cfg 'INVARIANT OnePromptAtATime' 'fail (Invariant OnePromptAtATime is violated)' \
    '/\ status \in {"idle", "failed"}' '/\ status \in {"idle", "failed", "running"}'
  mutant fail-keeps-pending PermissionLifecycle.tla PermissionCooperative.cfg 'INVARIANT NoneLeftPending' 'fail (Invariant NoneLeftPending is violated)' \
    "THEN /\\ ResolveAll(pending)" "THEN /\\ ResolveAll({})"
  mutant fix-late-requests PermissionLifecycle.tla PermissionLifecycle.F2.cfg 'INVARIANT NoneLeftPending' pass \
    'IN IF status \in Busy' 'IN IF status \in Busy /\ ~stopped'
  mutant fix-late-requests-stop PermissionLifecycle.tla PermissionCooperative.F3.cfg 'PROPERTY StopEndsTurn' pass \
    'IN IF status \in Busy' 'IN IF status \in Busy /\ ~stopped'
fi

if [ "$mismatches" -gt 0 ]; then
  echo "$mismatches check(s) differ from the expected outcome; see the logs above" >&2
  exit 1
fi
echo "every check matches: F1, F2 and F3 are the known findings; everything else passes"
