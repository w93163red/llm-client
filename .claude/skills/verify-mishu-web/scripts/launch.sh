#!/usr/bin/env bash
set -euo pipefail

. "$(dirname "$0")/../../../../scripts/verify/common.sh"

repo=$(git rev-parse --show-toplevel)
root=$(evidence_root "$repo" web)
mode=${MISHU_VERIFY_MODE:-mock}
run=$(date +%Y%m%d-%H%M%S)-$mode-$$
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
export MISHU_FAKE_COMMANDS=${MISHU_FAKE_COMMANDS:-0}
export MISHU_TERMINAL_SHELL=${MISHU_TERMINAL_SHELL:-/bin/sh}
if [ "${MISHU_VERIFY_LAN:-}" = 1 ]; then export MISHU_WEB_HOST=0.0.0.0; else export MISHU_WEB_HOST=127.0.0.1; fi
mkdir -p "$dir/workspace" "$dir/data"
[ -z "${MISHU_VERIFY_SEED_DATA:-}" ] || cp -R "$MISHU_VERIFY_SEED_DATA/." "$dir/data/"
cd "$repo"

start_run() {
  local free_web free_api taken=""
  read -r free_web free_api < <(pick_ports 2)
  port=${MISHU_WEB_PORT:-$free_web}
  api_port=${MISHU_PORT:-$free_api}
  [ "$mode" = built ] && port=$api_port

  busy "$port" && taken=$port
  [ "$mode" = real ] && busy "$api_port" && taken=$api_port
  if [ -n "$taken" ]; then
    if [ "$pinned" = 1 ]; then
      echo "port $taken already has a listener that this run did not start; set MISHU_WEB_PORT (and MISHU_PORT) to free ports" >&2
      return 2
    fi
    return "$PORT_TAKEN"
  fi

  set -m
  case "$mode" in
    mock) MISHU_WEB_PORT=$port npm run dev:web >"$dir/dev.log" 2>&1 & ;;
    real) MISHU_FAKE_REVIEW_PLAN=$dir/plan.json MISHU_WEB_PORT=$port MISHU_PORT=$api_port MISHU_DATA_DIR=$dir/data isolated_run "$dir" npm run dev >"$dir/dev.log" 2>&1 & ;;
    built) MISHU_FAKE_REVIEW_PLAN=$dir/plan.json MISHU_DEV_FAKE_AGENT=1 MISHU_PORT=$port MISHU_DATA_DIR=$dir/data isolated_run "$dir" npm run start >"$dir/dev.log" 2>&1 & ;;
  esac
  pid=$!
  set +m

  for _ in $(seq 1 120); do
    kill -0 "$pid" 2>/dev/null || break
    if curl -fs "http://127.0.0.1:$port/" >/dev/null 2>&1 && ours "$port" "$pid"; then
      assert_loopback_or_stop group "$pid" || return 4
      return 0
    fi
    sleep 0.5
  done

  kill -- "-$pid" 2>/dev/null || true
  if [ "$pinned" = 0 ] && grep -qE 'EADDRINUSE|already in use' "$dir/dev.log"; then
    return "$PORT_TAKEN"
  fi
  echo "server did not answer on port $port; see $dir/dev.log" >&2
  return 3
}

retry_on_port_taken 5 start_run || exit $?

lan=""
[ "${MISHU_VERIFY_LAN:-}" = 1 ] && lan=$(ipconfig getifaddr en0 2>/dev/null || echo "")
printf '{"pid":%s,"port":%s,"apiPort":%s,"mode":"%s","repo":"%s","lan":"%s","workspace":"%s","data":"%s","plan":"%s","scratch":"%s","realAgents":%s,"fakeCommands":%s}\n' "$pid" "$port" "$api_port" "$mode" "$repo" "$lan" "$dir/workspace" "$dir/data" "$dir/plan.json" "$dir" "$([ "${MISHU_VERIFY_REAL_AGENTS:-}" = 1 ] && echo true || echo false)" "$([ "$MISHU_FAKE_COMMANDS" = 1 ] && echo true || echo false)" >"$dir/run.json"
query=""
[ "$mode" = mock ] && query="?mock=1"
echo "local http://127.0.0.1:$port/$query" >&2
[ -n "$lan" ] && echo "lan   http://$lan:$port/$query" >&2
echo "$dir"
