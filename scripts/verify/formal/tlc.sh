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
META=$(mktemp -d)
pid=
cleanup() {
  [ -z "$pid" ] || { kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; }
  rm -rf "$META"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
"$JAVA" -XX:+UseParallelGC -cp "$JAR" tlc2.TLC -metadir "$META" -workers auto -config "$CFG" "$@" "$SPEC" &
pid=$!
status=0
wait "$pid" || status=$?
pid=
exit "$status"
