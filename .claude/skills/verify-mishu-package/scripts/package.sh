#!/usr/bin/env bash
set -uo pipefail
S=$(cd "$(dirname "$0")" && pwd)
. "$S/lib.sh"

finish() {
  "$S/evidence.sh"
  "$S/cleanup.sh"
}

case "${1:-all}" in
  all)
    "$S/build.sh" "${ARCH:-$(host_arch)}" || exit 1
    "$S/install.sh" || { "$S/cleanup.sh"; exit 1; }
    "$S/launch.sh" || { "$S/evidence.sh"; "$S/cleanup.sh"; exit 1; }
    "$S/doctor.sh" || { finish; exit 1; }
    "$S/drive.sh" all
    status=$?
    finish
    exit "$status"
    ;;
  break)
    name=${2:?usage: package.sh break relocate|datadir|repo-path|native-exec|native-sign|bun-missing|login-env|terminal-login|terminal-kill}
    case "$name" in
      relocate) scenario=relocate ;;
      datadir) scenario=data ;;
      repo-path) scenario=repo-paths ;;
      native-exec|native-sign) scenario=native ;;
      bun-missing) scenario=runtime ;;
      login-env) scenario=login-env ;;
      terminal-login|terminal-kill) scenario=terminal ;;
      *) echo "unknown break $name" >&2; exit 2 ;;
    esac
    export BREAK=$name
    SKIP_BUILD=1 "$S/build.sh" "${ARCH:-$(host_arch)}" || exit 1
    "$S/install.sh" || { "$S/cleanup.sh"; exit 1; }
    "$S/launch.sh" || { echo "launch failed under BREAK=$name"; }
    "$S/drive.sh" "$scenario"
    status=$?
    finish
    if [ "$status" = 0 ]; then
      echo "BREAK $name: the check stayed green, so it proves nothing"
      exit 1
    fi
    echo "BREAK $name: the check went red as it should"
    exit 0
    ;;
  *) echo "usage: package.sh all | break <name>" >&2; exit 2 ;;
esac
