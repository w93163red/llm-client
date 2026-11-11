#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/lib.sh"
need jq
load_state

if [ "$1" = clear ]; then
  rm -f "$MISHU_VERIFY_SCRATCH/plan.json"
  echo "plan cleared"
  exit 0
fi
rel=$1
content=$2
jq -n --arg path "$MISHU_VERIFY_DATA/skills/$rel" --arg content "$content" '[{path: $path, content: $content}]' >"$MISHU_VERIFY_SCRATCH/plan.json"
echo "the fake agent will write $MISHU_VERIFY_DATA/skills/$rel in its next review"
