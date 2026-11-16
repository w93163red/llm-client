#!/usr/bin/env bash
set -uo pipefail

dir=${1:?usage: doctor.sh <run-dir>}
fail=0
check() { if eval "$2" >/dev/null 2>&1; then echo "ok    $1"; else echo "FAIL  $1"; fail=1; fi; }
field() { node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"))[process.argv[2]])' "$dir/run.json" "$1"; }

[ -f "$dir/run.json" ] || { echo "FAIL  $dir/run.json is missing; run launch.sh first"; exit 1; }
pid=$(field pid)
port=$(field port)
api_port=$(field apiPort)
mode=$(field mode)

check "launcher process $pid is alive" "kill -0 $pid"
check "port $port listener belongs to the process group $pid" "ps -o pgid= -p \$(lsof -tiTCP:$port -sTCP:LISTEN | head -1) | grep -qw $pid"
check "no process of the launch listens beyond loopback (MISHU_VERIFY_LAN=1 allows it)" "node '$(field repo)/scripts/verify/loopback.ts' group $pid"
check "GET / answers with the Mishu page" "curl -fs http://127.0.0.1:$port/ | grep -q '<title>Mishu</title>'"
if [ "$mode" = built ]; then
  check "the built bundle is served from /assets/" "curl -fs http://127.0.0.1:$port/ | grep -q '/assets/'"
  check "a client route falls back to index.html" "curl -fs http://127.0.0.1:$port/sessions/x | grep -q '<title>Mishu</title>'"
else
  check "the app entry module is served" "curl -fs http://127.0.0.1:$port/src/main.tsx | grep -q createRoot"
fi
if [ "$mode" != mock ]; then
  check "the fake agent entry says installed:true" "curl -fs http://127.0.0.1:$port/api/agents | node -e 'const a=JSON.parse(require(\"fs\").readFileSync(0,\"utf8\")).agents.find((x)=>x.id===\"fake\");process.exit(a&&a.installed?0:1)'"
  check "the server answers directly on its own port $api_port" "curl -fs http://127.0.0.1:$api_port/api/sessions | grep -q '\"sessions\"'"
  check "the server port $api_port belongs to the process group $pid" "ps -o pgid= -p \$(lsof -tiTCP:$api_port -sTCP:LISTEN | head -1) | grep -qw $pid"
  check "the data dir, the skill library and every skill publish folder are inside the run's scratch folder" "node '$(field repo)/scripts/verify/isolation.ts' check http://127.0.0.1:$api_port '$(field scratch)' '$(field data)'"
  check "a pty can spawn a shell (the native module loads and spawn-helper is executable)" "cd '$(field repo)' && node -e 'const p=require(\"@lydell/node-pty\");const t=p.spawn(\"/bin/sh\",[\"-c\",\"exit 0\"],{});t.onExit((e)=>process.exit(e.exitCode))'"
fi
check "Chrome is installed" "test -x '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'"
exit $fail
