#!/usr/bin/env bash
# sse.sh SESSION_ID NAME [SECONDS] [LAST_EVENT_ID]
# Reads GET /api/sessions/:id/events for SECONDS (default 3) and saves the raw stream to
# sse-NAME.txt and the response headers to sse-NAME.headers.txt. With LAST_EVENT_ID it sends
# that value as the Last-Event-ID header. Safe to run in the background while you act.
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need curl
load_state

id=$1
name=$2
seconds=${3:-3}
last=${4:-}
out=$MISHU_VERIFY_EVID/sse-$name.txt

args=(-sN --max-time "$seconds" -D "$MISHU_VERIFY_EVID/sse-$name.headers.txt")
[ -n "$last" ] && args+=(-H "Last-Event-ID: $last")
curl "${args[@]}" "$MISHU_VERIFY_URL/api/sessions/$id/events" >"$out"
code=$?
# curl exits 28 when --max-time cuts the stream, which is the point.
[ "$code" = 0 ] || [ "$code" = 28 ] || { echo "curl failed with $code" >&2; exit 1; }

echo "saved $out"
echo "frames: $(grep -c "^id: " "$out") events, $(grep -c "^event: " "$out") named, $(grep -c "^: " "$out") comments"
echo "last id: $(grep '^id: ' "$out" | tail -1 | cut -c5-)"
