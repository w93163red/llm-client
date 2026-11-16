#!/usr/bin/env bash
set -euo pipefail

. "$(dirname "$0")/../../../../scripts/verify/common.sh"

repo=$(git rev-parse --show-toplevel)
root=$(evidence_root "$repo" latex)
tex=${MISHU_VERIFY_TEX:-present}
case "$tex" in
  present | hidden) ;;
  *) echo "MISHU_VERIFY_TEX must be present or hidden, got $tex" >&2; exit 2 ;;
esac
run=$(date +%Y%m%d-%H%M%S)-$tex-$$
dir=$root/$run
scratch=$repo/.scratch/verify-latex/$run
paper=$scratch/paper

mkdir -p "$dir" "$scratch/data"
cd "$repo"
node .claude/skills/verify-mishu-latex/scripts/paper.ts "$paper" "$dir/paper.json"

if ! command -v latexmk >/dev/null 2>&1; then
  [ "$tex" = hidden ] || { echo "latexmk is not on PATH; install a TeX distribution or run with MISHU_VERIFY_TEX=hidden" >&2; exit 2; }
fi
server_path=$PATH
if [ "$tex" = hidden ]; then
  if command -v latexmk >/dev/null 2>&1; then
    (cd "$paper" && latexmk -pdf -interaction=nonstopmode -file-line-error -synctex=1 -outdir=build main.tex >"$dir/prebuild.log" 2>&1) || true
  fi
  server_path=$(printf '%s' "$PATH" | tr ':' '\n' | grep -v -e '/texbin' -e 'texlive' -e 'TeX' | paste -sd: -)
  if PATH=$server_path command -v latexmk >/dev/null 2>&1; then
    echo "latexmk is still on PATH after removing the TeX folders: $(PATH=$server_path command -v latexmk)" >&2
    exit 2
  fi
fi

start_run() {
  local free
  read -r free < <(pick_ports 1)
  port=${MISHU_PORT:-$free}
  if lsof -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
    [ -z "${MISHU_PORT:-}" ] && return "$PORT_TAKEN"
    echo "port $port already has a listener that this run did not start" >&2
    return 2
  fi
  set -m
  PATH=$server_path MISHU_DEV_FAKE_AGENT=1 MISHU_PORT=$port MISHU_DATA_DIR=$scratch/data MISHU_TERMINAL_SHELL=/bin/sh isolated_run "$scratch" npm run start >"$dir/dev.log" 2>&1 &
  pid=$!
  set +m
  for _ in $(seq 1 120); do
    kill -0 "$pid" 2>/dev/null || break
    if curl -fs "http://127.0.0.1:$port/" >/dev/null 2>&1; then
      assert_loopback group "$pid" || { kill -- "-$pid" 2>/dev/null || true; echo "the launch listens beyond loopback; stopped it (set MISHU_VERIFY_LAN=1 to allow that)" >&2; return 4; }
      return 0
    fi
    sleep 0.5
  done
  kill -- "-$pid" 2>/dev/null || true
  if [ -z "${MISHU_PORT:-}" ] && grep -qE 'EADDRINUSE|already in use' "$dir/dev.log"; then return "$PORT_TAKEN"; fi
  echo "server did not answer on port $port; see $dir/dev.log" >&2
  return 3
}

retry_on_port_taken 5 start_run || exit $?

printf '{"pid":%s,"port":%s,"apiPort":%s,"mode":"built","repo":"%s","workspace":"%s","data":"%s","plan":"%s","scratch":"%s","realAgents":false,"tex":"%s","paper":%s}\n' \
  "$pid" "$port" "$port" "$repo" "$paper" "$scratch/data" "$scratch/plan.json" "$scratch" "$tex" "$(cat "$dir/paper.json")" >"$dir/run.json"
echo "local http://127.0.0.1:$port/" >&2
echo "paper $paper (TeX $tex)" >&2
echo "$dir"
