#!/usr/bin/env bash
# Usage: scripts/verify/formal/comms/run.sh [--out DIR] [Spec or Cfg name...]
# Checks each rule of each model in its own TLC run and compares the verdicts
# with expected.txt. Exit 0: every verdict matches. Exit 1: a verdict differs.
# Exit 2: TLC could not run or ended in an error.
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
  case "$model" in ''|'#'*) continue ;; esac
  if [ ${#models[@]} -gt 0 ] && [[ ! " ${models[*]} " == *" $model "* ]] && [[ ! " ${models[*]} " == *" $name "* ]]; then continue; fi
  base="$here/$name.cfg"
  cfg="$out/cfg/$name-$rule.cfg"
  sed -E -n '/^(INVARIANT|PROPERT)/q;p' "$base" > "$cfg"
  if [ "$rule" = "NoDeadlock" ]; then
    :
  elif grep -q "^ *$rule\$" <(sed -n '/^PROPERT/,$p' "$base"); then
    printf 'CHECK_DEADLOCK FALSE\nPROPERTY %s\n' "$rule" >> "$cfg"
  else
    printf 'CHECK_DEADLOCK FALSE\nINVARIANT %s\n' "$rule" >> "$cfg"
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

echo "TLC output: $out"
[ "$mismatches" -eq 0 ] || { echo "$mismatches verdict(s) differ from expected.txt" >&2; exit 1; }
