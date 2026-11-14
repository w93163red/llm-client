#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need node git diff

if [ "${MISHU_VERIFY_REAL_SKILL_SOURCE:-}" != 1 ]; then
  echo "refusing to touch the network and the real ssh setup: set MISHU_VERIFY_REAL_SKILL_SOURCE=1 (it clones ying-selab/paper-auto-research read only into a scratch folder and never pushes)" >&2
  exit 2
fi

URL=${MISHU_REAL_SKILL_SOURCE_URL:-git@github.com:ying-selab/paper-auto-research.git}
TS=$(date +%Y%m%d-%H%M%S)
export MISHU_VERIFY_EVID=$EVIDENCE_ROOT/real-source-$TS
SCRATCH=$STATE_DIR/real-source-$TS
mkdir -p "$MISHU_VERIFY_EVID" "$SCRATCH"

guard_user_folders before
(cd "$REPO" && node .claude/skills/verify-mishu-skill-review/scripts/real-source.ts "$SCRATCH" "$MISHU_VERIFY_EVID" "$URL") 2>&1 | tee "$MISHU_VERIFY_EVID/real-source.txt"
status=${PIPESTATUS[0]}
[ "$status" = 0 ] && ok "the real check passed" || bad "the real check failed" "exit $status"
if [ -d "$SCRATCH/skill-sources/paper-auto-research/.git" ]; then
  case "$(git -C "$SCRATCH/skill-sources/paper-auto-research" config remote.origin.pushurl)" in disabled://*) ok "the scratch clone cannot be pushed from" ;; *) bad "the scratch clone has a usable push address" "" ;; esac
fi
guard_user_folders after
rm -rf "$SCRATCH"
echo "evidence: $MISHU_VERIFY_EVID"
echo "$pass passed, $failed failed" | tee "$MISHU_VERIFY_EVID/real-source-summary.txt"
(cd "$MISHU_VERIFY_EVID" && find . -type f ! -name checksums.txt | sort | xargs shasum -a 256 >checksums.txt)
[ "$failed" = 0 ]
