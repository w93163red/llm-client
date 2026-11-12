#!/usr/bin/env bash
source "$(dirname "$0")/common.sh"
need_run_dir
scratch="$(cat "$RUN_DIR/scratch-path")"
case "$scratch" in
  */mishu-plugin-host-verify.*) ;;
  *) die "refusing to remove unexpected scratch path: $scratch" ;;
esac
for file in "$RUN_DIR"/manager-server-*.pid; do
  [[ -f "$file" ]] || continue
  pid="$(cat "$file")"
  if ps -o command= -p "$pid" 2>/dev/null | grep -q 'apps/server/src/main.ts'; then
    kill "$pid" 2>/dev/null && echo "stopped leftover server $pid"
  fi
done
rm -rf "$scratch"
echo "removed scratch $scratch"
echo "evidence kept at $RUN_DIR"
