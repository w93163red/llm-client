#!/usr/bin/env bash
# Prints the run directory on stdout. Export it as RUN_DIR for the other helpers.
source "$(dirname "$0")/common.sh"

[[ -d "$REPO/node_modules/@deepseek-ai/cordis" ]] || (cd "$REPO" && npm ci >&2)

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
run="$EVIDENCE_ROOT/$stamp"
mkdir -p "$run"
scratch="$(mktemp -d "${TMPDIR:-/tmp}/mishu-plugin-host-verify.XXXXXX")"
echo "$scratch" >"$run/scratch-path"
jq -n \
  --arg stamp "$stamp" \
  --arg repo "$REPO" \
  --arg sha "$(git -C "$REPO" rev-parse HEAD)" \
  --arg node "$(node --version)" \
  --arg cordis "$(jq -r .version "$REPO/node_modules/@deepseek-ai/cordis/package.json")" \
  '{stamp: $stamp, repo: $repo, gitSha: $sha, node: $node, cordis: $cordis}' >"$run/meta.json"
echo "$run"
