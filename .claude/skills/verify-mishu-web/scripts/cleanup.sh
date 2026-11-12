#!/usr/bin/env bash
set -uo pipefail

dir=${1:?usage: cleanup.sh <run-dir>}
[ -f "$dir/run.json" ] || { echo "no run.json in $dir; nothing to clean"; exit 0; }
field() { node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"))[process.argv[2]])' "$dir/run.json" "$1"; }
pid=$(field pid)
port=$(field port)
api_port=$(field apiPort)
mode=$(field mode)

for pidfile in "$dir"/chrome*.pid; do
  [ -f "$pidfile" ] || continue
  chrome=$(cat "$pidfile")
  kill "$chrome" 2>/dev/null && echo "stopped chrome $chrome"
  rm -f "$pidfile"
done
if kill -0 "$pid" 2>/dev/null; then
  kill -- "-$pid" 2>/dev/null
  echo "stopped server group $pid"
fi
ports=$port
[ "$mode" = real ] && ports="$port $api_port"
status=0
for p in $ports; do
  for _ in $(seq 1 40); do
    lsof -iTCP:"$p" -sTCP:LISTEN >/dev/null 2>&1 || break
    sleep 0.25
  done
  if lsof -iTCP:"$p" -sTCP:LISTEN >/dev/null 2>&1; then echo "port $p is still listening" >&2; status=1; fi
done
if [ -f "$dir/terminal-pids.txt" ]; then
  while read -r shell_pid; do
    [ -n "$shell_pid" ] || continue
    if kill -0 "$shell_pid" 2>/dev/null; then echo "terminal shell $shell_pid survived the server" >&2; kill -9 "$shell_pid" 2>/dev/null; status=1
    else echo "terminal shell $shell_pid is gone"; fi
  done <"$dir/terminal-pids.txt"
fi
[ "$status" = 0 ] && echo "ports $ports are free; evidence kept in $dir"
exit $status
