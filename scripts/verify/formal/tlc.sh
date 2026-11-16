#!/bin/sh
set -eu
VERSION=1.7.4
SHA256=936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88
CACHE="${MISHU_FORMAL_CACHE:-$HOME/.cache/mishu-formal}"
JAR="$CACHE/tla2tools-$VERSION.jar"
JAVA="${MISHU_JAVA:-/opt/homebrew/opt/openjdk@21/bin/java}"

[ -x "$JAVA" ] || JAVA=$(command -v java) || { echo "java 11+ not found; set MISHU_JAVA" >&2; exit 2; }

if [ ! -f "$JAR" ] || [ "$(shasum -a 256 "$JAR" | cut -d' ' -f1)" != "$SHA256" ]; then
  mkdir -p "$CACHE"
  curl -sSfL -o "$JAR.part" "https://github.com/tlaplus/tlaplus/releases/download/v$VERSION/tla2tools.jar"
  [ "$(shasum -a 256 "$JAR.part" | cut -d' ' -f1)" = "$SHA256" ] || { rm -f "$JAR.part"; echo "tla2tools.jar checksum mismatch" >&2; exit 2; }
  mv "$JAR.part" "$JAR"
fi

SPEC=$1; shift
CFG="${SPEC%.tla}.cfg"
case "${1:-}" in *.cfg) CFG=$1; shift ;; esac
HERE=$(cd "$(dirname "$0")" && pwd)
META=$(mktemp -d)
pid=
watcher=
cleanup() {
  [ -z "$watcher" ] || { kill "$watcher" 2>/dev/null || true; wait "$watcher" 2>/dev/null || true; }
  [ -z "$pid" ] || { kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; }
  rm -rf "$META"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
# LoopbackTlc.java binds TLC's RMI port to 127.0.0.1. The watcher proves it for the whole run and stops TLC if anything listens wider.
"$JAVA" -XX:+UseParallelGC -Djava.rmi.server.hostname=127.0.0.1 -cp "$JAR" "$HERE/LoopbackTlc.java" -metadir "$META" -workers auto -config "$CFG" "$@" "$SPEC" &
pid=$!
(
  while kill -0 "$pid" 2>/dev/null; do
    node "$HERE/../loopback.ts" tree "$pid" 2>"$META/wide.new" || { mv "$META/wide.new" "$META/wide"; kill "$pid" 2>/dev/null; exit 0; }
    sleep 0.5
  done
) &
watcher=$!
status=0
wait "$pid" || status=$?
pid=
if [ -s "$META/wide" ]; then
  cat "$META/wide" >&2
  echo "tlc.sh: TLC listened beyond loopback and was stopped" >&2
  exit 3
fi
exit "$status"
