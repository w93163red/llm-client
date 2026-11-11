#!/usr/bin/env bash
# Removes the scratch directory a run created. Never touches the evidence directory.
source "$(dirname "$0")/common.sh"
need_run_dir
scratch="$(cat "$RUN_DIR/scratch-path")"
case "$scratch" in
  */mishu-plugin-host-verify.*) ;;
  *) die "refusing to remove unexpected scratch path: $scratch" ;;
esac
rm -rf "$scratch"
echo "removed scratch $scratch"
echo "evidence kept at $RUN_DIR"
