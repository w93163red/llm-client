#!/usr/bin/env bash
# call.sh METHOD PATH [JSON_BODY]
# Sends one request to our instance and saves request, status and response under the evidence dir
# as NN-<slug>.{request.txt,status.txt,response.json}. Stdout is the response body (pretty JSON);
# the status line goes to stderr. Set EXPECT=<code> to require a status
# (default: any status below 400).
set -euo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq
load_state

method=$1
path=$2
body=${3:-}
n=$(printf '%02d' $(( $(find "$MISHU_VERIFY_EVID" -name '*.request.txt' | wc -l) + 1 )))
slug=$(printf '%s%s' "$method" "$path" | tr -c 'A-Za-z0-9\n' '-' | cut -c1-60)
base=$MISHU_VERIFY_EVID/$n-$slug

{ echo "$method $MISHU_VERIFY_URL$path"; [ -n "$body" ] && echo "$body"; } >"$base.request.txt" || true
args=(-sS -X "$method" -o "$base.response.json" -w '%{http_code}')
[ -n "$body" ] && args+=(-H 'content-type: application/json' --data "$body")
status=$(curl "${args[@]}" "$MISHU_VERIFY_URL$path")
echo "$status" >"$base.status.txt"

echo "$status $method $path" >&2
jq . "$base.response.json" 2>/dev/null || cat "$base.response.json"

if [ -n "${EXPECT:-}" ]; then
  [ "$status" = "$EXPECT" ] || { echo "expected $EXPECT, got $status" >&2; exit 1; }
else
  [ "$status" -lt 400 ] || { echo "unexpected status $status" >&2; exit 1; }
fi
