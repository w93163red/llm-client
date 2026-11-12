#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq osascript go
[ -x "$BIN" ] || (cd "$REPO" && npm run build:shell) || exit 1

begin_run bridge
trap stop_app EXIT

REAL_NODE=$(command -v node)
page_is_the_app() { ask_report && [ "$(report_field shell)" = macos ] && [ -n "$(report_field sidebarPadLeft)" ]; }

start_app bridge --env MISHU_VERIFY_HOOKS=1
check "bridge: the main window is on screen" wait_until 20 main_window
check "bridge: the page the proxy serves is the app, and it reports through the bridge" wait_until 30 page_is_the_app
PROXY_PORT=$(jq -r .proxyPort "$DATA/shell-state.json")
last_report >"$VERIFY_EVID/report-start.json"

check "bridge: window.webkit.messageHandlers.external.postMessage is a function in the real WKWebView" test "$(report_field bridge)" = function
check "bridge: the page came from our proxy (origin http://127.0.0.1:$PROXY_PORT)" grep -q "origin=http://127.0.0.1:$PROXY_PORT/ message" "$DATA/shell.log"
check "bridge: the page set data-shell=macos from the bridge" test "$(report_field shell)" = macos
check "bridge: it is the app root, not the Starting page" test "$(report_field path)" = /
check "bridge: the traffic light padding is 22px on the sidebar header" test "$(report_field sidebarPadLeft)" = 22px
check "bridge: it is not in full screen" test "$(report_field fullscreen)" = false
check "bridge: the page's runtime-ready message reached Wails" test "$(wails_message_count wails:runtime:ready)" -ge 1

check "bridge: the window frame has settled" wait_until 15 frame_settled
read -r W0 H0 < <(main_frame)
echo "frame before the double click: $W0 x $H0" | tee -a "$VERIFY_EVID/drive.log"
DBL0=$(wails_message_count wails:drag:doubleclick)
poke gesture
frame_changed() { [ "$(main_frame)" != "$W0 $H0" ] && [ -n "$(main_frame)" ]; }
check "bridge: a double click on the title row reaches Wails (wails:drag:doubleclick logged)" wait_until 10 at_least wails_message_count wails:drag:doubleclick $((DBL0 + 1))
check "bridge: and Wails zooms the window (CoreGraphics bounds change)" wait_until 10 frame_changed
read -r W1 H1 < <(main_frame)
echo "frame after the double click: $W1 x $H1" | tee -a "$VERIFY_EVID/drive.log"
check "bridge: the zoomed frame has settled" wait_until 15 frame_settled
poke gesture
check "bridge: a second double click is delivered too" wait_until 10 at_least wails_message_count wails:drag:doubleclick $((DBL0 + 2))
echo "frame after the second double click: $(main_frame) (AppKit does not zoom this window back here, with a native title bar too; not asserted)" | tee -a "$VERIFY_EVID/drive.log"

# Wails ignores a drag in full screen, so a press without a native mouse event starts nothing.
poke fullscreen
in_fullscreen() { ask_report && [ "$(report_field fullscreen)" = true ]; }
check "bridge: entering full screen reaches the page through Wails' window event and ExecJS" wait_until 15 in_fullscreen
check "bridge: in full screen the traffic light padding is gone (10px, the base padding)" test "$(report_field sidebarPadLeft)" = 10px
check "bridge: data-shell stays in full screen" test "$(report_field shell)" = macos
DRAG0=$(wails_message_count wails:drag)
poke gesture
check "bridge: a press and move on the title row reaches Wails (wails:drag logged)" wait_until 10 at_least wails_message_count wails:drag $((DRAG0 + 1))
LOADS0=$(page_loads shown=true)
poke reload
check "bridge: the page reloads in full screen" wait_until 20 at_least page_loads shown=true $((LOADS0 + 1))
reloaded_in_fullscreen() { ask_report && [ "$(report_field fullscreen)" = true ] && [ "$(report_field sidebarPadLeft)" = 10px ]; }
check "bridge: the reloaded page learns it is in full screen (no traffic light padding)" wait_until 20 reloaded_in_fullscreen
poke fullscreen
out_of_fullscreen() { ask_report && [ "$(report_field fullscreen)" = false ]; }
check "bridge: leaving full screen reaches the page" wait_until 15 out_of_fullscreen
check "bridge: the 22px comes back on exit" test "$(report_field sidebarPadLeft)" = 22px
cp "$DATA/shell.log" "$VERIFY_EVID/shell.log"
quit_app
stop_app

# Node answers late, so the window shows the Starting page when full screen begins; the app page that replaces it must learn the state.
start_app late --env MISHU_VERIFY_HOOKS=1 --env MISHU_NODE="$SKILL_DIR/scripts/slow-node.sh" --env MISHU_VERIFY_REAL_NODE="$REAL_NODE" --env MISHU_VERIFY_NODE_DELAY=6
check "bridge, late page: the main window is on screen" wait_until 20 main_window
poke fullscreen
late_page_in_fullscreen() { ask_report && [ "$(report_field shell)" = macos ] && [ "$(report_field fullscreen)" = true ] && [ "$(report_field sidebarPadLeft)" = 10px ]; }
check "bridge, late page: the app page shows up in full screen with no traffic light padding" wait_until 40 late_page_in_fullscreen
cp "$DATA/shell.log" "$VERIFY_EVID/shell-late.log"

echo "evidence: $VERIFY_EVID"
echo "PASS $PASSES, FAIL $FAILS"
[ "$FAILS" = 0 ]
