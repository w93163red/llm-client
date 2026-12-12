#!/usr/bin/env bash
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
  (cd "$REPO" && bunx vitest run --config "$HERE/vitest.config.ts" "$HERE/$file") >"$log" 2>&1 || got=fail
  report "$label" "$expect" "$got" "$log"
}

mutant() {
  local label=$1 spec=$2 base=$3 target=$4 expect=$5
  shift 5
  local dir="$OUT/mutants/$label"
  node "$HERE/mutate.ts" "$HERE/$spec" "$dir" "$@"
  {
    sed -n '/^INVARIANTS/q;/^PROPERTIES/q;p' "$HERE/$base"
    echo "$target"
    grep '^CHECK_DEADLOCK' "$HERE/$base" || true
  } >"$dir/$base"
  check_tlc "mutant $label" "$dir/$spec" "$dir/$base" "$expect"
}

echo "evidence: $OUT"
check_tlc ServerEvents "$HERE/ServerEvents.tla" "$HERE/ServerEvents.cfg" pass
check_tlc PermissionLifecycle "$HERE/PermissionLifecycle.tla" "$HERE/PermissionLifecycle.cfg" pass
check_tlc PermissionCooperative "$HERE/PermissionLifecycle.tla" "$HERE/PermissionCooperative.cfg" pass
check_prop resume.prop resume.prop.ts pass
check_prop survives.prop survives.prop.ts pass
check_prop gate.prop gate.prop.ts pass
check_prop branch.prop branch.prop.ts pass

if [ "${1:-}" = --mutants ]; then
  mutant epoch-ignored ServerEvents.tla ServerEvents.cfg 'INVARIANT OneEpoch' 'fail (Invariant OneEpoch is violated)' \
    '    ELSE IF cursor.e # epoch THEN [after |-> 0, reset |-> TRUE]' ''
  mutant epoch-reused ServerEvents.tla ServerEvents.cfg 'INVARIANT Agrees' 'fail (Invariant Agrees is violated)' \
    "/\\ epoch' = epoch + 1" "/\\ epoch' = epoch"
  mutant cursor-ignored ServerEvents.tla ServerEvents.cfg 'INVARIANT GapFree' 'fail (Invariant GapFree is violated)' \
    'Replay(st.after)' 'Replay(0)'
  mutant no-live-frame ServerEvents.tla ServerEvents.cfg 'INVARIANT CaughtUp' 'fail (Invariant CaughtUp is violated)' \
    'THEN Append(unreceivedFrames, Frame("event", epoch, Len(log) + 1, nextRecordId))' 'THEN unreceivedFrames'
  mutant no-reset-frame ServerEvents.tla ServerEvents.cfg 'INVARIANT GapFree' 'fail (Invariant GapFree is violated)' \
    'IF st.reset THEN <<ResetFrame>>' 'IF FALSE THEN <<ResetFrame>>'
  mutant unchained-writes ServerEvents.tla ServerEvents.cfg 'PROPERTY RestartKeepsPrefix' 'fail (Action property RestartKeepsPrefix is violated)' \
    "disk' = Append(disk, [id |-> Head(unwrittenIds), whole |-> TRUE, bad |-> FALSE])
    /\\ unwrittenIds' = Tail(unwrittenIds)" "disk' = Append(disk, [id |-> unwrittenIds[Len(unwrittenIds)], whole |-> TRUE, bad |-> FALSE])
    /\\ unwrittenIds' = SubSeq(unwrittenIds, 1, Len(unwrittenIds) - 1)"
  mutant torn-tail-kept ServerEvents.tla ServerEvents.cfg 'INVARIANT OneMarkerPerCorruption' 'fail (Invariant OneMarkerPerCorruption is violated)' \
    'cut == SelectSeq(crashed, LAMBDA line : line.whole)' 'cut == crashed'
  mutant damaged-line-dropped ServerEvents.tla ServerEvents.cfg 'PROPERTY RestartKeepsPrefix' 'fail (Action property RestartKeepsPrefix is violated)' \
    "/\\ log' = [i \\in 1..(IF n > 0 /\\ ~repaired[n].whole THEN n - 1 ELSE n) |-> repaired[i].id]" \
    "/\\ log' = SelectSeq([i \\in 1..(IF n > 0 /\\ ~repaired[n].whole THEN n - 1 ELSE n) |-> repaired[i].id], LAMBDA id : id # Marker)"
  mutant damaged-line-uncounted ServerEvents.tla ServerEvents.cfg 'INVARIANT OneMarkerPerCorruption' 'fail (Invariant OneMarkerPerCorruption is violated)' \
    "/\\ corruptions' = IF hit > 0 THEN corruptions + 1 ELSE corruptions" "/\\ corruptions' = corruptions"
  mutant answer-twice PermissionLifecycle.tla PermissionCooperative.cfg 'INVARIANT AnsweredAtMostOnce' 'fail (Invariant AnsweredAtMostOnce is violated)' \
    "/\\ pending' = pending \\ S" "/\\ pending' = pending"
  mutant prompt-while-running PermissionLifecycle.tla PermissionCooperative.cfg 'INVARIANT OnePromptAtATime' 'fail (Invariant OnePromptAtATime is violated)' \
    '/\ status \in {"idle", "failed"}' '/\ status \in {"idle", "failed", "running"}' \
    '/\ status \in {"idle", "failed", "closed"}' '/\ status \in {"idle", "failed", "closed", "running"}'
  mutant fail-keeps-pending PermissionLifecycle.tla PermissionCooperative.cfg 'INVARIANT NoneLeftPending' 'fail (Invariant NoneLeftPending is violated)' \
    "promptsInFlight > 0
       THEN /\\ ResolveAll(pending)" "promptsInFlight > 0
       THEN /\\ ResolveAll({})"
  mutant late-request-stored PermissionLifecycle.tla PermissionCooperative.cfg 'PROPERTY StopEndsTurn' 'fail (Temporal properties were violated)' \
    'IN IF status \in Busy /\ ~stoppedThisTurn' 'IN IF TRUE'
  mutant late-request-appended PermissionLifecycle.tla PermissionCooperative.cfg 'INVARIANT NoOutputAfterStop' 'fail (Invariant NoOutputAfterStop is violated)' \
    'IN IF status \in Busy /\ ~stoppedThisTurn' 'IN IF TRUE'
  mutant late-update-appended PermissionLifecycle.tla PermissionCooperative.cfg 'INVARIANT NoOutputAfterStop' 'fail (Invariant NoOutputAfterStop is violated)' \
    "log' = IF stoppedThisTurn THEN log ELSE Append(log, Msg(\"output\", 0))" "log' = Append(log, Msg(\"output\", 0))"
  mutant stop-keeps-pending PermissionLifecycle.tla PermissionLifecycle.cfg 'INVARIANT NoneLeftPending' 'fail (Invariant NoneLeftPending is violated)' \
    "/\\ pending' = {}
    /\\ log' = log \\o Resolved(pending)" "/\\ pending' = pending
    /\\ log' = log"
  mutant stop-leaves-turn-running PermissionLifecycle.tla PermissionCooperative.cfg 'PROPERTY StopEndsTurn' 'fail (Temporal properties were violated)' \
    "/\\ status' = \"idle\"
    /\\ stoppedThisTurn' = TRUE" "/\\ status' = AfterResolve(pending)
    /\\ stoppedThisTurn' = TRUE"
  mutant stop-not-idle-at-once PermissionLifecycle.tla PermissionCooperative.cfg 'PROPERTY StoppedIsIdleAtOnce' 'fail (Action property StoppedIsIdleAtOnce is violated)' \
    "/\\ status' = \"idle\"
    /\\ stoppedThisTurn' = TRUE" "/\\ status' = AfterResolve(pending)
    /\\ stoppedThisTurn' = TRUE"
  mutant prompt-before-stopped-answered PermissionLifecycle.tla PermissionCooperative.cfg 'INVARIANT OnePromptAtATime' 'fail (Invariant OnePromptAtATime is violated)' \
    '/\ ~promptWaiting
    /\ ~stoppedThisTurn' '/\ ~promptWaiting' \
    '/\ status \in {"idle", "failed"}
    /\ ~stoppedThisTurn' '/\ status \in {"idle", "failed"}'
  mutant live-ensured-before-stopped-awaited PermissionLifecycle.tla PermissionLifecycle.cfg 'PROPERTY NextPromptStarts' 'fail (Action property NextPromptStarts is violated)' \
    '/\ ~promptWaiting
    /\ ~stoppedThisTurn' '/\ ~promptWaiting'
  mutant stop-drops-queue PermissionLifecycle.tla PermissionCooperative.cfg 'PROPERTY QueueKeptThroughStop' 'fail (Action property QueueKeptThroughStop is violated)' \
    "/\\ UNCHANGED <<agentToMishu, agentTurn, agentAwaitedAnswers, alive, promptsInFlight, promptsSent, nextRequestId, updatesSent, promptWaiting, queued>>" "/\\ queued' = 0
    /\\ UNCHANGED <<agentToMishu, agentTurn, agentAwaitedAnswers, alive, promptsInFlight, promptsSent, nextRequestId, updatesSent, promptWaiting>>"
  mutant prompt-jumps-the-queue PermissionLifecycle.tla PermissionCooperative.cfg 'PROPERTY NoJumpingTheQueue' 'fail (Action property NoJumpingTheQueue is violated)' \
    '/\ promptsSent < MaxPrompts
    /\ (queued = 0 \/ queuePaused)
    /\ ~promptWaiting' '/\ promptsSent < MaxPrompts
    /\ ~promptWaiting'
  mutant queued-start-before-stopped-answered PermissionLifecycle.tla PermissionCooperative.cfg 'INVARIANT OnePromptAtATime' 'fail (Invariant OnePromptAtATime is violated)' \
    '/\ queued > 0
    /\ ~promptWaiting
    /\ status \in {"closed", "idle", "failed"}
    /\ ~stoppedThisTurn' '/\ queued > 0
    /\ ~promptWaiting
    /\ status \in {"closed", "idle", "failed"}'
  mutant stop-does-not-pause-the-queue PermissionLifecycle.tla PermissionCooperative.cfg 'PROPERTY QueuePausedByStop' 'fail (Action property QueuePausedByStop is violated)' \
    "/\\ queuePaused' = (queued > 0)" "/\\ queuePaused' = FALSE"
  mutant paused-queue-starts PermissionLifecycle.tla PermissionCooperative.cfg 'PROPERTY QueuedStartNeedsTheUser' 'fail (Action property QueuedStartNeedsTheUser is violated)' \
    '/\ alive
    /\ ~queuePaused
    /\ status'"'"' = "running"' '/\ alive
    /\ status'"'"' = "running"'
fi

if [ "$mismatches" -gt 0 ]; then
  echo "$mismatches check(s) differ from the expected outcome; see the logs above" >&2
  exit 1
fi
echo "every check matches"
