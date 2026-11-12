#!/usr/bin/env bash
. "$(dirname "${BASH_SOURCE[0]}")/../../../../scripts/verify/common.sh"
SKILL_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
REPO=$(cd "$SKILL_DIR/../../.." && pwd)
STATE_DIR=$REPO/.scratch/verify-shell
EVIDENCE_ROOT=$(evidence_root "$REPO" shell)
export EVIDENCE_ROOT
export APP=$REPO/apps/shell/build/Mishu.app
export BIN=$APP/Contents/MacOS/Mishu

shell_state() { jq -r ".$1" "$VERIFY_DATA/shell-state.json" 2>/dev/null; }

alive() { kill -0 "$1" 2>/dev/null; }

group_members() { ps -axo pid=,pgid= | awk -v g="$1" '$2 == g { print $1 }'; }

wait_until() {
  local seconds=$1
  shift
  local end=$((SECONDS + seconds))
  while [ "$SECONDS" -lt "$end" ]; do
    "$@" 2>/dev/null && return 0
    sleep 0.2
  done
  return 1
}

listening_pid() { lsof -nP -iTCP:"$1" -sTCP:LISTEN -t 2>/dev/null | head -1; }

PASSES=0
FAILS=0
check() {
  local name=$1
  shift
  if "$@" >/dev/null 2>&1; then
    PASSES=$((PASSES + 1))
    echo "PASS $name" | tee -a "$VERIFY_EVID/drive.log"
  else
    FAILS=$((FAILS + 1))
    echo "FAIL $name" | tee -a "$VERIFY_EVID/drive.log"
  fi
}

winlist() { perl -e 'alarm 15; exec @ARGV' osascript -l JavaScript "$SKILL_DIR/scripts/winlist.jxa" "$1"; }

# Third-party status items are owned by Control Center on macOS 26 and by the app on older systems,
# so the bar is listed for every owner and a launch is proved by the windows it adds.
statusbar() { perl -e 'alarm 15; exec @ARGV' osascript -l JavaScript "$SKILL_DIR/scripts/statusbar.jxa"; }

gone() { ! alive "$1"; }

# Needs APP_PID: SIGTERM, then SIGKILL; returns 1 when the app had to be killed.
quit_app() {
  alive "$APP_PID" || return 0
  kill -TERM "$APP_PID"
  wait_until 10 gone "$APP_PID" && return 0
  kill -9 "$APP_PID"
  return 1
}

# begin_run <name> creates the evidence dir and drive.log; start_app <label> [--env K=V...] opens
# the real .app on a scratch HOME and data dir and sets SCRATCH, DATA, APP_PID.
begin_run() {
  RUN_TS=$(date +%Y%m%d-%H%M%S)
  VERIFY_EVID=$EVIDENCE_ROOT/$1-$RUN_TS
  mkdir -p "$VERIFY_EVID"
  : >"$VERIFY_EVID/drive.log"
  APP_PID=0
  SCRATCH=
}

start_app() {
  local label=$1
  shift
  SCRATCH=$STATE_DIR/$label-$RUN_TS
  DATA=$SCRATCH/data
  mkdir -p "$DATA" "$SCRATCH/home"
  open -n "$APP" --env HOME="$SCRATCH/home" --env MISHU_DEV_FAKE_AGENT=1 --env MISHU_DATA_DIR="$DATA" "$@" \
    --stdout "$VERIFY_EVID/$label.stdout" --stderr "$VERIFY_EVID/$label.stderr"
  wait_until 20 test -s "$DATA/shell-state.json"
  APP_PID=$(jq -r .pid "$DATA/shell-state.json" 2>/dev/null || echo 0)
}

app_is_ours() { ps -o command= -p "$APP_PID" 2>/dev/null | grep -q 'Mishu.app/Contents/MacOS/Mishu'; }

stop_app() {
  if [ "${APP_PID:-0}" != 0 ] && app_is_ours; then
    quit_app
  fi
  [ -z "${SCRATCH:-}" ] || rm -rf "$SCRATCH"
}

main_window() { winlist "$APP_PID" | awk '$2 == 0 && $3 >= 480 && $4 >= 360 { found = 1 } END { exit !found }'; }
