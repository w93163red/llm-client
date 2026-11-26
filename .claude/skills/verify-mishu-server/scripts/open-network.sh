#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need node curl jq lsof ps
cd "$REPO" || exit 2
S=$SKILL_DIR/scripts

TS=$(date +%Y%m%d-%H%M%S)
EVID=$EVIDENCE_ROOT/$TS-open-network
SCRATCH=$STATE_DIR/$TS-open-network
SUMMARY=$EVID/open-network-summary.txt
FAILS=0
mkdir -p "$EVID" "$SCRATCH/data" "$SCRATCH/work"
WORK=$(cd "$SCRATCH/work" && pwd -P)

ok() { echo "PASS $*" | tee -a "$SUMMARY"; }
bad() { echo "FAIL $*" | tee -a "$SUMMARY"; FAILS=$((FAILS + 1)); }
check() { local what=$1; shift; if "$@" >/dev/null 2>&1; then ok "$what"; else bad "$what"; fi; }
code() { curl -s -o /dev/null -w '%{http_code}' "$@"; }

PID=
stop_server() {
  [ -n "$PID" ] || return 0
  if ps -o command= -p "$PID" 2>/dev/null | grep -q 'apps/server/src/main.ts'; then
    kill -TERM "$PID" 2>/dev/null || true
    for _ in $(seq 1 50); do kill -0 "$PID" 2>/dev/null || break; sleep 0.1; done
    kill -KILL "$PID" 2>/dev/null || true
  fi
  PID=
}
cleanup() { stop_server; rm -rf "$SCRATCH"; echo "evidence kept at $EVID"; }
trap cleanup EXIT

start_server() {
  local name=$1 bind=$2 port=$3
  shift 3
  mkdir -p "$SCRATCH/data-$name"
  env "$@" MISHU_HOST="$bind" MISHU_PORT="$port" MISHU_DATA_DIR="$SCRATCH/data-$name" MISHU_DEV_FAKE_AGENT=1 \
    bash -c ". '$SKILL_DIR/scripts/lib.sh'; isolated_run '$SCRATCH/home-$name' node apps/server/src/main.ts" >"$EVID/server-$name.log" 2>&1 &
  PID=$!
  await_server "http://127.0.0.1:$port/api/agents" "$PID" "$EVID/server-$name.log"
}

MISHU_HOST=0.0.0.0 MISHU_PORT=0 MISHU_DATA_DIR="$SCRATCH/refused" node apps/server/src/main.ts >/dev/null 2>"$EVID/refused-start.txt"
refused_status=$?
check "0.0.0.0 with no password and no MISHU_AUTH refuses to start with exit 2" sh -c "test $refused_status = 2 && grep -q 'without a password' '$EVID/refused-start.txt'"

MISHU_HOST=0.0.0.0 MISHU_PORT=0 MISHU_AUTH=none MISHU_DATA_DIR="$SCRATCH/refused-none" node apps/server/src/main.ts >/dev/null 2>"$EVID/refused-none-start.txt"
refused_none_status=$?
check "0.0.0.0 with MISHU_AUTH=none and no MISHU_PUBLIC_URL refuses to start with exit 2" sh -c "test $refused_none_status = 2 && grep -q 'MISHU_PUBLIC_URL' '$EVID/refused-none-start.txt'"

LOOP_PORT=$(pick_ports 1)
start_server loopback 127.0.0.1 "$LOOP_PORT" MISHU_AUTH=none || { bad "the loopback server did not come up"; exit 1; }
LOOP=http://127.0.0.1:$LOOP_PORT
check "loopback, MISHU_AUTH=none, no public URL: the folder list from this machine is 200" test "$(code "$LOOP/api/folders?path=$WORK")" = 200
check "loopback, MISHU_AUTH=none, no public URL: a request with X-Forwarded-For is 403" test "$(code -H 'X-Forwarded-For: 203.0.113.9' "$LOOP/api/folders?path=$WORK")" = 403
check "loopback, MISHU_AUTH=none, no public URL: the plugin list with X-Forwarded-For is 403" test "$(code -H 'X-Forwarded-For: 203.0.113.9' "$LOOP/api/plugins")" = 403
stop_server

if [ "${MISHU_VERIFY_LAN:-}" != 1 ]; then
  echo "SKIP the LAN part: set MISHU_VERIFY_LAN=1 to bind 0.0.0.0 and drive the machine's LAN address" | tee -a "$SUMMARY"
  echo "$FAILS check(s) failed" | tee -a "$SUMMARY"
  [ "$FAILS" = 0 ]
  exit
fi

LAN=$(node -e 'const a=Object.values(require("os").networkInterfaces()).flat().find((i)=>i&&i.family==="IPv4"&&!i.internal);if(a)console.log(a.address)')
if [ -z "$LAN" ]; then
  echo "SKIP MISHU_VERIFY_LAN=1 but this machine has no LAN address" | tee -a "$SUMMARY"
  echo "$FAILS check(s) failed" | tee -a "$SUMMARY"
  [ "$FAILS" = 0 ]
  exit
fi

PORT=$(pick_ports 1)
URL=http://$LAN:$PORT
echo "url under test: $URL" >>"$SUMMARY"
start_server lan 0.0.0.0 "$PORT" MISHU_AUTH=none MISHU_PUBLIC_URL="$URL" || { bad "the open-network server did not come up"; exit 1; }
check "the server log warns that MISHU_AUTH=none has no sign-in" grep -q 'MISHU_AUTH=none' "$EVID/server-lan.log"

check "from $LAN, the folder list is 200" test "$(code "$URL/api/folders?path=$WORK")" = 200
check "from $LAN, the folder list names the folder asked for" sh -c "curl -s '$URL/api/folders?path=$WORK' | jq -e --arg p '$WORK' '.path==\$p'"
check "from $LAN, the plugin list is 200" test "$(code "$URL/api/plugins")" = 200
check "from $LAN, the skill sources are 200" test "$(code "$URL/api/skill-review/sources")" = 200
curl -sN -m 2 -D "$EVID/events.headers.txt" -o "$EVID/events.txt" "$URL/api/events"
check "from $LAN, the app event stream is 200 and a stream" sh -c "head -1 '$EVID/events.headers.txt' | grep -q ' 200' && grep -qi '^content-type: text/event-stream' '$EVID/events.headers.txt' && test -s '$EVID/events.txt'"
check "from $LAN, adding a plugin from a folder is still 403" test "$(code -X POST -H 'content-type: application/json' -d "{\"path\":\"$WORK\"}" "$URL/api/plugins")" = 403

SID=$(curl -s -X POST -H 'content-type: application/json' -d "$(jq -nc --arg cwd "$WORK" '{agent:"fake",cwd:$cwd,title:"open-network"}')" "$URL/api/sessions" | jq -r .id)
check "from $LAN, a session is created" test -n "$SID" -a "$SID" != null
TERM_JSON=$(curl -s -X POST -H 'content-type: application/json' -d '{"cols":90,"rows":20}' "$URL/api/sessions/$SID/terminals")
echo "$TERM_JSON" >"$EVID/terminal-create.json"
TID=$(jq -r '.id // empty' <<<"$TERM_JSON")
check "from $LAN, a terminal is created in the session folder" jq -e --arg cwd "$WORK" '.cwd==$cwd' <<<"$TERM_JSON"
TICKET=$(curl -s -X POST "$URL/api/terminals/$TID/ticket" | jq -r '.ticket // empty')
WS=$(MISHU_VERIFY_EVID=$EVID node "$S/terminal-ws.ts" "ws://$LAN:$PORT/api/terminals/$TID/connect?ticket=$TICKET" lan --send 'echo "OPEN-$((20+22))"' --expect 'OPEN-42')
check "from $LAN, a typed marker comes back over the terminal socket" jq -e '.matched==true' <<<"$WS"

WRONG=$(( PORT + 1 ))
check "a Host that is not the public URL is 403 (folder list)" test "$(code -H "Host: $LAN:$WRONG" "$URL/api/folders?path=$WORK")" = 403
check "a Host that is not the public URL is 403 (plugin list)" test "$(code -H 'Host: rebind.example' "$URL/api/plugins")" = 403
check "a Host that is not the public URL is 403 (terminal create)" test "$(code -X POST -H 'Host: rebind.example' "$URL/api/sessions/$SID/terminals")" = 403
check "a foreign Origin is 403 (folder list)" test "$(code -H 'Origin: http://evil.example' "$URL/api/folders?path=$WORK")" = 403
check "a terminal socket with a wrong Host is 403" test "$(curl -s -o /dev/null -m 2 -w '%{http_code}' -H 'Host: rebind.example' -H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==' "$URL/api/terminals/$TID/connect?ticket=x")" = 403
stop_server
check "the server is stopped and the port is free" sh -c "! lsof -nP -iTCP:$PORT -sTCP:LISTEN >/dev/null 2>&1"
echo "$FAILS check(s) failed" | tee -a "$SUMMARY"
[ "$FAILS" = 0 ]
