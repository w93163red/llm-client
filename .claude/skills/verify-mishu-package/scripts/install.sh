#!/usr/bin/env bash
# Mounts the DMG and copies Mishu.app to a scratch folder outside the repo checkout's dist/.
set -euo pipefail
. "$(dirname "$0")/lib.sh"
load_state

MOUNT=$VERIFY_SCRATCH/mnt
mkdir -p "$MOUNT" "$VERIFY_SCRATCH/a"
hdiutil attach "$VERIFY_DMG" -nobrowse -readonly -mountpoint "$MOUNT" >"$VERIFY_EVID/hdiutil-attach.txt"
trap 'hdiutil detach "$MOUNT" -quiet || hdiutil detach "$MOUNT" -force -quiet' EXIT
ls "$MOUNT" >"$VERIFY_EVID/dmg-contents.txt"
ditto "$MOUNT/Mishu.app" "$VERIFY_SCRATCH/a/Mishu.app"
VERIFY_APP=$VERIFY_SCRATCH/a/Mishu.app
save_state
echo "copied to $VERIFY_APP"
