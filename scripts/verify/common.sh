#!/usr/bin/env bash
VERIFY_LIB_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
PORT_TAKEN=75

evidence_root() {
  local main
  main=$(cd "$(git -C "$1" rev-parse --path-format=absolute --git-common-dir)/.." && pwd)
  echo "${MISHU_VERIFY_EVIDENCE_ROOT:-$main/.work/verify-evidence/$2}"
}

pick_ports() { node "${MISHU_VERIFY_PORT_PICKER:-$VERIFY_LIB_DIR/free-ports.ts}" "$1"; }

retry_on_port_taken() {
  local attempts=$1 attempt status
  shift
  for attempt in $(seq 1 "$attempts"); do
    status=0
    "$@" || status=$?
    [ "$status" = "$PORT_TAKEN" ] || return "$status"
    echo "a port was taken after it was picked (attempt $attempt of $attempts); picking again" >&2
  done
  echo "no free port held up after $attempts attempts" >&2
  return 3
}

need() {
  for tool in "$@"; do
    command -v "$tool" >/dev/null 2>&1 || { echo "missing tool: $tool" >&2; exit 2; }
  done
}

load_state() {
  if [ ! -f "$STATE_DIR/current.env" ]; then
    echo "no verification run is active; start one with scripts/launch.sh" >&2
    exit 2
  fi
  pushd "$STATE_DIR" >/dev/null || exit 2
  . ./current.env
  popd >/dev/null || exit 2
}

refuse_if_active() {
  if [ -f "$STATE_DIR/current.env" ]; then
    load_state
    if kill -0 "${!1}" 2>/dev/null; then
      echo "a run is already active (pid ${!1}); run scripts/cleanup.sh first" >&2
      exit 1
    fi
    rm -f "$STATE_DIR/current.env"
  fi
}

descendants() {
  local pid
  for pid in $(pgrep -P "$1" 2>/dev/null); do descendants "$pid"; echo "$pid"; done
}

dev_server_tree() {
  if ! ps -o command= -p "$1" 2>/dev/null | grep -q 'dev:server'; then
    echo "pid $1 is not our npm run dev:server; leaving it alone" >&2
    return 1
  fi
  descendants "$1"
  echo "$1"
}

kill_tree() {
  local victims pid
  victims=$(dev_server_tree "$2") || return 1
  for pid in $victims; do kill "-$1" "$pid" 2>/dev/null || true; done
  echo "$victims"
}

stop_tree() {
  local victims pid alive
  victims=$(kill_tree TERM "$1") || return 0
  for _ in $(seq 1 50); do
    alive=0
    for pid in $victims; do kill -0 "$pid" 2>/dev/null && alive=1; done
    [ "$alive" = 0 ] && break
    sleep 0.1
  done
  for pid in $victims; do kill -9 "$pid" 2>/dev/null || true; done
  echo "$victims"
}

await_server() {
  local url=$1 pid=$2 log=$3
  for _ in $(seq 1 100); do
    if curl -fsS "$url" >/dev/null 2>&1; then return 0; fi
    if ! kill -0 "$pid" 2>/dev/null; then
      if grep -qE 'EADDRINUSE|already in use' "$log"; then return "$PORT_TAKEN"; fi
      echo "server exited before it answered; log follows" >&2
      cat "$log" >&2
      return 1
    fi
    sleep 0.2
  done
  echo "server did not answer within 20 s; log follows" >&2
  cat "$log" >&2
  stop_tree "$pid" >/dev/null
  return 1
}
