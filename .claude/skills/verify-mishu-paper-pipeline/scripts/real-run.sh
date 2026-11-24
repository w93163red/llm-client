#!/usr/bin/env bash
# Real agents, one paper run: serve | create ARXIV_ID | status | stop. Spends the user's agent quota; run it only on request.
set -euo pipefail
. "$(dirname "$0")/lib.sh"
need node curl jq
SCRATCH=$REPO/.scratch/real-run
STAMP=$SCRATCH/server.env
OPENCODE_MODEL=${MISHU_PAPER_OPENCODE_MODEL:-}
MIN_BUDGETS='{"limitation_rounds":1,"seed_ideas":2,"first_round_ideas":1,"evolution_rounds":1,"evolved_per_round":1,"seeds_per_round":1,"good_ideas":1,"engineering_rounds":1,"ablation_refinements":1,"peer_review_rounds":1,"meta_refinements":1,"score_reruns":1}'

stamped() { sed -n "s/^$1=//p" "$STAMP"; }

api() {
  local method=$1 path=$2 body=${3:-} URL
  URL=$(stamped URL)
  [ -s "$SCRATCH/jar" ] || curl -fsS -o /dev/null -c "$SCRATCH/jar" -H 'content-type: application/json' -d "$(jq -nc --arg p "$(cat "$SCRATCH/password")" '{password:$p}')" "$URL/login"
  curl -fsS -b "$SCRATCH/jar" -X "$method" -H 'content-type: application/json' ${body:+-d "$body"} "$URL$path"
}

case ${1:-} in
  serve)
    [ ! -f "$STAMP" ] || { echo "a server is recorded in $STAMP; run stop first" >&2; exit 2; }
    mkdir -p "$SCRATCH/data"
    openssl rand -hex 12 >"$SCRATCH/password"
    chmod 600 "$SCRATCH/password"
    HASH=$(node "$REPO/apps/server/src/main.ts" hash-password <"$SCRATCH/password" 2>/dev/null)
    PORT=$(pick_ports 1)
    (
      cd "$REPO"
      export MISHU_HOST=127.0.0.1 MISHU_PORT=$PORT MISHU_DATA_DIR=$SCRATCH/data MISHU_HASHED_PASSWORD=$HASH MISHU_LOGIN_ENV=1
      [ -z "$OPENCODE_MODEL" ] || export OPENCODE_CONFIG_CONTENT="{\"model\":\"$OPENCODE_MODEL\"}"
      exec node apps/server/src/main.ts >"$SCRATCH/server.log" 2>&1
    ) &
    printf 'PID=%s\nURL=http://127.0.0.1:%s\n' "$!" "$PORT" >"$STAMP"
    await_server "http://127.0.0.1:$PORT/healthz" "$!" "$SCRATCH/server.log"
    api POST /api/paper/settings "$(jq -nc --arg u "$(paper_upstream)" '{upstream:$u}')" >/dev/null
    echo "listening on $(stamped URL), password in $SCRATCH/password, data in $SCRATCH/data"
    ;;
  create)
    api POST /api/paper/runs "$(jq -nc --arg id "${2:?an arXiv id}" --argjson b "$MIN_BUDGETS" '{target:{kind:"arxiv",id:$id},budgets:$b}')" | jq -c '.run | {id, status, dir}'
    ;;
  status)
    api GET /api/paper/runs | jq -c '.runs[] | {id, status, step: (.step.sessions // .step.step), gates: [.gates[] | {kind, step, error}]}'
    api GET /api/sessions | jq -r '.sessions[] | [.id[0:8], .agent, (.usage.used // 0), (.usage.cost // 0), .title] | @tsv'
    ;;
  stop)
    [ -f "$STAMP" ] || { echo "no recorded server"; exit 0; }
    stop_tree "$(stamped PID)" >/dev/null
    rm -f "$STAMP"
    echo "stopped; the data dir $SCRATCH/data is kept for evidence"
    ;;
  *)
    echo "usage: real-run.sh serve | create ARXIV_ID | status | stop" >&2
    exit 2
    ;;
esac
