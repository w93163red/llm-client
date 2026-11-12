#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
load_state

"$(dirname "$0")/stop.sh" || true
if [ -d "$VERIFY_SCRATCH/mnt" ] && mount | grep -q "$VERIFY_SCRATCH/mnt"; then
  hdiutil detach "$VERIFY_SCRATCH/mnt" -force -quiet || true
fi
rm -rf "$VERIFY_SCRATCH"
rm -f "$STATE_DIR/current.env"
echo "evidence kept at $VERIFY_EVID"
echo "evidence files: $(find "$VERIFY_EVID" -type f | wc -l | tr -d ' ')"
