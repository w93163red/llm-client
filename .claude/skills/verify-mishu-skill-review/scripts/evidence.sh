#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq shasum
load_state

curl -fsS "$MISHU_VERIFY_URL/api/skill-review/settings" | jq . >"$MISHU_VERIFY_EVID/final-settings.json"
curl -fsS "$MISHU_VERIFY_URL/api/skill-review/log" | jq . >"$MISHU_VERIFY_EVID/final-log.json"
curl -fsS "$MISHU_VERIFY_URL/api/skill-review/skills" | jq . >"$MISHU_VERIFY_EVID/final-skills.json"
curl -fsS "$MISHU_VERIFY_URL/api/skill-review/snapshots" | jq . >"$MISHU_VERIFY_EVID/final-snapshots.json"
curl -fsS "$MISHU_VERIFY_URL/api/skill-review/sources" | jq . >"$MISHU_VERIFY_EVID/final-sources.json"
cp "$MISHU_VERIFY_DATA/skill-review/sources.json" "$MISHU_VERIFY_EVID/sources.json" 2>/dev/null || true
curl -fsS "$MISHU_VERIFY_URL/api/slots/settings.section" | jq . >"$MISHU_VERIFY_EVID/final-slot.json"
mkdir -p "$MISHU_VERIFY_EVID/library"
cp -R "$MISHU_VERIFY_DATA/skills/." "$MISHU_VERIFY_EVID/library/" 2>/dev/null || true
mkdir -p "$MISHU_VERIFY_EVID/skill-snapshots"
cp -R "$MISHU_VERIFY_DATA/skill-snapshots/." "$MISHU_VERIFY_EVID/skill-snapshots/" 2>/dev/null || true
cp "$MISHU_VERIFY_DATA/skill-review/provenance.json" "$MISHU_VERIFY_EVID/provenance.json" 2>/dev/null || true
{
  echo "# skill-review verification summary"
  echo "fork support: $MISHU_VERIFY_FORK, idle fallback: $MISHU_VERIFY_IDLE_MS ms"
  for f in "$MISHU_VERIFY_EVID"/drive-*.txt; do [ -f "$f" ] && echo "$(basename "$f" .txt): $(tail -1 "$f")"; done
  echo "reviews logged: $(jq '.entries | length' "$MISHU_VERIFY_EVID/final-log.json")"
  jq -r '.entries[] | "  \(.style)\t\(.outcome.kind)\t\(.line)"' "$MISHU_VERIFY_EVID/final-log.json"
} >"$MISHU_VERIFY_EVID/SUMMARY.md"
(cd "$MISHU_VERIFY_EVID" && find . -type f ! -name checksums.txt ! -name server.log | sort | xargs shasum -a 256 >checksums.txt)
cat "$MISHU_VERIFY_EVID/SUMMARY.md"
