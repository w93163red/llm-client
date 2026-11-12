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
  folder-dialog) exec "$(dirname "$0")/folder-dialog.sh" ;;
  zoom) exec "$(dirname "$0")/zoom.sh" ;;
  start-crash) exec "$(dirname "$0")/start-crash.sh" ;;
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
  (MISHU_SHELL_HEADLESS=1 MISHU_DATA_DIR="$VERIFY_DATA" isolated_run "$VERIFY_SCRATCH" "$BIN") >lock-second.stdout 2>lock-second.stderr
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

post_restart() {
  curl -s -b "$JAR" -X POST -H 'content-type: application/json' -d "$1" -o "${2:-/dev/null}" -w '%{http_code}' "$BASE/__mishu/restart"
}

server_id() { curl -fs -b "$JAR" "$BASE/api/plugins" | jq -r .server.id; }

restart_api() {
  echo "== restart-api"
  enter
  local url secret before_pid before_port before_id crashes_before
  crashes_before=$(grep -c 'server exited, restarting' "$VERIFY_DATA/shell.log")
  url=$(shell_state launchUrl)
  secret=${url##*s=}
  before_pid=$(shell_state serverPid)
  before_port=$(shell_state serverPort)
  before_id=$(server_id)
  check "restart-api: the server says the page can restart it (shell-supervised)" bash -c "curl -fs -b '$JAR' '$BASE/api/plugins' | jq -e '.server.restart == \"shell\"'"

  check "restart-api: no cookie is refused (403)" test "$(curl -s -o /dev/null -w '%{http_code}' -X POST -d '{}' "$BASE/__mishu/restart")" = 403
  check "restart-api: a non-loopback Host is refused (403)" test "$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Host: evil.example' -H "Cookie: mishu_shell=$secret" -d '{}' "$BASE/__mishu/restart")" = 403
  check "restart-api: a foreign Origin is refused (403)" test "$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Origin: https://evil.example' -H "Cookie: mishu_shell=$secret" -d '{}' "$BASE/__mishu/restart")" = 403
  check "restart-api: GET is refused (405)" test "$(curl -s -o /dev/null -w '%{http_code}' -b "$JAR" "$BASE/__mishu/restart")" = 405
  check "restart-api: a body that is not JSON is refused (400)" test "$(post_restart '{"safeMode":')" = 400
  check "restart-api: none of those restarted the server" bash -c "[ \"\$(jq -r .serverPid '$VERIFY_DATA/shell-state.json')\" = $before_pid ]"

  kill -STOP "$before_pid"
  check "restart-api: a frozen server does not answer" bash -c "! curl -fs --max-time 2 -b '$JAR' '$BASE/api/agents' -o /dev/null"
  check "restart-api: Restart answers 202 although the server is frozen, because the shell answers it" test "$(post_restart '{"safeMode":false}' restart-frozen.json)" = 202
  check "restart-api: the answer is {ok:true}" jq -e '.ok == true' restart-frozen.json
  replaced() { [ "$(shell_state serverPid)" != "$before_pid" ] && [ "$(shell_state serverPort)" != 0 ] && [ "$(shell_state serverPid)" != null ]; }
  check "restart-api: the state file shows a new server within 20 s" wait_until 20 replaced
  new_pid=$(shell_state serverPid)
  check "restart-api: the frozen server was killed and its process group is empty" bash -c "! kill -0 $before_pid 2>/dev/null && [ -z \"\$(ps -axo pid=,pgid= | awk '\$2 == $before_pid { print \$1 }')\" ]"
  check "restart-api: the new server is on a new port and answers through the same proxy and cookie" bash -c "[ \"\$(jq -r .serverPort '$VERIFY_DATA/shell-state.json')\" != $before_port ] && curl -fs -b '$JAR' '$BASE/api/agents' -o /dev/null"
  check "restart-api: it is a different server: the page's server id changed" test "$(server_id)" != "$before_id"
  check "restart-api: the shell is the same process" test "$(shell_state pid)" = "$VERIFY_PID"
  check "restart-api: shell.log says the restart was on request and counted no crash" bash -c "grep -q 'restart requested' '$VERIFY_DATA/shell.log' && grep -q 'server restarted on request' '$VERIFY_DATA/shell.log' && [ \$(grep -c 'server exited, restarting' '$VERIFY_DATA/shell.log') = $crashes_before ]"

  curl -sN -m 3 -b "$JAR" "$BASE/api/events" >events-before.txt
  second_id=$(server_id)
  check "restart-api: /api/events through the proxy opens with the plugins frame of the running server" grep -q "\"id\":\"$second_id\"" events-before.txt
  curl -sN -b "$JAR" "$BASE/api/events" >events-across.txt &
  stream=$!
  sleep 1
  check "restart-api: Restart in safe mode answers 202" test "$(post_restart '{"safeMode":true}')" = 202
  wait "$stream"
  check "restart-api: the open stream ended when the server went away" bash -c "! kill -0 $stream 2>/dev/null"
  safe() { curl -fs -b "$JAR" "$BASE/api/plugins" | jq -e '.safeMode == true and .server.id != "'"$second_id"'"' >/dev/null; }
  check "restart-api: the next connection shows safe mode and another server id" wait_until 20 safe
  check "restart-api: non-core plugins are held by safe mode" bash -c "curl -fs -b '$JAR' '$BASE/api/plugins' | jq -e '[.plugins[] | select(.essential | not) | .disabledReason] | all(. == \"safe-mode\")'"
  check "restart-api: Restart in normal mode brings every plugin back" bash -c "[ \"\$(curl -s -b '$JAR' -X POST -H 'content-type: application/json' -d '{\"safeMode\":false}' -o /dev/null -w '%{http_code}' '$BASE/__mishu/restart')\" = 202 ]"
  normal() { curl -fs -b "$JAR" "$BASE/api/plugins" | jq -e '.safeMode == false and (.plugins | all(.state == "active"))' >/dev/null; }
  check "restart-api: all plugins are running in normal mode" wait_until 20 normal
}

post_pick() {
  curl -s -o "${2:-/dev/null}" -w '%{http_code}' -b "$JAR" -X POST -H 'content-type: application/json' -d "$1" "$BASE/__mishu/pick-folder"
}

pick_api() {
  echo "== pick-api"
  enter
  local url secret
  url=$(shell_state launchUrl)
  secret=${url##*s=}
  check "pick-api: no cookie is refused (403)" test "$(curl -s -o /dev/null -w '%{http_code}' -X POST -d '{}' "$BASE/__mishu/pick-folder")" = 403
  check "pick-api: a non-loopback Host is refused (403)" test "$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Host: evil.example' -H "Cookie: mishu_shell=$secret" -d '{}' "$BASE/__mishu/pick-folder")" = 403
  check "pick-api: a foreign Origin is refused (403)" test "$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Origin: https://evil.example' -H "Cookie: mishu_shell=$secret" -d '{}' "$BASE/__mishu/pick-folder")" = 403
  check "pick-api: GET is refused (405)" test "$(curl -s -o /dev/null -w '%{http_code}' -b "$JAR" "$BASE/__mishu/pick-folder")" = 405
  check "pick-api: a body that is not JSON is refused (400)" test "$(post_pick '{"start":')" = 400
  check "pick-api: a shell without a window has no chooser: 501 with the reason" test "$(post_pick '{}' pick-headless.json)" = 501
  check "pick-api: the 501 body names no path" jq -e '.error == "this shell has no native folder chooser"' pick-headless.json
  check "pick-api: none of those opened a chooser" bash -c "! grep -q 'folder chooser opened' '$VERIFY_DATA/shell.log'"
  check "pick-api: the folder listing the in-page browser uses answers through the proxy, directories only" bash -c "curl -fs -b '$JAR' '$BASE/api/folders?path=/' | jq -e '.path == \"/\" and .parent == null and (.folders | type == \"array\") and (.folders | index(\"usr\"))'"
  check "pick-api: the listing is refused for a non-loopback Host even with the cookie" test "$(curl -s -o /dev/null -w '%{http_code}' -H 'Host: evil.example' -H "Cookie: mishu_shell=$secret" "$BASE/api/folders")" = 403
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
  restart-api) restart_api ;;
  pick-api) pick_api ;;
  quit) quit ;;
  orphan) orphan ;;
  window) window ;;
  all) gate; sse; lock; restart; restart_api; pick_api; quit ;;
  *) echo "unknown scenario $1" >&2; exit 2 ;;
esac

echo "PASS $PASSES, FAIL $FAILS"
[ "$FAILS" = 0 ]
