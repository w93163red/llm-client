#!/usr/bin/env bash
set -uo pipefail

: "${EVID:?}" "${HOME:?}" "${XDG_DATA_HOME:?}"
SCENARIOS=${SCENARIOS:-"install window quit-dialog dark close orphan purge"}
DATA=$XDG_DATA_HOME/app.mishu.shell
RUN_DATA=$DATA
[ "${BREAK:-}" = datadir ] && RUN_DATA=$(dirname "$HOME")/elsewhere
SCRATCH=$(dirname "$HOME")
FAKE_AGENT=/work/fake-agent.mjs
DISPLAY_NUM=:99
PASSES=0
FAILS=0

check() {
  local name=$1
  shift
  if "$@" >/dev/null 2>&1; then
    PASSES=$((PASSES + 1))
    echo "PASS $name" | tee -a "$EVID/drive.log"
  else
    FAILS=$((FAILS + 1))
    echo "FAIL $name" | tee -a "$EVID/drive.log"
  fi
}

note() { echo "NOTE $*" | tee -a "$EVID/drive.log"; }

wait_until() {
  local seconds=$1
  shift
  local end=$((SECONDS + seconds))
  while [ "$SECONDS" -lt "$end" ]; do
    "$@" 2>/dev/null && return 0
    sleep 0.3
  done
  return 1
}

# Under emulation (Rosetta or qemu) /proc/<pid>/exe is the emulator and the program is the first argument.
cmdline_of() { tr '\0' ' ' <"/proc/$1/cmdline" | sed -E 's#^/run/rosetta/rosetta ##; s#^[^ ]*/qemu-[^ /]* ##'; }

state() { jq -r ".$1" "$RUN_DATA/shell-state.json" 2>/dev/null; }
alive() { kill -0 "$1" 2>/dev/null; }
gone() { ! alive "$1"; }
base() { echo "http://127.0.0.1:$(state proxyPort)"; }
enter() { curl -s -o /dev/null -c "$EVID/cookies.txt" "$(state launchUrl)"; }
api() { curl -s -b "$EVID/cookies.txt" -H 'content-type: application/json' "$@"; }
tester() { runuser -u tester -- env "${APP_ENV[@]}" "$@"; }

APP_ENV=(
  "HOME=$HOME" "CLAUDE_CONFIG_DIR=$CLAUDE_CONFIG_DIR" "CODEX_HOME=$CODEX_HOME" "ZDOTDIR=$ZDOTDIR"
  "XDG_CONFIG_HOME=$XDG_CONFIG_HOME" "XDG_DATA_HOME=$XDG_DATA_HOME" "XDG_CACHE_HOME=$XDG_CACHE_HOME" "XDG_STATE_HOME=$XDG_STATE_HOME"
  "DISPLAY=$DISPLAY_NUM" "PATH=/usr/bin:/bin" "LANG=C.UTF-8"
  MISHU_DEV_FAKE_AGENT=1 "MISHU_FAKE_AGENT_ENTRY=$FAKE_AGENT" MISHU_VERIFY_HOOKS=1 MISHU_EXTRA_PATH_DIRS=/nonexistent
)

mkdir -p "$HOME" "$EVID" "$CODEX_HOME" "$CLAUDE_CONFIG_DIR"
chown -R tester:tester "$SCRATCH"

start_display() {
  Xvfb "$DISPLAY_NUM" -screen 0 1400x900x24 -nolisten tcp >"$EVID/xvfb.log" 2>&1 &
  XVFB_PID=$!
  wait_until 10 env DISPLAY=$DISPLAY_NUM xdotool getdisplaygeometry
  tester openbox >"$EVID/openbox.log" 2>&1 &
  sleep 1
}

stop_display() {
  pkill -u tester -x openbox 2>/dev/null
  kill "$XVFB_PID" 2>/dev/null
}

set_theme() {
  mkdir -p "$XDG_CONFIG_HOME/gtk-3.0"
  printf '[Settings]\ngtk-application-prefer-dark-theme=%s\n' "$([ "$1" = dark ] && echo 1 || echo 0)" >"$XDG_CONFIG_HOME/gtk-3.0/settings.ini"
  chown -R tester:tester "$XDG_CONFIG_HOME"
}

launch() {
  local tag=$1
  shift
  rm -f "$RUN_DATA/shell-state.json" "$RUN_DATA/shell.log"
  tester "$@" mishu >"$EVID/app-$tag.stdout" 2>"$EVID/app-$tag.stderr" &
  ready() { [ -s "$RUN_DATA/shell-state.json" ] && [ "$(state serverPort)" != 0 ] && [ "$(state serverPort)" != null ]; }
  if ! wait_until 40 ready; then
    echo "mishu did not report a ready server within 40 s" >&2
    tail -20 "$EVID/app-$tag.stderr" >&2
    return 1
  fi
  PID=$(state pid)
  SERVER_PID=$(state serverPid)
}

stop_app() {
  [ -n "${PID:-}" ] && alive "$PID" && kill -TERM "$PID"
  wait_until 15 gone "${PID:-0}"
}

window_id() { DISPLAY=$DISPLAY_NUM xdotool search --onlyvisible --name "^$1\$" 2>/dev/null | head -1; }
x() { DISPLAY=$DISPLAY_NUM "$@"; }

mean_of() { convert "$1" -crop "$2" -colorspace Gray -format '%[fx:mean]' info:; }

sidebar_stands_out_from_page() {
  local shot=$1 sidebar page
  x import -window root "$shot" || return 1
  sidebar=$(mean_of "$shot" 100x300+120+400)
  page=$(mean_of "$shot" 100x300+800+400)
  awk -v a="$sidebar" -v b="$page" 'BEGIN { d = a - b; if (d < 0) d = -d; exit !(d > 0.004) }'
}

painted() {
  wait_until 40 sidebar_stands_out_from_page "$1"
}

luminance() { convert "$1" -crop 900x500+400+250 -colorspace Gray -format '%[fx:mean]' info:; }

install_scenario() {
  echo "== install"
  dpkg -s mishu >"$EVID/dpkg-status.txt"
  check "install: dpkg reports mishu installed" grep -q '^Status: install ok installed' "$EVID/dpkg-status.txt"
  check "install: the package architecture is this machine's ($(dpkg --print-architecture))" grep -qx "Architecture: $(dpkg --print-architecture)" "$EVID/dpkg-status.txt"
  grep '^Depends:' "$EVID/dpkg-status.txt" >"$EVID/depends.txt"
  check "install: the web engine package the Depends line names is installed" dpkg -s libwebkit2gtk-4.1-0
  local missing=0 file
  [ "${BREAK:-}" = deps ] && rm -f /usr/lib/*-linux-gnu/libwebkit2gtk-4.1.so.0
  for file in /opt/mishu/mishu /opt/mishu/resources/runtime/node/bin/node /opt/mishu/resources/runtime/bun/bin/bun /opt/mishu/resources/server/node_modules/@lydell/node-pty-linux-*/prebuilds/*/pty.node; do
    ldd "$file" 2>&1 | grep 'not found' >>"$EVID/ldd-missing.txt" && missing=1
  done
  check "install: every shared library of the shell, node and pty.node resolves (ldd finds none missing)" test "$missing" = 0
  check "install: /usr/bin/mishu is a link to /opt/mishu/mishu" test "$(readlink /usr/bin/mishu)" = /opt/mishu/mishu
  check "install: the desktop entry passes desktop-file-validate" desktop-file-validate /usr/share/applications/app.mishu.shell.desktop
  check "install: the icon exists at every hicolor size and as scalable" bash -c 'for s in 48 128 256 512; do test -s /usr/share/icons/hicolor/${s}x${s}/apps/app.mishu.shell.png || exit 1; done; test -s /usr/share/icons/hicolor/scalable/apps/app.mishu.shell.svg'
  check "install: the install folder is not writable by an ordinary user" bash -c "! runuser -u tester -- test -w /opt/mishu && ! runuser -u tester -- test -w /opt/mishu/resources"
  check "install: the bundled node is the pinned version" test "$(/opt/mishu/resources/runtime/node/bin/node --version)" = v24.22.3
  /opt/mishu/resources/runtime/node/bin/node --version >"$EVID/node-version.txt"
  runuser -u tester -- /opt/mishu/resources/runtime/bun/bin/bun --version >"$EVID/bun-version.txt" 2>&1
  check "install: the bundled bun runs as an ordinary user and is the pinned version" test "$(cat "$EVID/bun-version.txt")" = 1.4.2
  check "install: the runtime folder holds only bun and node, and node only its binary and licence" bash -c "[ \"\$(LC_ALL=C ls /opt/mishu/resources/runtime | tr '\\n' ' ')\" = 'bun node ' ] && [ \"\$(LC_ALL=C ls /opt/mishu/resources/runtime/node | tr '\\n' ' ')\" = 'LICENSE bin ' ]"
  : >"$EVID/native-libc.txt"
  local musl=0 elfs=0
  while IFS= read -r file; do
    if [ "$(head -c4 "$file" | od -An -tx1 | tr -d ' \n')" = 7f454c46 ]; then
      elfs=$((elfs + 1))
      { echo "== $file"; readelf -h "$file" | grep -E 'Machine'; readelf -l "$file" | grep -i 'interpreter'; readelf -d "$file" | grep NEEDED; } >>"$EVID/native-libc.txt" 2>&1
      readelf -d "$file" | grep NEEDED | grep -q musl && musl=1
      readelf -l "$file" | grep -qi 'ld-musl' && musl=1
    else
      echo "== $file (not an ELF file, so no libc: $(head -c4 "$file" | od -An -tx1 | tr -d ' \n'))" >>"$EVID/native-libc.txt"
    fi
  done < <(find /opt/mishu -type f \( -name '*.node' -o -name spawn-helper -o -path '*/runtime/*/bin/*' \))
  check "install: the ELF native modules and runtimes of the package ($elfs) link glibc, none links musl" bash -c "test $elfs -gt 0 && test $musl = 0"
  check "install: the bundled node-pty loads and runs a command on a pseudo terminal" \
    bash -c "cd /opt/mishu/resources/server && ./../runtime/node/bin/node -e \"const p=require('@lydell/node-pty'); const t=p.spawn('/bin/sh',['-c','echo pty-ok-\$((6*7))'],{}); let out=''; t.onData(d=>{out+=d}); t.onExit(()=>{process.stdout.write(out); process.exit(out.includes('pty-ok-42')?0:1)})\""
  dpkg -L mishu >"$EVID/dpkg-L-before.txt"
}

serve_checks() {
  echo "== serve"
  enter
  local b spid
  b=$(base)
  spid=$SERVER_PID
  # Root in a container has no CAP_SYS_PTRACE, so only the process's own user can read /proc/<pid>/exe.
  local exe first
  exe=$(runuser -u tester -- readlink "/proc/$PID/exe" 2>/dev/null)
  case "$exe" in
    */rosetta*|*/qemu-*)
      first=$(cmdline_of "$PID" | cut -d' ' -f1)
      exe=$(readlink -f "$(PATH=/usr/bin:/bin command -v "$first")")
      ;;
  esac
  echo "$exe" >"$EVID/shell-exe.txt"
  cmdline_of "$PID" >"$EVID/shell-cmdline.txt"
  cmdline_of "$spid" >"$EVID/server-cmdline.txt"
  check "serve: the shell process is /opt/mishu/mishu" grep -qx /opt/mishu/mishu "$EVID/shell-exe.txt"
  check "serve: the server is the bundled node running the bundled main.mjs" grep -Eq '^/opt/mishu/resources/runtime/node/bin/node .*/opt/mishu/resources/server/main.mjs $' "$EVID/server-cmdline.txt"
  check "serve: a request without the cookie is refused (403)" test "$(curl -s -o /dev/null -w '%{http_code}' "$b/api/agents")" = 403
  curl -s -D "$EVID/enter.headers" -o /dev/null "$(state launchUrl)"
  check "serve: the launch URL answers 302 and sets an HttpOnly cookie" bash -c "grep -q '^HTTP/1.1 302' '$EVID/enter.headers' && grep -qi '^set-cookie:.*HttpOnly' '$EVID/enter.headers'"
  api -o "$EVID/agents.json" "$b/api/agents"
  check "serve: with the cookie /api/agents lists claude and codex with an install state" \
    jq -e '[.agents[] | select(.id == "claude" or .id == "codex") | .install.state | IN("missing", "ready")] == [true, true]' "$EVID/agents.json"
  api -o "$EVID/root.html" "$b/"
  check "serve: GET / returns the web app" grep -q 'id="root"' "$EVID/root.html"
  local asset
  asset=$(grep -o '/assets/[^"]*\.js' "$EVID/root.html" | head -1)
  check "serve: the script $asset loads from the install folder" bash -c "curl -fs -b '$EVID/cookies.txt' -o /dev/null '$b$asset'"
  check "serve: the server reads the web app from /opt/mishu/resources/web" grep -qF 'web app from /opt/mishu/resources/web' "$RUN_DATA/server.log"
  check "serve: the login shell environment was read (server.log has its line)" grep -Eq '^login shell environment: /[^ ]+ in [0-9]+ ms' "$RUN_DATA/server.log"
}

data_checks() {
  echo "== data"
  check "data: the state file is in the XDG data dir ($DATA)" test -s "$DATA/shell-state.json"
  check "data: the server log says its data is in that folder" grep -qF "data in $DATA" "$DATA/server.log"
  check "data: the sessions store and the lock are there" bash -c "test -d '$DATA/sessions' && test -e '$DATA/shell.lock'"
  check "data: nothing was created at ~/.mishu or in XDG_CONFIG_HOME/app.mishu.shell" bash -c "test ! -e '$HOME/.mishu' && test ! -e '$XDG_CONFIG_HOME/app.mishu.shell'"
  local b
  b=$(base)
  api "$b/api/skill-review/settings" >"$EVID/skill-review-settings.json"
  check "data: the skill library and every publish folder are inside the scratch folder $SCRATCH" \
    jq -e --arg s "$SCRATCH/" '(.settings.library | startswith($s)) and all(.settings.publishTo[]; startswith($s))' "$EVID/skill-review-settings.json"
}

agent_checks() {
  echo "== fake agent turn"
  enter
  local b id
  b=$(base)
  mkdir -p "$SCRATCH/work"
  chown tester:tester "$SCRATCH/work"
  id=$(api -X POST -d "{\"agent\":\"fake\",\"cwd\":\"$SCRATCH/work\",\"title\":\"deb\"}" "$b/api/sessions" | jq -r .id)
  check "agent: a session on the fake agent is created" test -n "$id" -a "$id" != null
  api -X POST -d '{"text":"pong"}' -o /dev/null "$b/api/sessions/$id/prompt"
  idle() { api "$b/api/sessions" | jq -e --arg id "$id" '.sessions[] | select(.id == $id and .status == "idle")'; }
  check "agent: the turn finishes (session idle)" wait_until 30 idle
  api -N --max-time 4 "$b/api/sessions/$id/events" >"$EVID/agent-events.txt" 2>/dev/null
  check "agent: the transcript holds the user's message and the reply pong" bash -c "grep -q '\"kind\":\"user\"' '$EVID/agent-events.txt' && grep -q '\"kind\":\"assistant' '$EVID/agent-events.txt' && grep -q pong '$EVID/agent-events.txt'"
  local created shpid
  created=$(api -X POST -d '{"cols":90,"rows":20}' "$b/api/sessions/$id/terminals")
  echo "$created" >"$EVID/terminal-created.json"
  shpid=$(jq -r .pid <<<"$created")
  check "agent: a terminal created through the front door is a child of the server (pid $shpid)" \
    bash -c "kill -0 $shpid && [ \"\$(ps -o ppid= -p $shpid | tr -d ' ')\" = $SERVER_PID ]"
  api -X DELETE -o /dev/null "$b/api/sessions/$id"
  check "agent: deleting the session ends the terminal's shell" wait_until 10 gone "$shpid"
}

window_scenario() {
  echo "== window, light"
  set_theme light
  start_display
  [ "${BREAK:-}" = datadir ] && APP_ENV+=("MISHU_DATA_DIR=$RUN_DATA")
  launch light || { check "window: mishu starts" false; return; }
  serve_checks
  data_checks
  agent_checks
  local win
  win=$(window_id Mishu)
  check "window: a visible top-level window titled Mishu exists" test -n "$win"
  x xwininfo -id "$win" >"$EVID/window-light-xwininfo.txt" 2>&1
  x xprop -id "$win" >"$EVID/window-light-xprop.txt" 2>&1
  check "window: it is at least 480x360" bash -c "awk '/Width:/ {w=\$2} /Height:/ {h=\$2} END {exit !(w>=480 && h>=360)}' '$EVID/window-light-xwininfo.txt'"
  check "window: the window manager gave it a native title bar (non-zero top frame extent)" \
    bash -c "grep '_NET_FRAME_EXTENTS' '$EVID/window-light-xprop.txt' | grep -Eq '= [0-9]+, [0-9]+, [1-9][0-9]*, [0-9]+'"
  check "window: its WM_CLASS carries the application id app.mishu.shell" grep -q 'WM_CLASS.*app.mishu.shell' "$EVID/window-light-xprop.txt"
  check "window: it carries an icon" grep -q '_NET_WM_ICON' "$EVID/window-light-xprop.txt"
  check "window: the shell logged that the page loaded and the window was shown" grep -q 'page loaded" shown=true' "$RUN_DATA/shell.log"
  echo report >"$RUN_DATA/verify-command"
  kill -WINCH "$PID"
  check "window: the page reports data-shell=linux through the Wails bridge" wait_until 10 grep -qF 'shell\":\"linux' "$RUN_DATA/shell.log"
  grep 'page report' "$RUN_DATA/shell.log" | tail -1 >"$EVID/page-report.txt"
  check "window: the page sees the bridge and no full-screen flag" bash -c "grep -qF 'bridge\\\":\\\"function' '$EVID/page-report.txt' && grep -qF 'fullscreen\\\":false' '$EVID/page-report.txt'"
  check "window: the web app has painted (the screenshot is not a flat colour)" wait_until 30 painted "$EVID/window-light.png"
  check "window: light mode is light (mean grey of the content area above 0.8)" bash -c "awk -v m=$(luminance "$EVID/window-light.png") 'BEGIN { exit !(m > 0.8) }'"
  echo "== folder chooser"
  local b pick
  b=$(base)
  api -X POST -H "Origin: $b" --max-time 20 -d '{"start":"/tmp"}' "$b/__mishu/pick-folder" >"$EVID/pick-folder.json" &
  pick=$!
  check "folder chooser: Browse opens a window titled Choose a folder" wait_until 15 bash -c "DISPLAY=$DISPLAY_NUM xdotool search --name '^Choose a folder\$' | grep -q ."
  sleep 1
  x import -window root "$EVID/folder-chooser.png"
  x xdotool key Escape
  wait "$pick"
  check "folder chooser: cancelling answers path null" jq -e '.path == null' "$EVID/pick-folder.json"
  check "folder chooser: the shell logged it opened and closed without a choice" grep -q 'folder chooser closed" chosen=false failed=false' "$RUN_DATA/shell.log"
  echo "== second instance"
  tester mishu >"$EVID/second.stdout" 2>"$EVID/second.stderr"
  local code=$?
  check "second instance: a second mishu exits 3 and says another instance is running" bash -c "[ $code = 3 ] && grep -q 'another instance is already running' '$EVID/second.stderr'"
  check "second instance: the first one is still running" alive "$PID"
  stop_app
  check "window: SIGTERM ends the shell" gone "$PID"
  check "window: the server is gone too" gone "$SERVER_PID"
  cp "$RUN_DATA/shell.log" "$EVID/shell-light.log"
  cp "$RUN_DATA/server.log" "$EVID/server-light.log"
  stop_display
}

quit_dialog_scenario() {
  echo "== quit dialog"
  set_theme light
  start_display
  launch quit MISHU_FAKE_AGENT_SLOW_CHUNK_MS=20000 || { check "quit dialog: mishu starts" false; return; }
  enter
  local b id
  b=$(base)
  check "quit dialog: the main window is up" wait_until 20 bash -c "DISPLAY=$DISPLAY_NUM xdotool search --onlyvisible --name '^Mishu\$' | grep -q ."
  id=$(api -X POST -d "{\"agent\":\"fake\",\"cwd\":\"$SCRATCH\",\"title\":\"quit\"}" "$b/api/sessions" | jq -r .id)
  api -X POST -d '{"text":"slow"}' -o /dev/null "$b/api/sessions/$id/prompt"
  running() { [ "$(api "$b/api/sessions" | jq '[.sessions[] | select(.status == "running")] | length')" = 1 ]; }
  check "quit dialog: one session is running" wait_until 15 running
  local main
  main=$(window_id Mishu)
  check "quit dialog: the main window has an id" test -n "$main"
  x wmctrl -i -c "$main"
  check "quit dialog: closing the main window while a session runs asks the quit question" wait_until 15 bash -c "DISPLAY=$DISPLAY_NUM xdotool search --name '^Quit Mishu\\?\$' | grep -q ."
  check "quit dialog: the main window is still there after the close" bash -c "DISPLAY=$DISPLAY_NUM xwininfo -id $main >/dev/null 2>&1"
  check "quit dialog: the shell is still running after the window close" alive "$PID"
  kill -HUP "$PID"
  check "quit dialog: asking to quit while a session runs opens the window titled Quit Mishu?" wait_until 15 bash -c "DISPLAY=$DISPLAY_NUM xdotool search --name '^Quit Mishu\\?\$' | grep -q ."
  sleep 1
  x import -window root "$EVID/quit-dialog.png"
  check "quit dialog: the shell is still running, the quit was refused" alive "$PID"
  check "quit dialog: the session is still running" running
  kill -TERM "$PID"
  check "quit dialog: SIGTERM ends the shell with the dialog open" wait_until 15 gone "$PID"
  check "quit dialog: the server is gone" gone "$SERVER_PID"
  stop_display
}

dark_scenario() {
  echo "== window, dark"
  set_theme dark
  start_display
  launch dark || { check "dark: mishu starts" false; return; }
  check "dark: the web app has painted" wait_until 30 painted "$EVID/window-dark.png"
  check "dark: dark mode is dark (mean grey of the content area below 0.25)" bash -c "awk -v m=$(luminance "$EVID/window-dark.png") 'BEGIN { exit !(m < 0.25) }'"
  stop_app
  stop_display
}

close_scenario() {
  echo "== closing the window"
  set_theme light
  start_display
  launch close || { check "close: mishu starts" false; return; }
  check "close: the main window is up" wait_until 20 bash -c "DISPLAY=$DISPLAY_NUM xdotool search --onlyvisible --name '^Mishu\$' | grep -q ."
  x wmctrl -c Mishu
  check "close: closing the window with nothing running quits the app (no tray to restore it from)" wait_until 15 gone "$PID"
  check "close: the server is gone" gone "$SERVER_PID"
  check "close: no process of the app is left" bash -c "! pgrep -u tester -f /opt/mishu"
  check "close: the single-instance lock is free again (the state file is gone)" test ! -e "$RUN_DATA/shell-state.json"
  stop_display
}

orphan_scenario() {
  echo "== the shell is killed"
  start_display
  launch orphan || { check "orphan: mishu starts" false; return; }
  kill -KILL "$PID"
  check "orphan: after SIGKILL of the shell the server notices and exits" wait_until 20 gone "$SERVER_PID"
  check "orphan: no process of the app is left" bash -c "! pgrep -u tester -f /opt/mishu"
  stop_display
}

purge_scenario() {
  echo "== purge"
  [ -s "$EVID/dpkg-L-before.txt" ] || dpkg -L mishu >"$EVID/dpkg-L-before.txt"
  [ "${BREAK:-}" = purge-leftover ] && touch /opt/mishu/left-behind
  local owned listed on_disk path
  owned=$(grep -c '^/opt/mishu/' "$EVID/dpkg-L-before.txt")
  listed=0
  while IFS= read -r path; do
    if [ -f "$path" ] || [ -L "$path" ]; then listed=$((listed + 1)); fi
  done < <(grep '^/opt/mishu/' "$EVID/dpkg-L-before.txt")
  on_disk=$(find /opt/mishu \( -type f -o -type l \) | wc -l)
  check "purge: before it, /opt/mishu holds exactly the $listed files dpkg lists (the app wrote nothing into its install folder; found $on_disk)" test "$on_disk" = "$listed"
  note "dpkg -L lists $(wc -l <"$EVID/dpkg-L-before.txt") paths, $owned under /opt/mishu"
  DEBIAN_FRONTEND=noninteractive apt-get purge -y mishu >"$EVID/purge.log" 2>&1
  check "purge: apt purge succeeds" test "$?" = 0
  check "purge: dpkg no longer lists the package" bash -c "! dpkg -s mishu >/dev/null 2>&1"
  local left=0 path
  : >"$EVID/purge-left.txt"
  while IFS= read -r path; do
    if [ -f "$path" ] || [ -L "$path" ]; then echo "$path" >>"$EVID/purge-left.txt"; left=1; fi
  done <"$EVID/dpkg-L-before.txt"
  [ -e /opt/mishu ] && { echo /opt/mishu >>"$EVID/purge-left.txt"; left=1; }
  check "purge: none of the $(wc -l <"$EVID/dpkg-L-before.txt") listed paths is left, and /opt/mishu is gone" test "$left" = 0
  check "purge: the user's data is not touched (removal never deletes ~/.local/share)" test -d "$DATA"
  find /opt /usr/share/applications /usr/share/icons/hicolor -name '*mishu*' >"$EVID/purge-find.txt" 2>/dev/null
  check "purge: nothing named mishu is left under /opt, applications or icons" test ! -s "$EVID/purge-find.txt"
}

adapter_scenario() {
  echo "== first-use adapter installs (real registry, through the bundled bun)"
  if [ "${MISHU_PACKAGE_REAL_INSTALL:-}" != 1 ]; then
    echo "SKIP adapter install: set MISHU_PACKAGE_REAL_INSTALL=1 (it downloads from registry.npmjs.org)" | tee -a "$EVID/drive.log"
    return 0
  fi
  start_display
  launch adapter || { check "adapter: mishu starts" false; return; }
  enter
  local b
  b=$(base)
  for id in codex claude; do
    check "adapter: the $id install request is accepted (202)" test "$(api -X POST -d '{}' -o "$EVID/adapter-$id-start.json" -w '%{http_code}' "$b/api/agents/$id/install")" = 202
    local state last="" end=$((SECONDS + ${INSTALL_TIMEOUT_S:-900}))
    : >"$EVID/adapter-$id-progress.log"
    while [ "$SECONDS" -lt "$end" ]; do
      state=$(api "$b/api/agents" | jq -c --arg id "$id" '.agents[] | select(.id == $id) | .install')
      [ "$state" != "$last" ] && echo "$(date +%T) $state" >>"$EVID/adapter-$id-progress.log"
      last=$state
      case "$state" in *'"ready"'*|*'"failed"'*) break ;; esac
      sleep 2
    done
    check "adapter: $id reaches ready" bash -c "echo '$state' | grep -q '\"ready\"'"
    ls -R "$DATA/agents/$id" 2>/dev/null | head -200 >"$EVID/adapter-$id-tree.txt"
    find "$DATA/agents/$id" -type f \( -perm -u+x -o -name '*.node' \) -exec sh -c 'head -c4 "$1" | od -An -tx1 | tr -d " \n" | grep -q "^7f454c46" && echo "$1"' _ {} \; >"$EVID/adapter-$id-elf.txt"
    check "adapter: the $id install holds a Linux ELF binary for this architecture ($(wc -l <"$EVID/adapter-$id-elf.txt") found)" test -s "$EVID/adapter-$id-elf.txt"
    find "$DATA/agents/$id" -type f -exec sh -c 'head -c4 "$1" | od -An -tx1 | tr -d " \n" | grep -Eq "^(cffaedfe|cafebabe|feedfacf)" && echo "$1"' _ {} \; >"$EVID/adapter-$id-macho.txt"
    check "adapter: no macOS Mach-O file came with $id" test ! -s "$EVID/adapter-$id-macho.txt"
    mkdir -p "$SCRATCH/work"
    chown tester:tester "$SCRATCH/work"
    api -X POST -d "{\"agent\":\"$id\",\"cwd\":\"$SCRATCH/work\"}" -w '\n%{http_code}\n' "$b/api/sessions" >"$EVID/adapter-$id-session.txt"
    check "adapter: a $id session starts, or the adapter itself says it needs a login (the scratch HOME has none)" \
      bash -c "tail -1 '$EVID/adapter-$id-session.txt' | grep -qx 201 || grep -qi 'authentication required' '$EVID/adapter-$id-session.txt'"
  done
  check "adapter: both installed adapters answered initialize on the bundled node (capabilities recorded)" jq -e '.codex and .claude' "$DATA/agent-capabilities.json"
  stop_app
  stop_display
}

for scenario in $SCENARIOS; do
  case "$scenario" in
    install) install_scenario ;;
    window) window_scenario ;;
    quit-dialog) quit_dialog_scenario ;;
    dark) dark_scenario ;;
    close) close_scenario ;;
    orphan) orphan_scenario ;;
    adapter) adapter_scenario ;;
    purge) purge_scenario ;;
    *) echo "unknown scenario $scenario" >&2; exit 2 ;;
  esac
done

rm -f "$EVID/cookies.txt"
echo "PASS $PASSES, FAIL $FAILS" | tee -a "$EVID/drive.log"
[ "$FAILS" = 0 ]
