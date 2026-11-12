#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq osascript go
[ -x "$BIN" ] || (cd "$REPO" && npm run build:shell) || exit 1

begin_run zoom
trap stop_app EXIT

page_is_the_app() { ask_report && [ "$(report_field shell)" = macos ] && [ -n "$(report_field sidebarPadLeft)" ]; }

start_main_window() {
  check "$1: the main window is on screen" wait_until 20 main_window
  check "$1: the page the proxy serves is the app" wait_until 30 page_is_the_app
  check "$1: the window frame has settled" wait_until 15 frame_settled
}

bounds_are() { [ "$(main_bounds)" = "$1" ]; }

double_click_and_wait_for() {
  local outcome=$1 before
  before=$(double_click_outcomes "$outcome")
  poke gesture
  wait_until 20 at_least double_click_outcomes "$outcome" $((before + 1))
}

# Arguments: the frame before the zoom, as x y width height.
zoomed_larger_than() {
  awk -v now="$(main_bounds)" -v before="$*" 'BEGIN { split(now, a, " "); split(before, b, " "); exit !(a[3] > b[3] && a[4] > b[4]) }'
}

start_app zoom --env MISHU_VERIFY_HOOKS=1
start_main_window zoom
START=$(main_bounds)
echo "frame before any double click (x y width height): $START" | tee -a "$VERIFY_EVID/drive.log"

for round in 1 2; do
  check "zoom, round $round: a double click on the title row zooms the window" double_click_and_wait_for zoomed
  check "zoom, round $round: the zoomed frame has settled" wait_until 15 frame_settled
  ZOOMED=$(main_bounds)
  echo "round $round zoomed (x y width height): $ZOOMED" | tee -a "$VERIFY_EVID/drive.log"
  check "zoom, round $round: CoreGraphics bounds are larger than the user's frame in both directions" zoomed_larger_than $START
  check "zoom, round $round: a second double click restores the frame the user had, to the point" double_click_and_wait_for restored
  check "zoom, round $round: CoreGraphics bounds equal the frame before the zoom ($START)" wait_until 10 bounds_are "$START"
  check "zoom, round $round: the restored frame has settled" wait_until 15 frame_settled
  echo "round $round restored (x y width height): $(main_bounds)" | tee -a "$VERIFY_EVID/drive.log"
done
cp "$DATA/shell.log" "$VERIFY_EVID/shell-zoom.log"
stop_app

APP_ARGS=(-AppleActionOnDoubleClick None)
start_app zoom-none --env MISHU_VERIFY_HOOKS=1
start_main_window "setting None"
START=$(main_bounds)
check "setting None: a double click is received and does nothing" double_click_and_wait_for nothing
check "setting None: the frame is as it was" bounds_are "$START"
cp "$DATA/shell.log" "$VERIFY_EVID/shell-none.log"
stop_app

APP_ARGS=(-AppleActionOnDoubleClick Minimize)
start_app zoom-minimize --env MISHU_VERIFY_HOOKS=1
start_main_window "setting Minimize"
check "setting Minimize: a double click is received and minimises" double_click_and_wait_for minimised
window_gone() { ! main_window; }
check "setting Minimize: the main window leaves the on-screen list" wait_until 10 window_gone
cp "$DATA/shell.log" "$VERIFY_EVID/shell-minimize.log"
APP_ARGS=()

echo "evidence: $VERIFY_EVID"
echo "PASS $PASSES, FAIL $FAILS"
[ "$FAILS" = 0 ]
