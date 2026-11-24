#!/usr/bin/env bash
VERIFY_LIB_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
PORT_TAKEN=75

evidence_root() {
  local main
  main=$(cd "$(git -C "$1" rev-parse --path-format=absolute --git-common-dir)/.." && pwd)
  echo "${MISHU_VERIFY_EVIDENCE_ROOT:-$main/.work/verify-evidence/$2}"
}

paper_upstream() { node "$VERIFY_LIB_DIR/paper-upstream.ts"; }

isolation_cli() { node "$VERIFY_LIB_DIR/isolation.ts" "$@"; }

isolated_env_pairs() {
  ISOLATED_ENV=()
  [ "${MISHU_VERIFY_REAL_AGENTS:-}" = 1 ] && return 0
  local pair
  while IFS= read -r pair; do ISOLATED_ENV+=("$pair"); done < <(isolation_cli env "$1")
}

isolated_run() {
  local scratch=$1
  shift
  mkdir -p "$scratch/home"
  isolation_cli seed "${MISHU_DATA_DIR:?isolated_run needs MISHU_DATA_DIR}" "$scratch"
  isolated_env_pairs "$scratch"
  exec env ${ISOLATED_ENV[@]+"${ISOLATED_ENV[@]}"} "$@"
}

isolated_open_args() {
  mkdir -p "$1/home"
  isolation_cli seed "$2" "$1"
  isolated_env_pairs "$1"
  ISOLATED_OPEN_ARGS=()
  local pair
  for pair in ${ISOLATED_ENV[@]+"${ISOLATED_ENV[@]}"}; do ISOLATED_OPEN_ARGS+=(--env "$pair"); done
}

assert_isolated() { isolation_cli check "$1" "$2" "$3"; }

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

terminate_tree() {
  local victims pid alive
  victims=$(descendants "$1"; echo "$1")
  for pid in $victims; do kill "$pid" 2>/dev/null || true; done
  for _ in $(seq 1 50); do
    alive=0
    for pid in $victims; do kill -0 "$pid" 2>/dev/null && alive=1; done
    [ "$alive" = 0 ] && break
    sleep 0.1
  done
  for pid in $victims; do kill -9 "$pid" 2>/dev/null || true; done
  echo "$victims"
}

stop_tree() {
  dev_server_tree "$1" >/dev/null || return 0
  terminate_tree "$1"
}

await_server() {
  local url=$1 pid=$2 log=$3
  for _ in $(seq 1 100); do
    if curl -fsS "$url" >/dev/null 2>&1; then
      assert_loopback_or_stop tree "$pid" || return 1
      return 0
    fi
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

assert_loopback() { node "$VERIFY_LIB_DIR/loopback.ts" "$@"; }

assert_loopback_or_stop() {
  assert_loopback "$1" "$2" && return 0
  if [ "$1" = group ]; then kill -- "-$2" 2>/dev/null || true; else terminate_tree "$2" >/dev/null; fi
  echo "the launch listens beyond loopback and was stopped (set MISHU_VERIFY_LAN=1 to allow that)" >&2
  return 4
}
