#!/usr/bin/env bash
# Writes SUMMARY.md and checksums.txt into RUN_DIR from what drive.sh recorded.
source "$(dirname "$0")/common.sh"
need_run_dir
{
  echo "# Plugin host verification"
  echo
  jq -r '"Run \(.stamp), git \(.gitSha), node \(.node), cordis \(.cordis)"' "$RUN_DIR/meta.json"
  echo
  echo "| Feature | Passed | Failed |"
  echo "|---|---|---|"
  while IFS= read -r file; do
    echo "| ${file#"$RUN_DIR"/} | $(grep -c '^PASS' "$file" || true) | $(grep -c '^FAIL' "$file" || true) |"
  done < <(find "$RUN_DIR" -name assertions.txt | sort)
} >"$RUN_DIR/SUMMARY.md"
(cd "$RUN_DIR" && find . -type f ! -name checksums.txt | sort | xargs shasum -a 256) >"$RUN_DIR/checksums.txt"
cat "$RUN_DIR/SUMMARY.md"
! find "$RUN_DIR" -name assertions.txt -exec grep -l '^FAIL' {} + | grep -q .
