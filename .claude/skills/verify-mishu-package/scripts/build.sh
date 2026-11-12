#!/usr/bin/env bash
# Builds the DMG with the one command a maintainer runs, and starts a run record.
set -euo pipefail
. "$(dirname "$0")/lib.sh"
need node npm go hdiutil codesign jq
ARCH=${1:-$(host_arch)}

refuse_if_active VERIFY_PID
TS=$(date +%Y%m%d-%H%M%S)
export VERIFY_EVID=$EVIDENCE_ROOT/$TS
export VERIFY_SCRATCH=$SCRATCH_ROOT/$TS
export VERIFY_HOME=$VERIFY_SCRATCH/home
export VERIFY_ARCH=$ARCH
export VERIFY_APP=""
export VERIFY_PID=0
VERIFY_DATA=$(expected_data_dir)
export VERIFY_DATA
mkdir -p "$VERIFY_EVID" "$VERIFY_HOME" "$STATE_DIR"

if [ "${SKIP_BUILD:-}" = 1 ] && ls "$REPO"/dist/Mishu-*-"$ARCH".dmg >/dev/null 2>&1; then
  echo "SKIP_BUILD=1: using the dmg already in dist/"
else
  (cd "$REPO" && npm run package -- --arch "$ARCH") 2>&1 | tee "$VERIFY_EVID/package.log"
fi
export VERIFY_DMG
VERIFY_DMG=$(ls -t "$REPO"/dist/Mishu-*-"$ARCH".dmg | head -1)
echo "dmg: $VERIFY_DMG ($(du -h "$VERIFY_DMG" | cut -f1))" | tee "$VERIFY_EVID/dmg.txt"
save_state
echo "evidence: $VERIFY_EVID"
