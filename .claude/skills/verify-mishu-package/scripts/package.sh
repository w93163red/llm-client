#!/usr/bin/env bash
# One command for the whole proof.
#   package.sh all              build the dmg, install a copy, launch, drive every scenario, evidence, cleanup
#   package.sh break <name>     run one check with a deliberate fault and expect it to go red
#                               names: relocate (check 3), datadir (check 4), repo-path (check 7)
# Env: ARCH (default: this Mac), SKIP_BUILD=1 reuse dist/, MISHU_PACKAGE_REAL_INSTALL=1 run the real npm install check.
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
    name=${2:?usage: package.sh break relocate|datadir|repo-path}
    case "$name" in
      relocate) scenario=relocate ;;
      datadir) scenario=data ;;
      repo-path) scenario=repo-paths ;;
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
