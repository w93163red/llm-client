#!/usr/bin/env bash
set -euo pipefail

repo=$(git rev-parse --show-toplevel)
common=$(cd "$(git -C "$repo" rev-parse --path-format=absolute --git-common-dir)/.." && pwd)
root=${MISHU_VERIFY_EVIDENCE:-$common/.work/verify-evidence/web}
mode=${MISHU_VERIFY_MODE:-mock}
picker=${MISHU_VERIFY_PORT_PICKER:-$(dirname "$0")/free-port.ts}
run=$(date +%Y%m%d-%H%M%S)-$mode
dir=$root/$run

case "$mode" in
  mock | real | built) ;;
  *) echo "MISHU_VERIFY_MODE must be mock, real or built, got $mode" >&2; exit 2 ;;
esac

busy() { lsof -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1; }
ours() {
  local listener
  for listener in $(lsof -tiTCP:"$1" -sTCP:LISTEN 2>/dev/null); do
    [ "$(ps -o pgid= -p "$listener" | tr -d ' ')" = "$2" ] && return 0
  done
  return 1
}
pinned=0
[ -n "${MISHU_WEB_PORT:-}" ] || [ -n "${MISHU_PORT:-}" ] && pinned=1

export MISHU_FAKE_AGENT_SLOW_CHUNK_MS=${MISHU_FAKE_AGENT_SLOW_CHUNK_MS:-1200}
mkdir -p "$dir/workspace" "$dir/data"
cd "$repo"

# free-port.ts releases its ports before the servers bind them, so another run can take one in between: a fresh pair is tried instead of failing.
attempts=5
for attempt in $(seq 1 "$attempts"); do
  read -r free_web free_api < <(node "$picker" 2)
  port=${MISHU_WEB_PORT:-$free_web}
  api_port=${MISHU_PORT:-$free_api}
  [ "$mode" = built ] && port=$api_port

  taken=""
  busy "$port" && taken=$port
  [ "$mode" = real ] && busy "$api_port" && taken=$api_port
  if [ -n "$taken" ]; then
    if [ "$pinned" = 1 ]; then
      echo "port $taken already has a listener that this run did not start; set MISHU_WEB_PORT (and MISHU_PORT) to free ports" >&2
      exit 2
    fi
    echo "port $taken was taken after it was picked (attempt $attempt of $attempts); picking again" >&2
    continue
  fi

  set -m
  case "$mode" in
    mock) MISHU_WEB_PORT=$port npm run dev:web >"$dir/dev.log" 2>&1 & ;;
    real) MISHU_FAKE_REVIEW_PLAN=$dir/plan.json MISHU_WEB_PORT=$port MISHU_PORT=$api_port MISHU_DATA_DIR=$dir/data npm run dev >"$dir/dev.log" 2>&1 & ;;
    built) MISHU_FAKE_REVIEW_PLAN=$dir/plan.json MISHU_DEV_FAKE_AGENT=1 MISHU_PORT=$port MISHU_DATA_DIR=$dir/data npm run start >"$dir/dev.log" 2>&1 & ;;
  esac
  pid=$!
  set +m

  up=0
  for _ in $(seq 1 120); do
    kill -0 "$pid" 2>/dev/null || break
    if curl -fs "http://127.0.0.1:$port/" >/dev/null 2>&1 && ours "$port" "$pid"; then up=1; break; fi
    sleep 0.5
  done
  [ "$up" = 1 ] && kill -0 "$pid" 2>/dev/null && break

  kill -- "-$pid" 2>/dev/null || true
  if [ "$pinned" = 0 ] && grep -qE 'EADDRINUSE|already in use' "$dir/dev.log"; then
    echo "a port was taken while the server started (attempt $attempt of $attempts); picking again" >&2
    continue
  fi
  echo "server did not answer on port $port; see $dir/dev.log" >&2
  exit 3
done
if [ "${up:-0}" != 1 ]; then
  echo "no free port pair held up after $attempts attempts; see $dir/dev.log" >&2
  exit 3
fi

lan=$(ipconfig getifaddr en0 2>/dev/null || echo "")
printf '{"pid":%s,"port":%s,"apiPort":%s,"mode":"%s","repo":"%s","lan":"%s","workspace":"%s","data":"%s","plan":"%s"}\n' "$pid" "$port" "$api_port" "$mode" "$repo" "$lan" "$dir/workspace" "$dir/data" "$dir/plan.json" >"$dir/run.json"
query=""
[ "$mode" = mock ] && query="?mock=1"
echo "local http://127.0.0.1:$port/$query" >&2
[ -n "$lan" ] && echo "lan   http://$lan:$port/$query" >&2
echo "$dir"
