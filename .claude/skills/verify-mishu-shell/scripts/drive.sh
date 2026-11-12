#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
case "${1:-}" in
  dialog) exec "$(dirname "$0")/dialog.sh" ;;
  titlebar) exec "$(dirname "$0")/titlebar.sh" ;;
  tray) exec "$(dirname "$0")/tray.sh" ;;
  quit-dialog) exec "$(dirname "$0")/quit-dialog.sh" ;;
  hide-on-close) exec "$(dirname "$0")/hide-on-close.sh" ;;
  bridge) exec "$(dirname "$0")/bridge.sh" ;;
  zoom) exec "$(dirname "$0")/zoom.sh" ;;
esac
need curl jq lsof ps perl
load_state
cd "$VERIFY_EVID" || exit 2

PPORT=$(shell_state proxyPort)
BASE=http://127.0.0.1:$PPORT
JAR=$VERIFY_EVID/cookies.txt

enter() {
  curl -s -D "$VERIFY_EVID/enter.headers.txt" -o /dev/null -c "$JAR" "$(shell_state launchUrl)"
}

gate() {
  echo "== gate"
  local url secret
  url=$(shell_state launchUrl)
  secret=${url##*s=}

  curl -s -D gate-nocookie.headers.txt -o gate-nocookie.body.txt "$BASE/api/agents"
  check "gate: no cookie is refused (403)" grep -q '^HTTP/1.1 403' gate-nocookie.headers.txt

  curl -s -D gate-wrong.headers.txt -o /dev/null "$BASE/__mishu/enter?s=wrong"
  check "gate: wrong secret is refused (403)" grep -q '^HTTP/1.1 403' gate-wrong.headers.txt

  curl -s -D gate-wrong-cookie.headers.txt -o /dev/null -H 'Cookie: mishu_shell=wrong' "$BASE/api/agents"
  check "gate: wrong cookie is refused (403)" grep -q '^HTTP/1.1 403' gate-wrong-cookie.headers.txt

  curl -s -D gate-host.headers.txt -o /dev/null -H 'Host: evil.example' -H "Cookie: mishu_shell=$secret" "$BASE/api/agents"
  check "gate: a non-loopback Host header is refused even with the cookie" grep -q '^HTTP/1.1 403' gate-host.headers.txt

  enter
  check "gate: cookie URL answers 302" grep -q '^HTTP/1.1 302' enter.headers.txt
  check "gate: redirect goes to /" grep -qi '^location: /' enter.headers.txt
  check "gate: cookie is HttpOnly" grep -qi '^set-cookie: mishu_shell=.*HttpOnly' enter.headers.txt
  check "gate: cookie is SameSite=Strict" grep -qi '^set-cookie: mishu_shell=.*SameSite=Strict' enter.headers.txt

  curl -s -b "$JAR" -D gate-cookie.headers.txt -o gate-cookie.body.json "$BASE/api/agents"
  check "gate: cookie request reaches the server (200, registry has fake)" bash -c "grep -q '^HTTP/1.1 200' gate-cookie.headers.txt && jq -e '.agents | map(.id) | index(\"fake\")' gate-cookie.body.json"

  curl -s -b "$JAR" -D gate-root.headers.txt -o gate-root.body.html "$BASE/"
  check "gate: GET / with the cookie serves the web app through the proxy (HTML with the root element)" bash -c "grep -q '^HTTP/1.1 200' gate-root.headers.txt && grep -qi 'content-type: text/html' gate-root.headers.txt && grep -q 'id=\"root\"' gate-root.body.html"

  local sport
  sport=$(shell_state serverPort)
  check "gate: the server itself answers on its own 127.0.0.1 port" curl -fs "http://127.0.0.1:$sport/api/agents" -o /dev/null
  check "gate: the server is not reachable on a LAN address" bash -c "! lsof -nP -iTCP:$sport -sTCP:LISTEN -Fn | grep '^n' | grep -v '^n127\\.0\\.0\\.1:'"
}

sse() {
  echo "== sse"
  enter
  local id
  id=$(curl -s -b "$JAR" -X POST -H 'content-type: application/json' -d '{"agent":"fake","cwd":"/tmp","title":"shell-sse"}' "$BASE/api/sessions" | jq -r .id)
  echo "$id" >sse-session.id
  curl -s -b "$JAR" -X POST -H 'content-type: application/json' -d '{"text":"slow"}' -o /dev/null "$BASE/api/sessions/$id/prompt"
  curl -sN --max-time 5 -b "$JAR" "$BASE/api/sessions/$id/events" 2>/dev/null \
    | perl -MTime::HiRes=time -ne 'BEGIN{$|=1} printf "%.3f %s", time, $_' >sse-timed.txt
  local first last
  first=$(grep -m1 ' id: ' sse-timed.txt | cut -d' ' -f1)
  last=$(grep ' id: ' sse-timed.txt | tail -1 | cut -d' ' -f1)
  check "sse: the stream carried event frames" test -n "$first"
  check "sse: frames arrived spread over time, not in one buffered burst (spread >= 1.0 s)" \
    perl -e 'exit(($ARGV[1] - $ARGV[0]) >= 1.0 ? 0 : 1)' "${first:-0}" "${last:-0}"
  echo "first frame $first, last frame $last" >>"$VERIFY_EVID/drive.log"
  check "sse: content type is text/event-stream through the proxy" bash -c "curl -s -b '$JAR' --max-time 1 -D - -o /dev/null '$BASE/api/sessions/$id/events' | grep -qi '^content-type: text/event-stream'"
}

lock() {
  echo "== lock"
  MISHU_SHELL_HEADLESS=1 MISHU_DATA_DIR="$VERIFY_DATA" "$BIN" >lock-second.stdout 2>lock-second.stderr
  local code=$?
  echo "second instance exit code $code" >>"$VERIFY_EVID/drive.log"
  check "lock: a second shell on the same data dir exits 3" test "$code" = 3
  check "lock: it says why" grep -q 'another instance is already running' lock-second.stderr
  check "lock: the first shell is still alive" alive "$VERIFY_PID"
}

restart() {
  echo "== restart"
  enter
  local old_pid old_port new_pid new_port
  old_pid=$(shell_state serverPid)
  old_port=$(shell_state serverPort)
  echo "killing server pid $old_pid on port $old_port with SIGKILL" >>"$VERIFY_EVID/drive.log"
  kill -9 "$old_pid"
  changed() { [ "$(shell_state serverPid)" != "$old_pid" ] && [ "$(shell_state serverPort)" != 0 ] && [ "$(shell_state serverPid)" != null ]; }
  check "restart: state file reports a new server pid within 15 s" wait_until 15 changed
  new_pid=$(shell_state serverPid)
  new_port=$(shell_state serverPort)
  echo "new server pid $new_pid on port $new_port" >>"$VERIFY_EVID/drive.log"
  check "restart: the new server is on a different port" test "$new_port" != "$old_port"
  check "restart: the new server answers directly" curl -fs "http://127.0.0.1:$new_port/api/agents" -o /dev/null
  check "restart: the old port no longer answers" bash -c "! curl -fs --max-time 1 http://127.0.0.1:$old_port/api/agents"
  check "restart: the proxy still serves the same cookie, same proxy port" bash -c "curl -fs -b '$JAR' '$BASE/api/agents' -o restart-agents.json && jq -e '.agents | length > 0' restart-agents.json"
  check "restart: the dead server's process group is empty" test -z "$(group_members "$old_pid")"
  check "restart: the shell is the same process" test "$(shell_state pid)" = "$VERIFY_PID"
}

nothing_left() {
  local spid=$1 sport=$2
  check "$3: shell pid $VERIFY_PID is gone" bash -c "! kill -0 $VERIFY_PID"
  check "$3: server pid $spid is gone" bash -c "! kill -0 $spid"
  check "$3: server process group $spid is empty" test -z "$(group_members "$spid")"
  check "$3: server port $sport is closed" test -z "$(listening_pid "$sport")"
  check "$3: proxy port $PPORT is closed" test -z "$(listening_pid "$PPORT")"
  check "$3: no process holds shell.lock" bash -c "test -z \"\$(lsof -t '$VERIFY_DATA/shell.lock' 2>/dev/null)\""
}

quit() {
  echo "== quit (no sessions running)"
  local spid sport busy
  spid=$(shell_state serverPid)
  sport=$(shell_state serverPort)
  enter
  busy=$(curl -s -b "$JAR" "$BASE/api/sessions" | jq '[.sessions[] | select(.status == "running" or .status == "needs-permission")] | length')
  check "quit: no session is running or waiting for permission" test "$busy" = 0
  kill -TERM "$VERIFY_PID"
  wait_until 15 bash -c "! kill -0 $VERIFY_PID"
  nothing_left "$spid" "$sport" quit
  check "quit: the state file is removed" test ! -e "$VERIFY_DATA/shell-state.json"
}

orphan() {
  echo "== orphan (shell killed with SIGKILL)"
  local spid sport
  spid=$(shell_state serverPid)
  sport=$(shell_state serverPort)
  kill -9 "$VERIFY_PID"
  wait_until 10 bash -c "! kill -0 $spid"
  nothing_left "$spid" "$sport" orphan
}

window() {
  echo "== window"
  check "window: the shell is a Foreground app" bash -c "lsappinfo info -only applicationtype \"\$(lsappinfo find pid=$VERIFY_PID)\" | grep -q Foreground"
  check "window: WKWebView requested the cookie URL and then /" bash -c "grep -q 'path=/__mishu/enter webkit=true' '$VERIFY_DATA/shell.log' && grep -q 'path=/ webkit=true' '$VERIFY_DATA/shell.log'"
  perl -e 'alarm 60; exec @ARGV' swiftc -O "$SKILL_DIR/scripts/windows.swift" -o "$VERIFY_SCRATCH/windows" 2>"$VERIFY_EVID/windows.build.txt"
  "$VERIFY_SCRATCH/windows" "$VERIFY_PID" >windows.txt 2>&1
  check "window: CoreGraphics lists an on-screen layer-0 window of at least 480x360" awk '/ONSCREEN/ { if ($2 >= 480 && $3 >= 360) found=1 } END { exit !found }' windows.txt
  cp "$VERIFY_DATA/shell.log" window-shell.log
}

case "${1:-all}" in
  gate) gate ;;
  sse) sse ;;
  lock) lock ;;
  restart) restart ;;
  quit) quit ;;
  orphan) orphan ;;
  window) window ;;
  all) gate; sse; lock; restart; quit ;;
  *) echo "unknown scenario $1" >&2; exit 2 ;;
esac

echo "PASS $PASSES, FAIL $FAILS"
[ "$FAILS" = 0 ]
