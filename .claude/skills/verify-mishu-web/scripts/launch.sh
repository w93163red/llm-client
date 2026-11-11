#!/usr/bin/env bash
set -euo pipefail

repo=$(git rev-parse --show-toplevel)
common=$(cd "$(git -C "$repo" rev-parse --path-format=absolute --git-common-dir)/.." && pwd)
root=${MISHU_VERIFY_EVIDENCE:-$common/.work/verify-evidence/web}
mode=${MISHU_VERIFY_MODE:-mock}
read -r free_web free_api < <(node "$(dirname "$0")/free-port.ts" 2)
port=${MISHU_WEB_PORT:-$free_web}
api_port=${MISHU_PORT:-$free_api}
run=$(date +%Y%m%d-%H%M%S)-$mode
dir=$root/$run

case "$mode" in
  mock | real | built) ;;
  *) echo "MISHU_VERIFY_MODE must be mock, real or built, got $mode" >&2; exit 2 ;;
esac
[ "$mode" = built ] && port=$api_port

busy() { lsof -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1; }
if busy "$port"; then
  echo "port $port already has a listener that this run did not start; set MISHU_WEB_PORT (and MISHU_PORT) to free ports" >&2
  exit 2
fi
if [ "$mode" = real ] && busy "$api_port"; then
  echo "port $api_port already has a listener that this run did not start; set MISHU_PORT to a free port" >&2
  exit 2
fi

export MISHU_FAKE_AGENT_SLOW_CHUNK_MS=${MISHU_FAKE_AGENT_SLOW_CHUNK_MS:-1200}
mkdir -p "$dir/workspace" "$dir/data"
cd "$repo"
set -m
case "$mode" in
  mock) MISHU_WEB_PORT=$port npm run dev:web >"$dir/dev.log" 2>&1 & ;;
  real) MISHU_FAKE_REVIEW_PLAN=$dir/plan.json MISHU_WEB_PORT=$port MISHU_PORT=$api_port MISHU_DATA_DIR=$dir/data npm run dev >"$dir/dev.log" 2>&1 & ;;
  built) MISHU_FAKE_REVIEW_PLAN=$dir/plan.json MISHU_DEV_FAKE_AGENT=1 MISHU_PORT=$port MISHU_DATA_DIR=$dir/data npm run start >"$dir/dev.log" 2>&1 & ;;
esac
pid=$!
set +m

for _ in $(seq 1 120); do
  if curl -fs "http://127.0.0.1:$port/" >/dev/null 2>&1; then break; fi
  sleep 0.5
done
if ! curl -fs "http://127.0.0.1:$port/" >/dev/null 2>&1; then
  echo "server did not answer on port $port; see $dir/dev.log" >&2
  kill -- "-$pid" 2>/dev/null || true
  exit 3
fi

lan=$(ipconfig getifaddr en0 2>/dev/null || echo "")
printf '{"pid":%s,"port":%s,"apiPort":%s,"mode":"%s","repo":"%s","lan":"%s","workspace":"%s","data":"%s","plan":"%s"}\n' "$pid" "$port" "$api_port" "$mode" "$repo" "$lan" "$dir/workspace" "$dir/data" "$dir/plan.json" >"$dir/run.json"
query=""
[ "$mode" = mock ] && query="?mock=1"
echo "local http://127.0.0.1:$port/$query" >&2
[ -n "$lan" ] && echo "lan   http://$lan:$port/$query" >&2
echo "$dir"
