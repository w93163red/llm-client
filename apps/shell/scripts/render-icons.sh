#!/usr/bin/env bash
set -euo pipefail

SHELL_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
ASSETS=$SHELL_DIR/assets
WORK=$(mktemp -d "$SHELL_DIR/.render-icons.XXXXXX")
trap 'rm -rf "$WORK"' EXIT

swiftc -O "$SHELL_DIR/scripts/render-icon.swift" -o "$WORK/render-icon"
render() { "$WORK/render-icon" "$1" "$2" "$3"; }

render "$ASSETS/tray-glyph.svg" "$ASSETS/tray-template.png" 22
render "$ASSETS/tray-glyph.svg" "$ASSETS/tray-template@2x.png" 44

SET=$WORK/Mishu.iconset
mkdir "$SET"
for size in 16 32 128 256 512; do
  render "$ASSETS/app-icon.svg" "$SET/icon_${size}x${size}.png" "$size"
  render "$ASSETS/app-icon.svg" "$SET/icon_${size}x${size}@2x.png" $((size * 2))
done
iconutil -c icns "$SET" -o "$ASSETS/Mishu.icns"

mkdir -p "$ASSETS/linux"
for size in 48 128 256 512; do
  render "$ASSETS/app-icon.svg" "$ASSETS/linux/mishu-${size}.png" "$size"
done
echo "rendered $ASSETS"
