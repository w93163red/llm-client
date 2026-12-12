#!/usr/bin/env bash
source "$(dirname "$0")/common.sh"
status=0
ok() { echo "ok   $*"; }
bad() { echo "FAIL $*"; status=1; }

command -v jq >/dev/null && ok "jq present" || bad "jq missing (brew install jq)"
major="$(node --version | sed 's/^v\([0-9]*\).*/\1/')"
[[ "$major" -ge 24 ]] && ok "node $(node --version) (>= 24)" || bad "node $(node --version) is older than 24"
[[ -f "$PKG/src/cli.ts" ]] && ok "cli at $PKG/src/cli.ts" || bad "cli missing at $PKG/src/cli.ts"
cordis="$(jq -r .version "$REPO/node_modules/@deepseek-ai/cordis/package.json" 2>/dev/null || true)"
[[ "$cordis" == "4.1.0" ]] && ok "cordis $cordis" || bad "cordis is '${cordis:-not installed}', expected 4.1.0 (run bun install in $REPO)"
[[ -L "$REPO/node_modules/@mishu/protocol" ]] && ok "@mishu/protocol linked to the workspace" || bad "@mishu/protocol is not a workspace link"
[[ -d "$PLUGINS/greeter" && -d "$FIXTURES/ok" ]] && ok "fixtures present" || bad "fixtures missing under $FIXTURES"
[[ -f "$REPO/apps/server/src/main.ts" && -d "$PLUGINS/needs-fix" ]] && ok "server entry and the needs-fix fixture present" || bad "apps/server/src/main.ts or the needs-fix fixture is missing"
echo "repo $REPO at $(git -C "$REPO" rev-parse --short HEAD)"
if report="$(cd "$REPO" && node packages/plugin-host/src/cli.ts "$PLUGINS/greeter" 2>&1)"; then
  [[ "$(jq -r '.plugins[0].state' <<<"$report")" == "active" ]] && ok "smoke boot of fixture greeter is active" || bad "smoke boot did not reach active"
else
  bad "smoke boot crashed: $report"
fi
echo "evidence root $EVIDENCE_ROOT"
exit "$status"
