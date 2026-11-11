#!/usr/bin/env bash
# Starts the Mishu web dev server (mock backend is chosen by ?mock=1 in the URL) and prints the run directory.
set -euo pipefail

repo=$(git rev-parse --show-toplevel)
common=$(cd "$(git rev-parse --git-common-dir)/.." && pwd)
root=${MISHU_VERIFY_EVIDENCE:-$common/.work/verify-evidence/web}
port=${MISHU_WEB_PORT:-5173}
run=$(date +%Y%m%d-%H%M%S)
dir=$root/$run

if lsof -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "port $port already has a listener that this run did not start; set MISHU_WEB_PORT to a free port" >&2
  exit 2
fi

mkdir -p "$dir"
cd "$repo"
set -m
MISHU_WEB_PORT=$port npm run dev:web >"$dir/dev.log" 2>&1 &
pid=$!
set +m

for _ in $(seq 1 60); do
  if curl -fs "http://127.0.0.1:$port/" >/dev/null 2>&1; then break; fi
  sleep 0.5
done
if ! curl -fs "http://127.0.0.1:$port/" >/dev/null 2>&1; then
  echo "dev server did not answer on port $port; see $dir/dev.log" >&2
  kill -- "-$pid" 2>/dev/null || true
  exit 3
fi

lan=$(ipconfig getifaddr en0 2>/dev/null || echo "")
printf '{"pid":%s,"port":%s,"repo":"%s","lan":"%s"}\n' "$pid" "$port" "$repo" "$lan" >"$dir/run.json"
echo "local http://127.0.0.1:$port/?mock=1" >&2
[ -n "$lan" ] && echo "lan   http://$lan:$port/?mock=1" >&2
echo "$dir"
