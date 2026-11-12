#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq
load_state

file=$1
mime=$2
n=$(printf '%02d' $(( $(find "$MISHU_VERIFY_EVID" -name 'upload-*.status.txt' | wc -l) + 1 )))
base=$MISHU_VERIFY_EVID/upload-$n
printf 'POST %s/api/attachments\ncontent-type: %s\nbody: %s (%s bytes)\n' "$MISHU_VERIFY_URL" "$mime" "$file" "$(wc -c <"$file" | tr -d ' ')" >"$base.request.txt"
status=$(curl -sS -X POST -H "content-type: $mime" --data-binary "@$file" -o "$base.response.json" -w '%{http_code}' "$MISHU_VERIFY_URL/api/attachments")
echo "$status" >"$base.status.txt"
echo "$status POST /api/attachments ($file)" >&2
jq . "$base.response.json" 2>/dev/null || cat "$base.response.json"
if [ -n "${EXPECT:-}" ]; then
  [ "$status" = "$EXPECT" ] || { echo "expected $EXPECT, got $status" >&2; exit 1; }
else
  [ "$status" -lt 400 ] || { echo "unexpected status $status" >&2; exit 1; }
fi
