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

"$TLC" "$MODEL/ShellSupervisor.tla" "$MODEL/ShellSupervisor.cfg" >"$EVID/tlc-supervisor.out" 2>&1 || true
if grep -q "Model checking completed. No error has been found." "$EVID/tlc-supervisor.out"; then
  pass "ShellSupervisor, with OneServerPerDataDir: $(grep -E '^[0-9]+ states generated' "$EVID/tlc-supervisor.out")"
else
  fail "ShellSupervisor: read $EVID/tlc-supervisor.out with /statechart"
fi

"$TLC" "$MODEL/ShellSupervisor.tla" "$MODEL/ShellSupervisorRestart.cfg" >"$EVID/tlc-supervisor-restart.out" 2>&1 || true
if grep -q "Model checking completed. No error has been found." "$EVID/tlc-supervisor-restart.out"; then
  pass "ShellSupervisor with one requested restart: $(grep -E '^[0-9]+ states generated' "$EVID/tlc-supervisor-restart.out")"
else
  fail "ShellSupervisor with a restart: read $EVID/tlc-supervisor-restart.out with /statechart"
fi

"$TLC" "$MODEL/ShellSupervisor.tla" "$MODEL/ShellSupervisorPick.cfg" >"$EVID/tlc-supervisor-pick.out" 2>&1 || true
if grep -q "Model checking completed. No error has been found." "$EVID/tlc-supervisor-pick.out"; then
  pass "ShellSupervisor with two folder-chooser requests: $(grep -E '^[0-9]+ states generated' "$EVID/tlc-supervisor-pick.out")"
else
  fail "ShellSupervisor with folder-chooser requests: read $EVID/tlc-supervisor-pick.out with /statechart"
fi

bash "$SKILL/scripts/repro-data-dir.sh" "${REPRO_ATTEMPTS:-5}" >"$EVID/repro-data-dir.out" 2>&1 && pass "repro-data-dir.sh: no two servers on one data dir, $(tail -1 "$EVID/repro-data-dir.out" | sed -E 's/; evidence.*//')" || fail "repro-data-dir.sh: $EVID/repro-data-dir.out"

(cd "$REPO" && node "$SKILL/scripts/mutants.ts") >"$EVID/mutants.out" 2>&1 && pass "every model and gate mutant is caught" || fail "a mutant was missed or is stale: $EVID/mutants.out"

(cd "$REPO/apps/shell" && go test -race -count=1 -run '^FuzzGate$' ./internal/proxy) >"$EVID/fuzz-seeds.out" 2>&1 && pass "FuzzGate seed corpus under -race" || fail "FuzzGate seeds: $EVID/fuzz-seeds.out"

if (cd "$REPO/apps/shell" && go test -run '^$' -fuzz '^FuzzGate$' -fuzztime "$FUZZTIME" ./internal/proxy) >"$EVID/fuzz.out" 2>&1; then
  pass "FuzzGate for $FUZZTIME: $(grep -E 'execs:' "$EVID/fuzz.out" | tail -1 | sed -E 's/^fuzz: //; s/ \([0-9]+\/sec\)//')"
else
  fail "FuzzGate found an input: $EVID/fuzz.out and apps/shell/internal/proxy/testdata/fuzz/FuzzGate/"
fi

echo "evidence: $EVID"
exit "$status"
