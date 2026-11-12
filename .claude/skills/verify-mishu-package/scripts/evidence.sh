#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
load_state
cd "$VERIFY_EVID" || exit 2

for f in shell.log server.log shell-state.json; do
  [ -f "$VERIFY_DATA/$f" ] && cp "$VERIFY_DATA/$f" "data-$f"
done
rm -f cookies.txt
redact() { sed -i '' -E 's/(s=)[0-9a-f]{16,}/\1REDACTED/g; s/(mishu_shell=)[0-9a-f]{16,}/\1REDACTED/g' "$@"; }
for f in *.txt *.log *.json *.stdout *.stderr; do [ -f "$f" ] && redact "$f"; done

{
  echo "# Package verification run"
  echo
  echo "- arch: $VERIFY_ARCH"
  echo "- dmg: $(basename "$VERIFY_DMG"), $(du -h "$VERIFY_DMG" | cut -f1)"
  echo "- host: $(sw_vers -productName) $(sw_vers -productVersion), $(uname -m)"
  echo "- finished: $(date '+%Y-%m-%d %H:%M:%S')"
  echo "- PASS lines: $(grep -c '^PASS ' drive.log 2>/dev/null || echo 0)"
  echo "- FAIL lines: $(grep -c '^FAIL ' drive.log 2>/dev/null || echo 0)"
  echo "- SKIP lines: $(grep -c '^SKIP ' drive.log 2>/dev/null || echo 0)"
  echo
  echo '```'
  cat drive.log 2>/dev/null
  echo '```'
} >SUMMARY.md

rm -f checksums.txt
find . -type f ! -name checksums.txt | sort | xargs shasum -a 256 >checksums.txt
echo "evidence: $VERIFY_EVID ($(wc -l <checksums.txt | tr -d ' ') files)"
