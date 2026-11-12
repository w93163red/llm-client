#!/usr/bin/env bash
# Opens the copied Mishu.app through LaunchServices with a scratch HOME and a PATH holding no node, npm, claude or codex.
set -euo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq lsof
load_state
[ -d "$VERIFY_APP" ] || { echo "no app copy; run install.sh" >&2; exit 2; }

for tool in node npm npx claude codex; do
  if PATH=$CLEAN_PATH command -v "$tool" >/dev/null 2>&1; then
    echo "the clean PATH $CLEAN_PATH still finds $tool; the test would prove nothing" >&2
    exit 2
  fi
done

if [ ! -f "$VERIFY_SCRATCH/fake-agent.mjs" ]; then
  (cd "$REPO" && node scripts/package/bundle.ts packages/acp-fake-agent/src/main.ts "$VERIFY_SCRATCH/fake-agent.mjs")
fi

EXTRA_ENV=()
if [ "${BREAK:-}" = datadir ]; then
  VERIFY_DATA=$VERIFY_SCRATCH/elsewhere
  EXTRA_ENV+=(--env "MISHU_DATA_DIR=$VERIFY_DATA")
else
  VERIFY_DATA=$(expected_data_dir)
fi

TAG=${1:-first}
open -n "$VERIFY_APP" \
  --env "HOME=$VERIFY_HOME" --env "PATH=$CLEAN_PATH" \
  --env MISHU_DEV_FAKE_AGENT=1 --env "MISHU_FAKE_AGENT_ENTRY=$VERIFY_SCRATCH/fake-agent.mjs" \
  --env MISHU_EXTRA_PATH_DIRS=/nonexistent \
  ${EXTRA_ENV[@]+"${EXTRA_ENV[@]}"} \
  --stdout "$VERIFY_EVID/app-$TAG.stdout" --stderr "$VERIFY_EVID/app-$TAG.stderr"

ready() {
  [ -s "$VERIFY_DATA/shell-state.json" ] || return 1
  [ "$(jq -r .serverPort "$VERIFY_DATA/shell-state.json")" != 0 ]
}
if ! wait_until 40 ready; then
  echo "the app did not report a ready server within 40 s" >&2
  tail -20 "$VERIFY_EVID/app-$TAG.stderr" "$VERIFY_DATA/shell.log" 2>/dev/null >&2 || true
  exit 1
fi
VERIFY_PID=$(jq -r .pid "$VERIFY_DATA/shell-state.json")
save_state
echo "ready: shell pid $VERIFY_PID, proxy port $(shell_state proxyPort), server port $(shell_state serverPort)"
