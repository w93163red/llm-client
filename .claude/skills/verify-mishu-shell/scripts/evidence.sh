#!/usr/bin/env bash
# Writes SUMMARY.md and checksums.txt into the run's evidence dir. Run it before cleanup.
set -uo pipefail
. "$(dirname "$0")/lib.sh"
load_state
cd "$VERIFY_EVID" || exit 2

[ -f "$VERIFY_DATA/shell.log" ] && cp "$VERIFY_DATA/shell.log" shell.log
[ -f "$VERIFY_DATA/server.log" ] && cp "$VERIFY_DATA/server.log" server.log
[ -f "$VERIFY_DATA/shell-state.json" ] && cp "$VERIFY_DATA/shell-state.json" shell-state.json
rm -f cookies.txt
redact() { sed -i '' -E 's/(s=)[0-9a-f]{16,}/\1REDACTED/g; s/(mishu_shell=)[0-9a-f]{16,}/\1REDACTED/g' "$@"; }
for f in *.txt *.stdout *.stderr *.log *.json; do [ -f "$f" ] && redact "$f"; done

{
  echo "# Shell verification run"
  echo
  echo "- mode: $VERIFY_MODE"
  echo "- host: $(sw_vers -productName) $(sw_vers -productVersion), $(uname -m)"
  echo "- binary: $BIN"
  echo "- finished: $(date '+%Y-%m-%d %H:%M:%S')"
  echo "- PASS lines: $(grep -c '^PASS ' drive.log 2>/dev/null || echo 0)"
  echo "- FAIL lines: $(grep -c '^FAIL ' drive.log 2>/dev/null || echo 0)"
  echo
  echo '```'
  cat drive.log 2>/dev/null
  echo '```'
} >SUMMARY.md

rm -f checksums.txt
find . -type f ! -name checksums.txt | sort | xargs shasum -a 256 >checksums.txt
echo "evidence: $VERIFY_EVID ($(wc -l <checksums.txt | tr -d ' ') files)"
