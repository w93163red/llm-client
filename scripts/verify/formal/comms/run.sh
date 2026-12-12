#!/usr/bin/env bash
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../../../.." && pwd)
out="$root/.scratch/formal-comms/run-$(date +%Y%m%d-%H%M%S)"
if [ "${1:-}" = "--out" ]; then out=$2; shift 2; fi
models=("$@")
mkdir -p "$out/cfg"
out=$(cd "$out" && pwd)

mismatches=0
while read -r model name rule expected; do
  if [ ${#models[@]} -gt 0 ] && [[ ! " ${models[*]} " == *" $model "* ]] && [[ ! " ${models[*]} " == *" $name "* ]]; then continue; fi
  base="$here/$name.cfg"
  cfg="$out/cfg/$name-$rule.cfg"
  sed -E -n '/^(INVARIANT|PROPERT)/q;p' "$base" > "$cfg"
  if [ "$rule" != "NoDeadlock" ]; then
    kind=INVARIANT
    grep -q "^ *$rule\$" <(sed -n '/^PROPERT/,$p' "$base") && kind=PROPERTY
    printf 'CHECK_DEADLOCK FALSE\n%s %s\n' "$kind" "$rule" >> "$cfg"
  fi
  log="$out/$name-$rule.out"
  (cd "$here" && "$here/../tlc.sh" "$model.tla" "$cfg") > "$log" 2>&1 || true
  if grep -q "No error has been found" "$log"; then
    got=holds
  elif grep -q -e "Invariant $rule is violated" -e "Temporal properties were violated" -e "Deadlock reached" "$log"; then
    got=breaks
  else
    echo "TLC error on $name $rule; see $log" >&2
    tail -20 "$log" >&2
    exit 2
  fi
  states=$(grep -o '[0-9,]* distinct states found' "$log" | tail -1 | cut -d' ' -f1)
  mark=ok
  if [ "$got" != "$expected" ]; then mark=MISMATCH; mismatches=$((mismatches + 1)); fi
  printf '%-9s %-18s %-30s %-7s expected %-7s %s states\n' "$mark" "$name" "$rule" "$got" "$expected" "${states:-?}"
done < "$here/expected.txt"

if [ ${#models[@]} -eq 0 ] || [[ " ${models[*]} " == *" durable "* ]]; then
  log="$out/durable.prop.out"
  got=holds
  (cd "$root" && bunx vitest run --config "$here/vitest.config.ts") >"$log" 2>&1 || got=breaks
  mark=ok
  if [ "$got" != holds ]; then mark=MISMATCH; mismatches=$((mismatches + 1)); fi
  printf '%-9s %-18s %-30s %-7s expected %-7s %s\n' "$mark" durable.prop "real queue, restarts" "$got" holds "${MISHU_FORMAL_RUNS:-12} runs"
fi

echo "TLC output: $out"
[ "$mismatches" -eq 0 ] || { echo "$mismatches verdict(s) differ from expected.txt" >&2; exit 1; }
