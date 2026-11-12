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

# Third-party status items are owned by Control Center on macOS 26 and by the app on older systems.
statusbar() { perl -e 'alarm 15; exec @ARGV' osascript -l JavaScript "$SKILL_DIR/scripts/statusbar.jxa"; }

# Lists the bar items that are not in the "before" snapshot, are as high as the bar and are at most 1.5 times as wide as high.
new_status_items() {
  statusbar >"$VERIFY_EVID/statusbar-after.txt"
  awk -v bar="$VERIFY_EVID/statusbar-before.txt" '
    BEGIN { while ((getline line < bar) > 0) { split(line, f, " "); seen[f[1]] = 1; height = f[4] } }
    !($1 in seen) && $4 == height && $3 >= height && $3 <= height * 1.5 { print; found = 1 }
    END { exit !found }' "$VERIFY_EVID/statusbar-after.txt"
}

gone() { ! alive "$1"; }

quit_app() {
  alive "$APP_PID" || return 0
  kill -TERM "$APP_PID"
  wait_until 10 gone "$APP_PID" && return 0
  kill -9 "$APP_PID"
  return 1
}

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
  APP_LABEL=$label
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

main_frame() { winlist "$APP_PID" | awk '$2 == 0 && $3 >= 480 && $4 >= 360 { print $3, $4; exit }'; }

# The window has settled when it is on screen and two samples half a second apart give the same frame.
frame_settled() {
  local first second
  first=$(main_frame)
  [ -n "$first" ] || return 1
  sleep 0.5
  second=$(main_frame)
  [ "$first" = "$second" ]
}

# The page announces itself to the shell through the bridge, so the shell log says when a real page, not the "Starting" page, runs.
last_report() {
  grep 'msg="page report"' "$DATA/shell.log" | tail -1 | sed -E 's/.*message="mishu-verify:(.*)"$/\1/; s/\\"/"/g'
}

report_count() { grep -c 'msg="page report"' "$DATA/shell.log"; }

# Hands the app a verify command (it only listens under MISHU_VERIFY_HOOKS=1): the command goes in a file, SIGWINCH tells the app to read it.
poke() {
  echo "$1" >"$DATA/verify-command"
  kill -WINCH "$APP_PID"
}

# Asks the page for a fresh report and waits until one is logged after the request.
ask_report() {
  local before
  before=$(report_count)
  poke report
  wait_until 10 bash -c "[ \"\$(grep -c 'msg=\"page report\"' '$DATA/shell.log')\" -gt $before ]"
}

report_field() { last_report | jq -r ".$1"; }

# Wails logs each message it handles at debug level on stderr, which the app only turns on under MISHU_VERIFY_HOOKS.
wails_message_count() { grep -c "DBG handleWindowMessage: Processing wails message message=$1\$" "$VERIFY_EVID/$APP_LABEL.stderr"; }

page_loads() { grep -c "msg=\"page loaded\" $1\$" "$DATA/shell.log"; }

# wait_until runs a command again and again, so a count to compare must be read inside it: at_least <counter> <arg> <n>.
at_least() { [ "$("$1" "$2")" -ge "$3" ]; }

# True once the app page, not the Starting page, has been requested after Node answered and a page load finished after that request.
app_page_loaded_closed() {
  awk '
    /msg="server ready"/ { ready = 1 }
    ready && /msg="page request" path=\// { requested = 1 }
    requested && /msg="page loaded" shown=false/ { found = 1 }
    END { exit !found }' "$DATA/shell.log"
}
