#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq lsof ps codesign spctl grep node file pgrep perl
load_state
cd "$VERIFY_EVID" || exit 2
SCRIPTS=$(cd "$(dirname "$0")" && pwd)
RESOURCES=$VERIFY_APP/Contents/Resources

serve() {
  echo "== serve ($1)"
  enter
  local base spid
  base=$(proxy_base)
  spid=$(shell_state serverPid)
  curl -s -b cookies.txt -D "serve-$1-agents.headers.txt" -o "serve-$1-agents.json" "$base/api/agents"
  check "serve $1: the bundled server answers GET /api/agents through the front door and lists claude and codex with an install state" \
    bash -c "grep -q '^HTTP/1.1 200' serve-$1-agents.headers.txt && jq -e '[.agents[] | select(.id == \"claude\" or .id == \"codex\") | .install.state | IN(\"missing\", \"ready\")] == [true, true]' serve-$1-agents.json"
  curl -s -b cookies.txt -D "serve-$1-root.headers.txt" -o "serve-$1-root.html" "$base/"
  check "serve $1: GET / returns the web app's HTML with the root element" \
    bash -c "grep -q '^HTTP/1.1 200' serve-$1-root.headers.txt && grep -q 'id=\"root\"' serve-$1-root.html"
  local asset
  asset=$(grep -o '/assets/[^"]*\.js' "serve-$1-root.html" | head -1)
  check "serve $1: the web app's script $asset loads from the bundle" \
    bash -c "curl -fs -b cookies.txt -o /dev/null '$base$asset'"
  check "serve $1: the server process is the node inside this copy of the app" \
    bash -c "ps -o command= -p $spid | grep -qF '$RESOURCES/runtime/node/bin/node $RESOURCES/server/main.mjs'"
  check "serve $1: the server reads the web app from inside this copy" \
    bash -c "grep -qF 'web app from $RESOURCES/web' '$VERIFY_DATA/server.log'"
  page_loaded() { grep -q 'path=/__mishu/enter webkit=true' "$VERIFY_DATA/shell.log" && grep -q 'path=/ webkit=true' "$VERIFY_DATA/shell.log"; }
  check "serve $1: the window loaded the page (the WKWebView fetched the enter URL, then /)" wait_until 30 page_loaded
  check "serve $1: the app is a Foreground app in LaunchServices" \
    bash -c "lsappinfo info -only applicationtype \"\$(lsappinfo find pid=$VERIFY_PID)\" | grep -q Foreground"
  big_window() {
    osascript -l JavaScript "$SCRIPTS/../../verify-mishu-shell/scripts/winlist.jxa" "$VERIFY_PID" >"serve-$1-windows.txt" 2>&1
    awk '$2 == 0 && $3 >= 480 && $4 >= 360 { found = 1 } END { exit !found }' "serve-$1-windows.txt"
  }
  check "serve $1: CoreGraphics lists a window of at least 480x360 for the shell pid" wait_until 30 big_window "$1"
}

data_dir() {
  echo "== data dir"
  local expected
  expected=$(expected_data_dir)
  check "data: the bundle id the checks expect is the one in Info.plist" \
    bash -c "[ \"\$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' '$VERIFY_APP/Contents/Info.plist')\" = '$BUNDLE_ID' ]"
  check "data: the state file is under the scratch HOME's Application Support/$BUNDLE_ID" test -s "$expected/shell-state.json"
  check "data: the server log says its data is in that folder" bash -c "grep -qF 'data in $expected' '$expected/server.log'"
  check "data: the sessions store and the locks are there" bash -c "test -d '$expected/sessions' && test -e '$expected/shell.lock'"
  check "data: nothing was created at the scratch HOME's ~/.mishu" test ! -e "$VERIFY_HOME/.mishu"
}

agent() {
  echo "== fake agent turn"
  enter
  local base id work
  base=$(proxy_base)
  work=$VERIFY_SCRATCH/work
  mkdir -p "$work"
  id=$(api -X POST -d "{\"agent\":\"fake\",\"cwd\":\"$work\",\"title\":\"package\"}" "$base/api/sessions" | jq -r .id)
  check "agent: a session on the fake agent is created in the packaged app" test -n "$id" -a "$id" != null
  api -X POST -d '{"text":"pong"}' -o /dev/null "$base/api/sessions/$id/prompt"
  idle() { api "$base/api/sessions" | jq -e --arg id "$id" '.sessions[] | select(.id == $id and .status == "idle")'; }
  check "agent: the turn finishes (session idle)" wait_until 30 idle
  api -N --max-time 4 "$base/api/sessions/$id/events" >agent-events.txt 2>/dev/null
  check "agent: the transcript holds the user's message and the agent's reply pong" \
    bash -c "grep -q '\"kind\":\"user\"' agent-events.txt && grep -q '\"kind\":\"assistant' agent-events.txt && grep -q 'pong' agent-events.txt"
  check "agent: the fake agent ran on the bundled node, not a node from PATH" \
    bash -c "ps -axo command= | grep -F '$RESOURCES/runtime/node/bin/node $VERIFY_SCRATCH/fake-agent.mjs' | grep -qv grep"
}

cookie_header() {
  sed 's/^#HttpOnly_//' "$VERIFY_EVID/cookies.txt" | awk -F'\t' '!/^#/ && NF >= 7 { printf "%s%s=%s", sep, $6, $7; sep = "; " }'
}

run_session() {
  local base=$1 cwd=$2 title=$3
  mkdir -p "$cwd"
  api -X POST -d "$(jq -nc --arg cwd "$cwd" --arg title "$title" '{agent:"fake",cwd:$cwd,title:$title}')" "$base/api/sessions" | jq -r .id
}

native() {
  echo "== terminal native files"
  local dir pty helper arch
  arch=$([ "$VERIFY_ARCH" = arm64 ] && echo arm64 || echo x86_64)
  dir=$(find "$RESOURCES/server/node_modules/@lydell" -type d -path '*/prebuilds/darwin-*' | head -1)
  pty=$dir/pty.node
  helper=$dir/spawn-helper
  [ "${BREAK:-}" = native-exec ] && chmod a-x "$helper"
  [ "${BREAK:-}" = native-sign ] && codesign --remove-signature "$helper" 2>/dev/null
  { ls -l "$pty" "$helper"; file "$pty" "$helper"; codesign -dv "$pty" "$helper" 2>&1; } >native-files.txt 2>&1
  check "native: pty.node is in the bundle and is a Mach-O $arch bundle" bash -c "file '$pty' | grep -q 'Mach-O 64-bit bundle $arch'"
  check "native: spawn-helper is in the bundle and is a Mach-O $arch executable" bash -c "file '$helper' | grep -q 'Mach-O 64-bit executable $arch'"
  check "native: spawn-helper is executable (node-pty 1.1.0 shipped it without the bit)" test -x "$helper"
  check "native: pty.node passes codesign --verify --strict" codesign --verify --strict "$pty"
  check "native: spawn-helper passes codesign --verify --strict" codesign --verify --strict "$helper"
}

runtime() {
  echo "== bundled runtimes"
  local bun=$RESOURCES/runtime/bun/bin/bun arch
  arch=$([ "$VERIFY_ARCH" = arm64 ] && echo arm64 || echo x86_64)
  [ "${BREAK:-}" = bun-missing ] && rm -f "$bun"
  { ls -l "$bun"; file "$bun"; codesign -dv "$bun" 2>&1; cat "$RESOURCES/shell.json"; echo; ls "$RESOURCES/runtime" "$RESOURCES/runtime/node"; } >runtime-files.txt 2>&1
  check "runtime: shell.json names the bundled bun under runtime/bun/bin" bash -c "jq -e '.bun == \"runtime/bun/bin/bun\" and .node == \"runtime/node/bin/node\"' '$RESOURCES/shell.json'"
  check "runtime: the bundled bun is a Mach-O $arch executable and runs as version 1.4.2" bash -c "file '$bun' | grep -q 'Mach-O 64-bit executable $arch' && [ \"\$(env -i '$bun' --version)\" = 1.4.2 ]"
  check "runtime: the bundled bun passes codesign --verify --strict" codesign --verify --strict "$bun"
  check "runtime: the runtime folder holds only bun and node, and node only its binary and licence (no package manager folder next to it)" bash -c "[ \"\$(LC_ALL=C ls '$RESOURCES/runtime' | tr '\\n' ' ')\" = 'bun node ' ] && [ \"\$(LC_ALL=C ls '$RESOURCES/runtime/node' | tr '\\n' ' ')\" = 'LICENSE bin ' ]"
}

login_env() {
  echo "== login shell environment"
  enter
  local base id
  base=$(proxy_base)
  grep -E '^login shell environment: ' "$VERIFY_DATA/server.log" >login-env-line.txt
  check "login env: the server logged which login shell answered and how long it took" grep -Eq '^login shell environment: /[^ ]+ in [0-9]+ ms \(' login-env-line.txt
  id=$(run_session "$base" "$VERIFY_SCRATCH/work" login-env)
  api -X POST -d "$(jq -nc '{text: "run-shell printf \"[%s]<%s><%s><%s>\" \"$(command -v mishu-fake-tool)\" \"$PROBE_FROM_ZSHRC\" \"$HOME\" \"$MISHU_DATA_DIR\""}')" -o /dev/null "$base/api/sessions/$id/prompt"
  idle() { api "$base/api/sessions" | jq -e --arg id "$id" '.sessions[] | select(.id == $id and .status == "idle")'; }
  wait_until 30 idle
  api -N --max-time 4 "$base/api/sessions/$id/events" >login-env-events.txt 2>/dev/null
  check "login env: an agent's shell tool finds a command that only the scratch HOME's .zprofile put on PATH" \
    grep -qF "[$VERIFY_HOME/fakebin/mishu-fake-tool]" login-env-events.txt
  check "login env: the tool sees a variable that only the scratch HOME's .zshrc exports" grep -qF '<zshrc-value>' login-env-events.txt
  check "login env: the tool still has the scratch HOME and the app's own MISHU_DATA_DIR" \
    grep -qF "<$VERIFY_HOME><$VERIFY_DATA>" login-env-events.txt
  check "login env: the agent registry finds an agent command (opencode) that only the login PATH holds" \
    bash -c "api '$base/api/agents' | jq -e '.agents[] | select(.id == \"opencode\") | .installed'"
}

terminal() {
  echo "== terminal in the packaged app"
  enter
  local base work sid created tid shpid spid ticket
  base=$(proxy_base)
  spid=$(shell_state serverPid)
  work=$VERIFY_SCRATCH/work/terminal
  mkdir -p "$work"
  work=$(cd "$work" && pwd -P)
  sid=$(run_session "$base" "$work" terminal)
  created=$(api -X POST -d '{"cols":90,"rows":20}' "$base/api/sessions/$sid/terminals")
  echo "$created" >terminal-created.json
  tid=$(jq -r .id <<<"$created")
  shpid=$(jq -r .pid <<<"$created")
  check "terminal: the packaged server started a shell (pid $shpid) that is its child (server pid $spid)" \
    bash -c "kill -0 $shpid && [ \"\$(ps -o ppid= -p $shpid | tr -d ' ')\" = $spid ]"
  ticket=$(api -X POST "$base/api/terminals/$tid/ticket" | jq -r .ticket)
  MISHU_VERIFY_EVID=$VERIFY_EVID MISHU_VERIFY_COOKIE=$(cookie_header) node "$SCRIPTS/../../verify-mishu-server/scripts/terminal-ws.ts" \
    "ws://127.0.0.1:$(shell_state proxyPort)/api/terminals/$tid/connect?ticket=$ticket" terminal-marker \
    --send 'sleep 47473 &' --send 'echo "MARK-$((20+22)) ran=$ZPROFILE_RAN cwd=$PWD"' --expect "MARK-42 ran=yes cwd=$work" >terminal-ws-summary.json 2>terminal-ws.err
  check "terminal: a marker typed over the socket is echoed from the session folder" jq -e '.matched == true' terminal-ws-summary.json
  check "terminal: the shell is a login shell (it ran the scratch HOME's .zprofile, which sets a variable it does not export)" grep -qF 'ran=yes' ws-terminal-marker.txt
  check "terminal: the command started in it is running" pgrep -f 'sleep 47473'
  api -X DELETE -o terminal-delete.json "$base/api/sessions/$sid"
  check "terminal: deleting the session answers ok" jq -e '.ok == true' terminal-delete.json
  check "terminal: after the session is deleted the shell (pid $shpid) is gone" wait_until 10 bash -c "! kill -0 $shpid"
  check "terminal: after the session is deleted the command it started is gone too" wait_until 10 bash -c "! pgrep -f 'sleep 47473'"
}

signing() {
  echo "== signing"
  codesign --verify --deep --strict --verbose=2 "$VERIFY_APP" >signing-verify.txt 2>&1
  local verify=$?
  check "signing: codesign --verify --deep --strict passes" test "$verify" = 0
  codesign -dvv "$VERIFY_APP" >signing-details.txt 2>&1
  check "signing: the signature is ad hoc" grep -q 'Signature=adhoc' signing-details.txt
  spctl -a -vv "$VERIFY_APP" >spctl.txt 2>&1
  local status=$?
  echo "spctl exit $status" >>spctl.txt
  check "signing: spctl -a -vv rejects the ad-hoc app, which is expected until it is notarized (exit 3, 'rejected')" \
    bash -c "[ $status = 3 ] && grep -q 'rejected' spctl.txt"
  local bad=0 total=0 file
  while IFS= read -r file; do
    total=$((total + 1))
    codesign --verify --strict "$file" >>signing-nested.txt 2>&1 || { bad=$((bad + 1)); echo "unsigned: $file" >>signing-nested.txt; }
  done < <(find "$VERIFY_APP" -type f \( -perm -u+x -o -name '*.node' -o -name '*.dylib' \) -exec sh -c 'for f; do head -c 4 "$f" | xxd -p | grep -Eq "^(cffaedfe|cafebabe|feedfacf)" && echo "$f"; done' _ {} +)
  echo "$total Mach-O files, $bad failed" >>signing-nested.txt
  check "signing: every Mach-O inside the app verifies ($total found: node, the shell binary, any native addon)" test "$bad" = 0 -a "$total" -ge 2
}

repo_paths() {
  echo "== repo paths"
  local main
  main=$(cd "$(git -C "$REPO" rev-parse --path-format=absolute --git-common-dir)/.." && pwd)
  local patterns=("$REPO" "$main")
  check "repo paths: the app copy sits outside any git checkout" bash -c "! git -C '$(dirname "$VERIFY_APP")' rev-parse --git-dir"

  if [ "${BREAK:-}" = repo-path ]; then
    printf '<!-- built in %s -->\n' "$REPO" >>"$RESOURCES/web/index.html"
  fi
  : >repo-paths.txt
  local pattern
  for pattern in "${patterns[@]}"; do
    grep -rl --binary-files=text -F "$pattern" "$VERIFY_APP" >>repo-paths.txt 2>/dev/null
  done
  echo "searched $(find "$VERIFY_APP" -type f | wc -l | tr -d ' ') files for: ${patterns[*]}" >>repo-paths-summary.txt
  check "repo paths: no file in the bundle contains the checkout path (searched: ${patterns[*]})" test ! -s repo-paths.txt
}

relocate() {
  echo "== relocate"
  "$SCRIPTS/stop.sh" >/dev/null
  . "$STATE_DIR/current.env"
  local moved="$VERIFY_SCRATCH/moved folder/Mishu.app" old=$VERIFY_APP
  mkdir -p "$VERIFY_SCRATCH/moved folder"
  if [ "${BREAK:-}" = relocate ]; then
    jq --arg r "$old/Contents/Resources" '.node = $r + "/" + .node | .serverEntry = $r + "/" + .serverEntry | .webDir = $r + "/" + .webDir' \
      "$old/Contents/Resources/shell.json" >"$VERIFY_SCRATCH/shell.json.abs"
    cp "$VERIFY_SCRATCH/shell.json.abs" "$old/Contents/Resources/shell.json"
  fi
  mv "$old" "$moved"
  VERIFY_APP=$moved
  save_state
  check "relocate: the first location is gone" test ! -e "$old"
  if "$SCRIPTS/launch.sh" moved >relocate-launch.txt 2>&1; then
    RESOURCES=$VERIFY_APP/Contents/Resources
    . "$STATE_DIR/current.env"
    check "relocate: the app started from $moved" bash -c "ps -o command= -p $VERIFY_PID | grep -qF '$moved/Contents/MacOS/Mishu'"
    serve moved
    agent
  else
    check "relocate: the app started from the moved path" false
  fi
}

adapter() {
  echo "== first-use adapter install (real registry, through the bundled bun)"
  if [ "${MISHU_PACKAGE_REAL_INSTALL:-}" != 1 ]; then
    echo "SKIP adapter install: set MISHU_PACKAGE_REAL_INSTALL=1 (it downloads about 150 MB from registry.npmjs.org)" | tee -a drive.log
    return 0
  fi
  enter
  local base work id
  base=$(proxy_base)
  work=$VERIFY_SCRATCH/work
  mkdir -p "$work"
  api -X POST -d "{\"agent\":\"codex\",\"cwd\":\"$work\"}" -o adapter-refused.json "$base/api/sessions"
  check "adapter: before the install a codex session is refused and says to install it" grep -q 'not installed yet' adapter-refused.json
  check "adapter: the install request is accepted (202) and the agent shows as installing" \
    bash -c "[ \"\$(curl -s -b cookies.txt -X POST -H 'content-type: application/json' -d '{}' -o adapter-start.json -w '%{http_code}' '$base/api/agents/codex/install')\" = 202 ] && jq -e '.agents[] | select(.id == \"codex\") | .install.state == \"installing\"' adapter-start.json"
  local state last="" end=$((SECONDS + ${INSTALL_TIMEOUT_S:-900}))
  : >adapter-progress.log
  while [ "$SECONDS" -lt "$end" ]; do
    state=$(api "$base/api/agents" | jq -c '.agents[] | select(.id == "codex") | .install')
    [ "$state" != "$last" ] && echo "$(date +%T) $state" >>adapter-progress.log
    last=$state
    case "$state" in *'"ready"'*|*'"failed"'*) break ;; esac
    sleep 2
  done
  check "adapter: the install reaches ready (progress lines were shown while it ran)" \
    bash -c "echo '$state' | grep -q '\"ready\"' && grep -q 'installing' adapter-progress.log"
  local pkg folder
  pkg=$(ls "$VERIFY_HOME/Library/Application Support/$BUNDLE_ID"/agents/codex/*/node_modules/@agentclientprotocol/codex-acp/package.json 2>/dev/null | head -1)
  folder=$(basename "$(dirname "$(dirname "$(dirname "$(dirname "${pkg:-/x/x/x/x/x}")")")")")
  check "adapter: codex-acp sits in the scratch Application Support agents folder, named for its own version" \
    bash -c "[ -s '$pkg' ] && [ \"\$(jq -r .version '$pkg')\" = '$folder' ]"
  check "adapter: the bun cache is under the scratch HOME's Library/Caches/$BUNDLE_ID" test -d "$VERIFY_HOME/Library/Caches/$BUNDLE_ID/bun"
  check "adapter: /api/agents now lists codex as installed" bash -c "api '$base/api/agents' | jq -e '.agents[] | select(.id == \"codex\") | .installed'"
  id=$(api -X POST -d "{\"agent\":\"codex\",\"cwd\":\"$work\"}" -w '\n%{http_code}\n' "$base/api/sessions" | tee adapter-session.txt | head -1 | jq -r .id)
  check "adapter: the installed adapter answered initialize on the bundled node (its capabilities are recorded in the data dir)" \
    jq -e '.codex' "$VERIFY_HOME/Library/Application Support/$BUNDLE_ID/agent-capabilities.json"
  check "adapter: a codex session starts, or the adapter itself says it needs a login (the scratch HOME has none)" \
    bash -c "[ -n '$id' ] && [ '$id' != null ] || grep -q 'Authentication required' adapter-session.txt"
  echo "$state" >adapter-final-state.json
}

case "${1:-all}" in
  serve) serve first ;;
  data) data_dir ;;
  agent) agent ;;
  native) native ;;
  runtime) runtime ;;
  login-env) login_env ;;
  terminal) terminal ;;
  signing) signing ;;
  repo-paths) repo_paths ;;
  relocate) relocate ;;
  adapter) adapter ;;
  all) serve first; data_dir; agent; native; runtime; login_env; terminal; signing; repo_paths; adapter; relocate ;;
  *) echo "unknown scenario $1" >&2; exit 2 ;;
esac

echo "PASS $PASSES, FAIL $FAILS"
[ "$FAILS" = 0 ]
