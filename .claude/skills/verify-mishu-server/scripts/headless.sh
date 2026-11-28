#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need node curl jq lsof ps
cd "$REPO" || exit 2

TS=$(date +%Y%m%d-%H%M%S)
EVID=$EVIDENCE_ROOT/$TS-headless
SCRATCH=$STATE_DIR/$TS-headless
SUMMARY=$EVID/headless-summary.txt
PASSWORD='verify headless 4242'
FAILS=0
mkdir -p "$EVID" "$SCRATCH/data"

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

BIND=127.0.0.1
TARGET=127.0.0.1
if [ "${MISHU_VERIFY_LAN:-}" = 1 ]; then
  TARGET=$(node -e 'const a=Object.values(require("os").networkInterfaces()).flat().find((i)=>i&&i.family==="IPv4"&&!i.internal);if(a)console.log(a.address)')
  if [ -z "$TARGET" ]; then
    echo "SKIP MISHU_VERIFY_LAN=1 but this machine has no LAN address" | tee -a "$SUMMARY"
    exit 0
  fi
  BIND=0.0.0.0
else
  echo "loopback only: the server binds 127.0.0.1 and the drive uses it; set MISHU_VERIFY_LAN=1 to bind 0.0.0.0 and drive the machine's LAN address" | tee -a "$SUMMARY"
fi

PORT=$(pick_ports 1)
mkdir -p "$SCRATCH/web"
echo '<!doctype html><title>Mishu</title>' >"$SCRATCH/web/index.html"

MISHU_HOST=0.0.0.0 MISHU_PORT=0 MISHU_DATA_DIR="$SCRATCH/refused" node apps/server/src/main.ts >/dev/null 2>"$EVID/refused-start.txt"
refused_status=$?
check "0.0.0.0 without a password refuses to start with exit 2 and says why" sh -c "test $refused_status = 2 && grep -q 'without a password' '$EVID/refused-start.txt'"

MISHU_HASHED_PASSWORD=$(printf '%s\n' "$PASSWORD" | node apps/server/src/main.ts hash-password)
echo "$MISHU_HASHED_PASSWORD" | grep -q '^scrypt:' && ok "hash-password prints a scrypt hash (kept out of the evidence)" || bad "hash-password prints a scrypt hash"

MISHU_HOST="$BIND" MISHU_PORT="$PORT" MISHU_DATA_DIR="$SCRATCH/data" MISHU_WEB_DIR="$SCRATCH/web" MISHU_DEV_FAKE_AGENT=1 MISHU_FAKE_LIST=1 \
  MISHU_HASHED_PASSWORD="$MISHU_HASHED_PASSWORD" isolated_run "$SCRATCH" node apps/server/src/main.ts >"$EVID/server.log" 2>&1 &
PID=$!
await_server "http://127.0.0.1:$PORT/healthz" "$PID" "$EVID/server.log" || { bad "the headless server did not come up"; exit 1; }
check "the server log says sign-in is required" grep -q 'sign-in required' "$EVID/server.log"
[ "$BIND" = 0.0.0.0 ] && check "the server log lists the LAN address" grep -q "on the LAN: http://$TARGET:$PORT" "$EVID/server.log"
check "the password is not in the server log" sh -c "! grep -qF '$PASSWORD' '$EVID/server.log'"

TARGET_URL=http://$TARGET:$PORT
echo "url under test: $TARGET_URL" >>"$SUMMARY"
check "the address under test answers" test "$(code "$TARGET_URL/healthz")" = 200
check "from $TARGET, GET /api/sessions without a session is 401" test "$(code "$TARGET_URL/api/sessions")" = 401
check "from $TARGET, POST /api/sessions without a session is 401" test "$(code -X POST -H 'content-type: application/json' -d '{"agent":"fake","cwd":"/tmp"}' "$TARGET_URL/api/sessions")" = 401
check "from $TARGET, the session event stream without a session is 401" test "$(code -m 2 "$TARGET_URL/api/sessions/x/events")" = 401
check "from $TARGET, the folder list without a session is 401" test "$(code "$TARGET_URL/api/folders")" = 401
check "from $TARGET, the file list without a session is 401" test "$(code "$TARGET_URL/api/files?cwd=$SCRATCH/web")" = 401
check "from $TARGET, the list of an agent's earlier sessions without a session is 401" test "$(code "$TARGET_URL/api/agents/fake/importable")" = 401
check "from $TARGET, importing a session without a session is 401" test "$(code -X POST -H 'content-type: application/json' -d '{"agent":"fake","agentSessionId":"x","cwd":"/tmp"}' "$TARGET_URL/api/sessions/import")" = 401
check "from $TARGET, a page request is sent to /login" sh -c "curl -s -o /dev/null -D - -H 'Accept: text/html' '$TARGET_URL/' | grep -iq '^location: /login?to=%2F'"
check "from $TARGET, the web app file is 401" test "$(code "$TARGET_URL/index.html")" = 401
check "the login page is public and says Mishu" sh -c "curl -s '$TARGET_URL/login' | grep -q 'Sign in to Mishu'"
check "an Origin that is not the Host is 403 even on the login page" test "$(code -X POST -H 'Origin: http://evil.example' -d "password=$PASSWORD" "$TARGET_URL/login")" = 403

JAR=$SCRATCH/jar.txt
check "a wrong password is 401" test "$(code -c "$JAR" -X POST -H 'content-type: application/json' -d '{"password":"not the password"}' "$TARGET_URL/login")" = 401
check "the wrong password set no cookie" sh -c "! grep -q mishu_session '$JAR' 2>/dev/null"
check "the right password is accepted over $TARGET" test "$(code -c "$JAR" -X POST -H 'content-type: application/json' -d "{\"password\":\"$PASSWORD\"}" "$TARGET_URL/login")" = 200
check "the cookie is HttpOnly (curl marks it #HttpOnly_)" grep -q '^#HttpOnly_' "$JAR"
call() { curl -s -b "$JAR" -H 'content-type: application/json' "$@"; }
check "with the cookie, /api/sessions answers 200" test "$(code -b "$JAR" "$TARGET_URL/api/sessions")" = 200
check "with the cookie, the web app is served" sh -c "curl -s -b '$JAR' '$TARGET_URL/' | grep -q '<title>Mishu</title>'"
check "the status route says required and authenticated" sh -c "curl -s -b '$JAR' '$TARGET_URL/api/auth/status' | jq -e '.required and .authenticated'"

ID=$(call -X POST -d '{"agent":"fake","cwd":"/tmp","title":"headless"}' "$TARGET_URL/api/sessions" | jq -r .id)
check "a fake-agent session is created over $TARGET" test -n "$ID" -a "$ID" != null
call -X POST -d '{"text":"pong"}' "$TARGET_URL/api/sessions/$ID/prompt" >"$EVID/prompt.json"
for _ in $(seq 1 50); do
  [ "$(call "$TARGET_URL/api/sessions" | jq -r --arg id "$ID" '.sessions[] | select(.id==$id) | .status')" = idle ] && break
  sleep 0.2
done
curl -sN -m 3 -b "$JAR" -D "$EVID/sse-pong.headers.txt" "$TARGET_URL/api/sessions/$ID/events" >"$EVID/sse-pong.txt"
check "the SSE stream carried the agent's pong" grep -q '"text":"pong"' "$EVID/sse-pong.txt"
check "the SSE stream is event-stream" grep -qi '^content-type: text/event-stream' "$EVID/sse-pong.headers.txt"
check "the folder list works for the signed-in browser by $TARGET" sh -c "curl -s -b '$JAR' '$TARGET_URL/api/folders?path=/tmp' | jq -e '.path==\"/tmp\"'"
check "the file list works for the signed-in browser by $TARGET" sh -c "curl -s -b '$JAR' '$TARGET_URL/api/files?cwd=$SCRATCH/web' | jq -e '.files | type==\"array\"'"
mkdir -p "$SCRATCH/data/fake-agent" "$SCRATCH/work"
printf '%s' "{\"cwd\":\"$SCRATCH/work\",\"model\":\"fake-fast\",\"mode\":\"default\",\"updatedAt\":\"2026-11-20T10:00:00.000Z\",\"updates\":[{\"sessionUpdate\":\"user_message_chunk\",\"messageId\":\"u1\",\"content\":{\"type\":\"text\",\"text\":\"Remember: the code word is PINEAPPLE-42.\"}},{\"sessionUpdate\":\"agent_message_chunk\",\"messageId\":\"a1\",\"content\":{\"type\":\"text\",\"text\":\"Noted.\"}}]}" >"$SCRATCH/data/fake-agent/ext-head.json"
check "with the cookie, the agent's earlier sessions are listed over $TARGET" sh -c "curl -s -b '$JAR' '$TARGET_URL/api/agents/fake/importable' | jq -e '.sessions | map(.agentSessionId) | index(\"ext-head\") != null'"
IMPORTED=$(call -X POST -d "{\"agent\":\"fake\",\"agentSessionId\":\"ext-head\",\"cwd\":\"$SCRATCH/work\"}" "$TARGET_URL/api/sessions/import" | jq -r .session.id)
check "with the cookie, importing a session over $TARGET answers with the new session" test -n "$IMPORTED" -a "$IMPORTED" != null
call -X POST -d '{"text":"recall"}' "$TARGET_URL/api/sessions/$IMPORTED/prompt" >/dev/null
for _ in $(seq 1 50); do
  [ "$(call "$TARGET_URL/api/sessions" | jq -r --arg id "$IMPORTED" '.sessions[] | select(.id==$id) | .status')" = idle ] && break
  sleep 0.2
done
curl -sN -m 3 -b "$JAR" "$TARGET_URL/api/sessions/$IMPORTED/events" >"$EVID/sse-imported.txt"
check "the imported session answers from its earlier history over $TARGET" grep -q 'PINEAPPLE-42' "$EVID/sse-imported.txt"
check "adding a plugin from a folder is refused for a request that went through a proxy" test "$(code -b "$JAR" -X POST -H 'content-type: application/json' -H 'X-Forwarded-For: 203.0.113.9' -d '{"path":"/tmp"}' "$TARGET_URL/api/plugins")" = 403
check "the agent comms endpoint is not served on this port" test "$(code -b "$JAR" -X POST "$TARGET_URL/mcp/x")" -ge 400

cp "$JAR" "$SCRATCH/jar-before-logout.txt"
check "logout answers 200" test "$(code -b "$JAR" -c "$JAR" -X POST "$TARGET_URL/api/auth/logout")" = 200
check "after logout the cookie that was saved before it is 401 again" test "$(code -b "$SCRATCH/jar-before-logout.txt" "$TARGET_URL/api/sessions")" = 401

for _ in $(seq 1 6); do code -X POST -H 'content-type: application/json' -d '{"password":"guess guess guess"}' "$TARGET_URL/login" >>"$SCRATCH/guesses.txt"; echo >>"$SCRATCH/guesses.txt"; done
check "six wrong passwords end in 429 (rate limit)" sh -c "grep -qx 429 '$SCRATCH/guesses.txt'"
check "the right password is refused while the limit holds" test "$(code -X POST -H 'content-type: application/json' -d "{\"password\":\"$PASSWORD\"}" "$TARGET_URL/login")" = 429
cp "$SCRATCH/guesses.txt" "$EVID/guesses.txt"

stop_server
check "the server is stopped and the port is free" sh -c "! lsof -nP -iTCP:$PORT -sTCP:LISTEN >/dev/null 2>&1"
echo "$FAILS check(s) failed" | tee -a "$SUMMARY"
[ "$FAILS" = 0 ]
