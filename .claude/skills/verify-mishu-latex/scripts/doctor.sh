#!/usr/bin/env bash
set -uo pipefail

dir=${1:?usage: doctor.sh <run-dir>}
fail=0
check() { if eval "$2" >/dev/null 2>&1; then echo "ok    $1"; else echo "FAIL  $1"; fail=1; fi; }
field() { node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"))[process.argv[2]])' "$dir/run.json" "$1"; }

[ -f "$dir/run.json" ] || { echo "FAIL  $dir/run.json is missing; run launch.sh first"; exit 1; }
pid=$(field pid)
port=$(field port)
tex=$(field tex)
scratch=$(field scratch)
repo=$(field repo)

check "server process $pid is alive" "kill -0 $pid"
check "port $port listener belongs to the process group $pid" "ps -o pgid= -p \$(lsof -tiTCP:$port -sTCP:LISTEN | head -1) | grep -qw $pid"
check "the listener is bound to loopback only" "lsof -nP -iTCP:$port -sTCP:LISTEN | grep -q '127.0.0.1:$port'"
check "the built web app is served" "curl -fs http://127.0.0.1:$port/ | grep -q '<title>Mishu</title>'"
check "the writing plugin answers with its settings" "curl -fs http://127.0.0.1:$port/api/writing/settings | grep -q '\"autoBuild\"'"
check "the data dir, the skill library and every skill publish folder are inside the run's scratch folder" "node '$repo/scripts/verify/isolation.ts' check http://127.0.0.1:$port '$scratch' '$(field data)'"
check "the paper folder is inside the worktree's scratch folder" "case '$(field workspace)' in '$repo'/.scratch/*) true ;; *) false ;; esac"
check "the paper has its source and its figure" "test -f '$(field workspace)/main.tex' && test -f '$(field workspace)/figure.png'"
if [ "$tex" = present ]; then
  check "latexmk, pdflatex and synctex are on PATH" "command -v latexmk && command -v pdflatex && command -v synctex"
else
  check "latexmk is not on the server's PATH" "! ps eww -p \$(lsof -tiTCP:$port -sTCP:LISTEN | head -1) | tr ' ' '\n' | grep '^PATH=' | grep -q -e texbin -e texlive"
  check "a PDF was built before TeX was hidden, so the viewer has something to show" "test -f '$(field workspace)/build/main.pdf'"
fi
check "Chrome is installed" "test -x '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'"
exit $fail
