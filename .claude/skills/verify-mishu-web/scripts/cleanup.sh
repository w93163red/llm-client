#!/usr/bin/env bash
# Stops what this run started, by process group and pid file, never by name. Evidence stays.
set -uo pipefail

dir=${1:?usage: cleanup.sh <run-dir>}
[ -f "$dir/run.json" ] || { echo "no run.json in $dir; nothing to clean"; exit 0; }
pid=$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).pid)' "$dir/run.json")
port=$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).port)' "$dir/run.json")

if [ -f "$dir/chrome.pid" ]; then
  chrome=$(cat "$dir/chrome.pid")
  kill "$chrome" 2>/dev/null && echo "stopped chrome $chrome"
  rm -f "$dir/chrome.pid"
fi
if kill -0 "$pid" 2>/dev/null; then
  kill -- "-$pid" 2>/dev/null
  echo "stopped dev server group $pid"
fi
for _ in $(seq 1 20); do
  lsof -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1 || break
  sleep 0.25
done
if lsof -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then echo "port $port is still listening" >&2; exit 1; fi
echo "port $port is free; evidence kept in $dir"
