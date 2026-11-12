#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need jq lsof ps perl osascript plutil iconutil sips
[ -x "$BIN" ] || (cd "$REPO" && npm run build:shell) || exit 1

begin_run tray
trap stop_app EXIT

statusbar >"$VERIFY_EVID/statusbar-before.txt"
start_app tray
check "tray: the app is up in window mode (a Foreground app)" bash -c "lsappinfo info -only applicationtype \"\$(lsappinfo find pid=$APP_PID)\" | grep -q Foreground"
check "tray: the main window is on screen" wait_until 20 main_window

# A square 22 pt template image draws about as wide as the bar is high; the old text label drew wider.
new_item() {
  statusbar >"$VERIFY_EVID/statusbar-after.txt"
  awk -v bar="$VERIFY_EVID/statusbar-before.txt" '
    BEGIN { while ((getline line < bar) > 0) { split(line, f, " "); seen[f[1]] = 1; height = f[4] } }
    !($1 in seen) && $4 == height && $3 >= height && $3 <= height * 1.5 { print; found = 1 }
    END { exit !found }' "$VERIFY_EVID/statusbar-after.txt" >"$VERIFY_EVID/statusbar-new.txt"
}
check "tray: a new status-bar item (layer 25, bar height, icon-sized width) appears after launch" wait_until 20 new_item
echo "new status item (number layer width height): $(tr '\n' ' ' <"$VERIFY_EVID/statusbar-new.txt")" >>"$VERIFY_EVID/drive.log"
ITEM=$(awk 'NR == 1 { print $1 }' "$VERIFY_EVID/statusbar-new.txt")

check "tray: the bundle's Info.plist names the Mishu icon file" bash -c "[ \"\$(plutil -extract CFBundleIconFile raw '$APP/Contents/Info.plist')\" = Mishu ]"
ICONSET=$VERIFY_EVID/Mishu.iconset
check "tray: Mishu.icns in the bundle unpacks to a ten-image iconset" bash -c "iconutil -c iconset '$APP/Contents/Resources/Mishu.icns' -o '$ICONSET' && [ \"\$(ls '$ICONSET' | wc -l)\" -eq 10 ]"
check "tray: its largest image is 1024 pixels wide" bash -c "[ \"\$(sips -g pixelWidth '$ICONSET/icon_512x512@2x.png' | awk '/pixelWidth/ { print \$2 }')\" = 1024 ]"

quit_app
check "tray: the app is gone after SIGTERM" gone "$APP_PID"
item_removed() { statusbar | awk -v n="$ITEM" '$1 == n { found = 1 } END { exit found }'; }
check "tray: the status item leaves the bar with the app" wait_until 10 item_removed

echo "evidence: $VERIFY_EVID"
echo "PASS $PASSES, FAIL $FAILS"
[ "$FAILS" = 0 ]
