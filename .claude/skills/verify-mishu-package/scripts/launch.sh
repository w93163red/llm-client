#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq lsof
load_state
[ -d "$VERIFY_APP" ] || { echo "no app copy; run install.sh" >&2; exit 2; }

for tool in node bun bunx claude codex; do
  if PATH=$CLEAN_PATH command -v "$tool" >/dev/null 2>&1; then
    echo "the clean PATH $CLEAN_PATH still finds $tool; the test would prove nothing" >&2
    exit 2
  fi
done

if [ ! -f "$VERIFY_SCRATCH/fake-agent.mjs" ]; then
  (cd "$REPO" && node scripts/package/bundle.ts packages/acp-fake-agent/src/main.ts "$VERIFY_SCRATCH/fake-agent.mjs")
fi

FAKE_BIN=$VERIFY_HOME/fakebin
mkdir -p "$FAKE_BIN"
printf '#!/bin/sh\necho fake\n' >"$FAKE_BIN/mishu-fake-tool"
cp "$FAKE_BIN/mishu-fake-tool" "$FAKE_BIN/opencode"
chmod +x "$FAKE_BIN/mishu-fake-tool" "$FAKE_BIN/opencode"
printf 'ZPROFILE_RAN=yes\nexport PATH="$HOME/fakebin:$PATH"\n' >"$VERIFY_HOME/.zprofile"
cp "$VERIFY_HOME/.zprofile" "$VERIFY_HOME/.bash_profile"
mkdir -p "$VERIFY_HOME/.codex" "$VERIFY_HOME/.claude"
printf 'export PROBE_FROM_ZSHRC=zshrc-value\n' >"$VERIFY_HOME/.zshrc"
cp "$VERIFY_HOME/.zshrc" "$VERIFY_HOME/.bashrc"

if [ "${BREAK:-}" = terminal-kill ]; then
  perl -pi -e 's/^\tasync killSession\(sessionId\) \{$/\tasync killSession(sessionId) { return;/' "$VERIFY_APP/Contents/Resources/server/main.mjs"
  grep -q 'killSession(sessionId) { return;' "$VERIFY_APP/Contents/Resources/server/main.mjs" || { echo "the terminal-kill fault did not apply" >&2; exit 2; }
fi
if [ "${BREAK:-}" = terminal-login ]; then
  perl -pi -e 's/options\.shellArgs \?\? \["-l"\]/options.shellArgs ?? []/' "$VERIFY_APP/Contents/Resources/server/main.mjs"
  grep -q 'options.shellArgs ?? \[\]' "$VERIFY_APP/Contents/Resources/server/main.mjs" || { echo "the terminal-login fault did not apply" >&2; exit 2; }
fi

EXTRA_ENV=()
if [ "${BREAK:-}" = login-env ]; then
  EXTRA_ENV+=(--env MISHU_LOGIN_ENV=0)
fi
if [ "${BREAK:-}" = datadir ]; then
  VERIFY_DATA=$VERIFY_SCRATCH/elsewhere
  EXTRA_ENV+=(--env "MISHU_DATA_DIR=$VERIFY_DATA")
else
  VERIFY_DATA=$(expected_data_dir)
fi

TAG=${1:-first}
isolated_open_args "$VERIFY_SCRATCH" "$VERIFY_DATA"
open -n "$VERIFY_APP" \
  "${ISOLATED_OPEN_ARGS[@]}" --env "PATH=$CLEAN_PATH" \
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
