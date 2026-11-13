#!/usr/bin/env bash
# Host side of the Debian package check. The package is installed and run inside Docker containers, never on the host.
set -uo pipefail
S=$(cd "$(dirname "$0")" && pwd)
. "$S/../lib.sh"
need docker jq node npm

ARCH=${ARCH:-$(host_arch)}
case "$ARCH" in
  arm64) PLATFORM=linux/arm64 DEB_ARCH=arm64 ;;
  x64) PLATFORM=linux/amd64 DEB_ARCH=amd64 ;;
  *) echo "ARCH must be arm64 or x64" >&2; exit 2 ;;
esac
DISTROS=${DISTROS:-"debian:bookworm ubuntu:24.04"}
TS=${DEB_RUN_TS:-$(date +%Y%m%d-%H%M%S)}
RUN_EVID=$EVIDENCE_ROOT/$TS-deb-$ARCH
SCRATCH=$SCRATCH_ROOT/$TS-deb-$ARCH
VERSION=$(jq -r .version "$REPO/package.json")
DEB=$REPO/dist/mishu_${VERSION}_${DEB_ARCH}.deb

build() {
  (cd "$REPO" && npm run package -- --target deb --arch "$ARCH") 2>&1 | tee "$RUN_EVID/package.log"
  [ "${PIPESTATUS[0]}" = 0 ]
}

image_tag() { echo "mishu-linux-deb-test:$(tr ':' '-' <<<"$1")-$ARCH"; }

run_distro() {
  local distro=$1 tag ctx evid started status
  tag=$(image_tag "$distro")
  evid=$RUN_EVID/$(tr ':' '-' <<<"$distro")
  ctx=$SCRATCH/ctx-$(tr ':' '-' <<<"$distro")
  mkdir -p "$evid" "$ctx"
  cp "$DEB" "$ctx/mishu.deb"
  cp "$S/Dockerfile" "$ctx/Dockerfile"
  echo "== $distro $PLATFORM: install the .deb into a clean image"
  started=$SECONDS
  docker build --platform "$PLATFORM" --progress=plain --build-arg "BASE=$distro" --tag "$tag" "$ctx" >"$evid/image-build.log" 2>&1 || { echo "FAIL image build for $distro (see $evid/image-build.log)"; return 1; }
  echo "image build (apt installs the .deb with its dependencies, then the test tools): $((SECONDS - started)) s" | tee -a "$RUN_EVID/timings.txt"
  grep -A40 'The following NEW packages will be installed' "$evid/image-build.log" | head -60 >"$evid/apt-new-packages.txt"

  echo "== $distro: drive"
  isolated_env_pairs /scratch/run
  local envs=() pair
  for pair in "${ISOLATED_ENV[@]}"; do envs+=(-e "$pair"); done
  started=$SECONDS
  docker run --rm --init --platform "$PLATFORM" --name "mishu-linux-deb-run-$ARCH-$(tr ':.' '--' <<<"$distro")" \
    -v "$evid:/evidence" -v "$S/inside.sh:/inside.sh:ro" -v "$SCRATCH/fake-agent.mjs:/work/fake-agent.mjs:ro" \
    -e EVID=/evidence -e "DISTRO=$distro" -e "ARCH=$ARCH" -e "BREAK=${BREAK:-}" -e "SCENARIOS=${SCENARIOS:-install window quit-dialog dark close orphan adapter purge}" \
    -e "MISHU_PACKAGE_REAL_INSTALL=${MISHU_PACKAGE_REAL_INSTALL:-}" -e "INSTALL_TIMEOUT_S=${INSTALL_TIMEOUT_S:-900}" \
    "${envs[@]}" "$tag" bash /inside.sh
  status=$?
  echo "drive $distro: $((SECONDS - started)) s, exit $status" | tee -a "$RUN_EVID/timings.txt"
  return "$status"
}

finish() {
  local f
  for f in "$RUN_EVID"/*/*.log "$RUN_EVID"/*/*.stdout "$RUN_EVID"/*/*.stderr "$RUN_EVID"/*/*.txt "$RUN_EVID"/*/*.headers; do
    [ -f "$f" ] && sed -i '' -E 's/(s=)[0-9a-f]{16,}/\1REDACTED/g; s/(mishu_shell=)[0-9a-f]{16,}/\1REDACTED/g' "$f"
  done
  {
    echo "# Debian package verification run"
    echo
    echo "- arch: $ARCH ($PLATFORM), host: $(uname -sm) with Docker $(docker version --format '{{.Server.Version}}' 2>/dev/null)"
    echo "- deb: $(basename "$DEB"), $(du -h "$DEB" | cut -f1)"
    echo "- finished: $(date '+%Y-%m-%d %H:%M:%S')"
    echo
    echo '```'
    cat "$RUN_EVID/timings.txt" 2>/dev/null
    echo '```'
    for f in "$RUN_EVID"/*/drive.log; do
      [ -f "$f" ] || continue
      echo
      echo "## $(basename "$(dirname "$f")")"
      echo '```'
      cat "$f"
      echo '```'
    done
  } >"$RUN_EVID/SUMMARY.md"
  (cd "$RUN_EVID" && find . -type f ! -name checksums.txt | sort | xargs shasum -a 256 >checksums.txt)
  echo "evidence: $RUN_EVID"
}

prepare() {
  mkdir -p "$RUN_EVID" "$SCRATCH"
  [ -f "$SCRATCH/fake-agent.mjs" ] || (cd "$REPO" && node scripts/package/bundle.ts packages/acp-fake-agent/src/main.ts "$SCRATCH/fake-agent.mjs")
  [ -f "$DEB" ] || { echo "no $DEB; run without SKIP_BUILD" >&2; return 1; }
}

cleanup() {
  docker ps -aq --filter 'name=mishu-linux-deb-run-' | xargs -r docker rm -f >/dev/null 2>&1
  local distro
  for distro in $DISTROS; do docker rmi -f "$(image_tag "$distro")" >/dev/null 2>&1; done
  rm -rf "$SCRATCH"
  echo "removed the test containers, images and $SCRATCH"
}

run_all() {
  mkdir -p "$RUN_EVID"
  if [ "${SKIP_BUILD:-}" = 1 ] && [ -f "$DEB" ]; then
    echo "SKIP_BUILD=1: using $DEB"
  else
    started=$SECONDS
    build || { echo "FAIL build"; return 1; }
    echo "package --target deb --arch $ARCH: $((SECONDS - started)) s" | tee -a "$RUN_EVID/timings.txt"
  fi
  prepare || return 1
  dpkg_info=$(docker run --rm --platform "$PLATFORM" --name "mishu-linux-deb-inspect-$ARCH" -v "$DEB:/m.deb:ro" debian:bookworm dpkg-deb -I /m.deb)
  echo "$dpkg_info" >"$RUN_EVID/deb-info.txt"
  local status=0 distro
  for distro in $DISTROS; do
    run_distro "$distro" || status=1
  done
  finish
  return "$status"
}

case "${1:-all}" in
  all)
    run_all
    status=$?
    cleanup
    exit "$status"
    ;;
  break)
    name=${2:?usage: deb.sh break datadir|deps|purge-leftover}
    case "$name" in
      datadir) SCENARIOS="window" ;;
      deps) SCENARIOS="install" ;;
      purge-leftover) SCENARIOS="purge" ;;
      *) echo "unknown break $name" >&2; exit 2 ;;
    esac
    export BREAK=$name SCENARIOS DISTROS=${DISTROS%% *} SKIP_BUILD=1
    run_all
    status=$?
    cleanup
    if [ "$status" = 0 ]; then
      echo "BREAK $name: the check stayed green, so it proves nothing"
      exit 1
    fi
    echo "BREAK $name: the check went red as it should"
    exit 0
    ;;
  cleanup) cleanup ;;
  *) echo "usage: deb.sh all | break <name> | cleanup" >&2; exit 2 ;;
esac
