#!/usr/bin/env bash
set -euo pipefail
S=$(cd "$(dirname "$0")" && pwd)
. "$S/../lib.sh"
need node python3 bun unzip
ARCH=${1:-arm64}
STAGE=$REPO/.scratch/natives-libc-$ARCH
EVID=${NATIVES_EVIDENCE:-$EVIDENCE_ROOT/$(date +%Y%m%d-%H%M%S)-natives-$ARCH}
mkdir -p "$EVID"
node "$S/stage-natives.ts" "$ARCH" "$STAGE" >"$EVID/stage.log" 2>&1
python3 -I "$S/elf-needed.py" "$STAGE" | tee "$EVID/natives-libc.txt"
