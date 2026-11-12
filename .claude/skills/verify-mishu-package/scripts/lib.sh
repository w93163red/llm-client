#!/usr/bin/env bash
. "$(dirname "${BASH_SOURCE[0]}")/../../../../scripts/verify/common.sh"
SKILL_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
REPO=$(cd "$SKILL_DIR/../../.." && pwd)
STATE_DIR=$REPO/.scratch/verify-package
export SCRATCH_ROOT=${MISHU_VERIFY_SCRATCH_ROOT:-$HOME/Library/Caches/mishu-verify-package}
EVIDENCE_ROOT=$(evidence_root "$REPO" package)
BUNDLE_ID=app.mishu.shell
export CLEAN_PATH=/usr/bin:/bin:/usr/sbin:/sbin
export EVIDENCE_ROOT

write_state() {
  : >"$STATE_DIR/current.env"
  local name
  for name in "$@"; do
    printf 'export %s=%q\n' "$name" "${!name}" >>"$STATE_DIR/current.env"
  done
}

save_state() { write_state VERIFY_EVID VERIFY_SCRATCH VERIFY_HOME VERIFY_DMG VERIFY_APP VERIFY_PID VERIFY_DATA VERIFY_ARCH; }

expected_data_dir() { echo "$VERIFY_HOME/Library/Application Support/$BUNDLE_ID"; }
shell_state() { jq -r ".$1" "$VERIFY_DATA/shell-state.json" 2>/dev/null; }
alive() { kill -0 "$1" 2>/dev/null; }

wait_until() {
  local seconds=$1
  shift
  local end=$((SECONDS + seconds))
  while [ "$SECONDS" -lt "$end" ]; do
    "$@" 2>/dev/null && return 0
    sleep 0.2
  done
  return 1
}

PASSES=0
FAILS=0
check() {
  local name=$1
  shift
  if "$@" >/dev/null 2>&1; then
    PASSES=$((PASSES + 1))
    echo "PASS $name" | tee -a "$VERIFY_EVID/drive.log"
  else
    FAILS=$((FAILS + 1))
    echo "FAIL $name" | tee -a "$VERIFY_EVID/drive.log"
  fi
}

proxy_base() { echo "http://127.0.0.1:$(shell_state proxyPort)"; }
enter() { curl -s -o /dev/null -c "$VERIFY_EVID/cookies.txt" "$(shell_state launchUrl)"; }
api() { curl -s -b "$VERIFY_EVID/cookies.txt" -H 'content-type: application/json' "$@"; }

host_arch() { if [ "$(uname -m)" = arm64 ]; then echo arm64; else echo x64; fi; }
