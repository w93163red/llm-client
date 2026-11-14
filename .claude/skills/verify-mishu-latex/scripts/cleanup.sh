#!/usr/bin/env bash
set -uo pipefail

dir=${1:?usage: cleanup.sh <run-dir>}
[ -f "$dir/run.json" ] || { echo "no run.json in $dir; nothing to clean"; exit 0; }
field() { node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"))[process.argv[2]])' "$dir/run.json" "$1"; }
pid=$(field pid)
port=$(field port)
scratch=$(field scratch)
paper=$(field workspace)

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
status=0
for _ in $(seq 1 40); do
  lsof -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1 || break
  sleep 0.25
done
if lsof -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then echo "port $port is still listening" >&2; status=1; fi
if ps -axo command= | grep -F "$scratch" | grep -q -e latexmk -e pdflatex -e xelatex; then echo "a TeX process of this run survived the server" >&2; status=1; fi

mkdir -p "$dir/paper-final"
cp "$paper/main.tex" "$dir/paper-final/" 2>/dev/null || true
cp "$paper"/build/main.log "$dir/paper-final/" 2>/dev/null || true
cp "$scratch"/*server.log "$dir/" 2>/dev/null || true
case "$scratch" in
  */.scratch/verify-latex/*) rm -rf "$scratch" ;;
  *) echo "refusing to remove $scratch: it is not under .scratch/verify-latex" >&2; status=1 ;;
esac
[ "$status" = 0 ] && echo "port $port is free and the scratch folder is gone; evidence kept in $dir"
exit $status
