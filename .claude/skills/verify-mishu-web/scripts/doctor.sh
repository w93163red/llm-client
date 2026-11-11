#!/usr/bin/env bash
# Read-only: is the dev server in this run directory alive, ours, and serving the Mishu page?
set -uo pipefail

dir=${1:?usage: doctor.sh <run-dir>}
fail=0
check() { if eval "$2" >/dev/null 2>&1; then echo "ok    $1"; else echo "FAIL  $1"; fail=1; fi; }

[ -f "$dir/run.json" ] || { echo "FAIL  $dir/run.json is missing; run launch.sh first"; exit 1; }
pid=$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).pid)' "$dir/run.json")
port=$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).port)' "$dir/run.json")

check "launcher process $pid is alive" "kill -0 $pid"
check "port $port listener belongs to the process group $pid" "ps -o pgid= -p \$(lsof -tiTCP:$port -sTCP:LISTEN | head -1) | grep -qw $pid"
check "GET / answers with the Mishu page" "curl -fs http://127.0.0.1:$port/ | grep -q '<title>Mishu</title>'"
check "the app entry module is served" "curl -fs http://127.0.0.1:$port/src/main.tsx | grep -q createRoot"
check "Chrome is installed" "test -x '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'"
exit $fail
