#!/usr/bin/env bash
set -euo pipefail
SKILL=$(cd "$(dirname "$0")/.." && pwd)
REPO=$(cd "$SKILL/../../.." && pwd)
. "$REPO/scripts/verify/common.sh"
need go node java shasum

FUZZTIME=${FUZZTIME:-30s}
EVID=$(evidence_root "$REPO" formal-shell)/$(date +%Y%m%d-%H%M%S)
mkdir -p "$EVID"
MODEL=$SKILL/model
TLC="$REPO/scripts/verify/formal/tlc.sh"
status=0

pass() { echo "PASS $*" | tee -a "$EVID/run.log"; }
fail() { echo "FAIL $*" | tee -a "$EVID/run.log"; status=1; }

sh "$TLC" "$MODEL/ShellSupervisor.tla" "$MODEL/ShellSupervisor.cfg" >"$EVID/tlc-supervisor.out" 2>&1 || true
if grep -q "Model checking completed. No error has been found." "$EVID/tlc-supervisor.out"; then
  pass "ShellSupervisor: $(grep -E '^[0-9]+ states generated' "$EVID/tlc-supervisor.out")"
else
  fail "ShellSupervisor: read $EVID/tlc-supervisor.out with /statechart"
fi

sh "$TLC" "$MODEL/ShellSupervisor.tla" "$MODEL/ShellSupervisorDataDir.cfg" >"$EVID/tlc-data-dir.out" 2>&1 || true
if grep -q "Invariant OneNodePerDataDir is violated" "$EVID/tlc-data-dir.out"; then
  pass "known finding F1 still reproduces: a killed shell's Node outlives the flock (see SKILL.md, Findings)"
else
  fail "finding F1 no longer reproduces; if the code changed on purpose, update Findings in SKILL.md and this check"
fi

(cd "$REPO" && node "$SKILL/scripts/mutants.ts") >"$EVID/mutants.out" 2>&1 && pass "every model mutant is caught" || fail "a mutant was missed or is stale: $EVID/mutants.out"

(cd "$REPO/apps/shell" && go test -race -count=1 -run '^FuzzGate$' ./internal/proxy) >"$EVID/fuzz-seeds.out" 2>&1 && pass "FuzzGate seed corpus under -race" || fail "FuzzGate seeds: $EVID/fuzz-seeds.out"

if (cd "$REPO/apps/shell" && go test -run '^$' -fuzz '^FuzzGate$' -fuzztime "$FUZZTIME" ./internal/proxy) >"$EVID/fuzz.out" 2>&1; then
  pass "FuzzGate for $FUZZTIME: $(grep -E 'execs:' "$EVID/fuzz.out" | tail -1 | sed -E 's/^fuzz: //; s/ \([0-9]+\/sec\)//')"
else
  fail "FuzzGate found an input: $EVID/fuzz.out and apps/shell/internal/proxy/testdata/fuzz/FuzzGate/"
fi

echo "evidence: $EVID"
exit "$status"
