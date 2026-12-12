#!/usr/bin/env bash
set -euo pipefail

SHELL_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
REPO=$(cd "$SHELL_DIR/../.." && pwd)
APP=$SHELL_DIR/build/Mishu.app
NODE=$(command -v node || true)

[ -n "$NODE" ] || { echo "node not found on PATH" >&2; exit 1; }
[ -d "$REPO/node_modules" ] || { echo "run bun install first" >&2; exit 1; }
[ -f "$REPO/apps/server/src/main.ts" ] || { echo "apps/server/src/main.ts missing" >&2; exit 1; }

(cd "$REPO" && bun run --cwd apps/web build >/dev/null)

rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"

# cgo compiles Wails' Objective-C for the newest SDK while Go links at macOS 11; pin both to 13 or ld warns about the mismatch.
export MACOSX_DEPLOYMENT_TARGET=13.0
export CGO_CFLAGS="-mmacosx-version-min=13.0"
export CGO_LDFLAGS="-mmacosx-version-min=13.0"
(cd "$SHELL_DIR" && go build -o "$APP/Contents/MacOS/Mishu" .)

cat >"$APP/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>Mishu</string>
  <key>CFBundleDisplayName</key><string>Mishu</string>
  <key>CFBundleIdentifier</key><string>app.mishu.shell</string>
  <key>CFBundleExecutable</key><string>Mishu</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleIconFile</key><string>Mishu</string>
  <key>CFBundleVersion</key><string>0.0.0</string>
  <key>CFBundleShortVersionString</key><string>0.0.0</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSAppTransportSecurity</key>
  <dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict>
</plist>
PLIST

cp "$SHELL_DIR/assets/Mishu.icns" "$APP/Contents/Resources/Mishu.icns"

cat >"$APP/Contents/Resources/shell.json" <<JSON
{"node": "$NODE", "serverEntry": "$REPO/apps/server/src/main.ts", "webDir": "$REPO/apps/web/dist"}
JSON

codesign --force --deep --sign - "$APP" >/dev/null

echo "built $APP"
