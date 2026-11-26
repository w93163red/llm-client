#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq osascript go
ensure_app_built || exit 1

begin_run bridge
trap stop_app EXIT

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

WAILS_DRAG0=$(wails_message_count wails:drag)
REPORTS0=$(report_count)
poke resize
check "bridge: the sidebar resize press, 6px from the top of the window, reports back" wait_until 10 at_least report_count "" $((REPORTS0 + 1))
last_report >"$VERIFY_EVID/report-resize.json"
check "bridge: at 6px from the top the element under the pointer is the resize handle, not the title row" test "$(report_field resize.topIsHandle)" = true
check "bridge: the handle is a no-drag region" test "$(report_field resize.draggable)" = no-drag
check "bridge: a press and move on the handle changes the sidebar width in the real WKWebView" test "$(report_field resize.after)" -gt "$(report_field resize.before)"
check "bridge: the press on the handle did not start a window drag (no wails:drag)" test "$(wails_message_count wails:drag)" -eq "$WAILS_DRAG0"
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
stop_app

start_app_slow_node late 6 --env MISHU_VERIFY_HOOKS=1
check "bridge, late page: the main window is on screen" wait_until 20 main_window
poke fullscreen
late_page_in_fullscreen() { ask_report && [ "$(report_field shell)" = macos ] && [ "$(report_field fullscreen)" = true ] && [ "$(report_field sidebarPadLeft)" = 10px ]; }
check "bridge, late page: the app page shows up in full screen with no traffic light padding" wait_until 40 late_page_in_fullscreen
cp "$DATA/shell.log" "$VERIFY_EVID/shell-late.log"

echo "evidence: $VERIFY_EVID"
echo "PASS $PASSES, FAIL $FAILS"
[ "$FAILS" = 0 ]
