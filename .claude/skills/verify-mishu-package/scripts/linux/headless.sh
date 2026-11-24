#!/usr/bin/env bash
set -uo pipefail
S=$(cd "$(dirname "$0")" && pwd)
. "$S/../lib.sh"
need docker jq node npm curl

ARCH=${ARCH:-$(host_arch)}
case "$ARCH" in
  arm64) PLATFORM=linux/arm64 DEB_ARCH=arm64 ;;
  x64) PLATFORM=linux/amd64 DEB_ARCH=amd64 ;;
  *) echo "ARCH must be arm64 or x64" >&2; exit 2 ;;
esac
TS=$(date +%Y%m%d-%H%M%S)
EVID=$EVIDENCE_ROOT/$TS-headless-deb-$ARCH
SCRATCH=$SCRATCH_ROOT/$TS-headless-deb-$ARCH
VERSION=$(jq -r .version "$REPO/package.json")
DEB=$REPO/dist/mishu_${VERSION}_${DEB_ARCH}.deb
IMAGE=mishu-headless-test:bookworm-$ARCH
SERVER=mishu-headless-run-$ARCH
PASSWORD='verify headless deb 4242'
SUMMARY=$EVID/headless-deb-summary.txt
FAILS=0
mkdir -p "$EVID" "$SCRATCH"

ok() { echo "PASS $*" | tee -a "$SUMMARY"; }
bad() { echo "FAIL $*" | tee -a "$SUMMARY"; FAILS=$((FAILS + 1)); }
check() { local what=$1; shift; if "$@" >/dev/null 2>&1; then ok "$what"; else bad "$what"; fi; }
code() { curl -s -o /dev/null -w '%{http_code}' "$@"; }

cleanup() {
  docker rm -f "$SERVER" >/dev/null 2>&1
  docker rmi -f "$IMAGE" >/dev/null 2>&1
  rm -rf "$SCRATCH"
  echo "removed container $SERVER, image $IMAGE and $SCRATCH; evidence kept at $EVID"
}
trap cleanup EXIT

if [ ! -f "$DEB" ]; then
  (cd "$REPO" && npm run package -- --target deb --arch "$ARCH") >"$EVID/package.log" 2>&1 || { echo "FAIL build (see $EVID/package.log)"; exit 1; }
fi
cp "$DEB" "$SCRATCH/mishu.deb"
cp "$S/Dockerfile.headless" "$SCRATCH/Dockerfile"
docker build --platform "$PLATFORM" --progress=plain --build-arg BASE=debian:bookworm --tag "$IMAGE" "$SCRATCH" >"$EVID/image-build.log" 2>&1 || { echo "FAIL image build (see $EVID/image-build.log)"; exit 1; }
(cd "$REPO" && node scripts/package/bundle.ts packages/acp-fake-agent/src/main.ts "$SCRATCH/fake-agent.mjs")
PAPER_UPSTREAM=${MISHU_PAPER_UPSTREAM:-$HOME/.worktrees/paper-auto-research-stages}
PAPER_CANNED=skills/research-pipeline/scripts/canned_run.py
mkdir -p "$SCRATCH/hook"
if git -C "$PAPER_UPSTREAM" cat-file -e "HEAD:$PAPER_CANNED" 2>/dev/null; then
  git clone -q --bare "$PAPER_UPSTREAM" "$SCRATCH/paper-auto-research.git"
  cp "$REPO/.claude/skills/verify-mishu-paper-pipeline/scripts/canned-role.ts" "$REPO/.claude/skills/verify-mishu-paper-pipeline/scripts/canned-role.py" "$SCRATCH/hook/"
else
  PAPER_UPSTREAM=
  echo "SKIP the paper scenario: no research-pipeline with canned_run.py at ${MISHU_PAPER_UPSTREAM:-~/.worktrees/paper-auto-research-stages}; set MISHU_PAPER_UPSTREAM to a paper-auto-research checkout" | tee -a "$SUMMARY"
fi

inside() { docker run --rm --platform "$PLATFORM" --name "mishu-headless-inspect-$ARCH" "$@"; }
inside "$IMAGE" dpkg -L mishu >"$EVID/dpkg-L.txt"
inside "$IMAGE" dpkg-query -W -f='${Status} ${Version}\n' mishu >"$EVID/dpkg-status.txt"
check "apt installed the .deb into a clean debian:bookworm image" grep -q '^install ok installed ' "$EVID/dpkg-status.txt"
check "the package lists /usr/bin/mishu-server, the unit, /etc/mishu and the headless guide" bash -c "grep -qx /usr/bin/mishu-server '$EVID/dpkg-L.txt' && grep -qx /usr/lib/systemd/system/mishu-server@.service '$EVID/dpkg-L.txt' && grep -qx /etc/mishu '$EVID/dpkg-L.txt' && grep -qx /usr/share/doc/mishu/headless.md '$EVID/dpkg-L.txt'"
inside "$IMAGE" stat -c '%a %U' /etc/mishu >"$EVID/etc-mishu-mode.txt"
check "/etc/mishu is mode 0700 and owned by root" grep -qx '700 root' "$EVID/etc-mishu-mode.txt"
inside "$IMAGE" grep -E '^(MISHU_HOST|#MISHU_HOST)=' /usr/share/doc/mishu/mishu-server.env.example >"$EVID/env-example-host.txt"
check "the example environment file listens on 127.0.0.1 and keeps 0.0.0.0 as a comment" bash -c "grep -qx 'MISHU_HOST=127.0.0.1' '$EVID/env-example-host.txt' && grep -qx '#MISHU_HOST=0.0.0.0' '$EVID/env-example-host.txt'"
inside "$IMAGE" bash -c 'cp /usr/lib/systemd/system/mishu-server@.service /tmp/mishu-server@tester.service && systemd-analyze verify /tmp/mishu-server@tester.service' >"$EVID/systemd-analyze-verify.txt" 2>&1
check "systemd-analyze verify finds nothing wrong with the unit" test ! -s "$EVID/systemd-analyze-verify.txt"
inside "$IMAGE" bash -c 'cp /usr/lib/systemd/system/mishu-server@.service /tmp/mishu-server@tester.service && systemd-analyze security --offline=true /tmp/mishu-server@tester.service --no-pager' >"$EVID/systemd-analyze-security.txt" 2>&1
check "systemd-analyze security reads the unit (the exposure score is in the evidence)" grep -q 'Overall exposure level' "$EVID/systemd-analyze-security.txt"
inside "$IMAGE" bash -c 'mishu-server --help; echo exit=$?' >"$EVID/root-help.txt" 2>&1
inside "$IMAGE" mishu-server >/dev/null 2>"$EVID/root-refused.txt"
root_status=$?
check "as root, mishu-server refuses to start (exit 2, says why)" bash -c "test $root_status = 2 && grep -q 'will not run as root' '$EVID/root-refused.txt'"
printf '%s\n' "$PASSWORD" | inside -i --user tester "$IMAGE" mishu-server hash-password >"$SCRATCH/hash.txt" 2>"$EVID/hash-password.err"
HASH=$(cat "$SCRATCH/hash.txt")
check "as an ordinary user, hash-password prints a scrypt hash (not kept in the evidence)" bash -c "echo '$HASH' | grep -q '^scrypt:'"

PORT=$(pick_ports 1)
docker run -d --platform "$PLATFORM" --name "$SERVER" --init --user tester -p "127.0.0.1:$PORT:$PORT" \
  -v "$SCRATCH/fake-agent.mjs:/work/fake-agent.mjs:ro" -v "$SCRATCH/hook:/work/hook:ro" \
  -e MISHU_FAKE_PROMPT_HOOK=/work/hook/canned-role.ts -e MISHU_PAPER_CANNED=/home/tester/data/skill-sources/paper-auto-research/skills/research-pipeline/scripts \
  -e MISHU_PAPER_HARNESS=/home/tester/paper/scenario.json -e MISHU_PAPER_HARNESS_STATE=/home/tester/paper/harness-state \
  -e HOME=/home/tester -e MISHU_DATA_DIR=/home/tester/data -e MISHU_WEB_DIR=/opt/mishu/resources/web -e MISHU_LOGIN_ENV=1 \
  -e MISHU_HOST=0.0.0.0 -e "MISHU_PORT=$PORT" -e "MISHU_HASHED_PASSWORD=$HASH" -e MISHU_DEV_FAKE_AGENT=1 -e MISHU_FAKE_AGENT_ENTRY=/work/fake-agent.mjs \
  "$IMAGE" mishu-server >"$SCRATCH/container.id"
for _ in $(seq 1 100); do [ "$(code "http://127.0.0.1:$PORT/healthz")" = 200 ] && break; sleep 0.3; done
docker logs "$SERVER" >"$EVID/server.log" 2>&1
check "the server came up in the container as an ordinary user and answers on the published loopback port" test "$(code "http://127.0.0.1:$PORT/healthz")" = 200
check "docker publishes the port on 127.0.0.1 only" bash -c "docker port '$SERVER' | grep -q '^$PORT/tcp -> 127.0.0.1:$PORT$' && ! docker port '$SERVER' | grep -q '0.0.0.0'"
check "the server log says sign-in is required and serves the bundled web app" bash -c "grep -q 'sign-in required' '$EVID/server.log' && grep -q 'web app from /opt/mishu/resources/web' '$EVID/server.log'"
check "the login shell environment was read" grep -Eq '^login shell environment: /[^ ]+ in [0-9]+ ms' "$EVID/server.log"
check "the password is not in the server log" bash -c "! grep -qF '$PASSWORD' '$EVID/server.log'"

URL=http://127.0.0.1:$PORT
check "from the host, GET /api/sessions without a session is 401" test "$(code "$URL/api/sessions")" = 401
check "from the host, the web app file is 401" test "$(code "$URL/index.html")" = 401
check "from the host, a page request is sent to /login" bash -c "curl -s -o /dev/null -D - -H 'Accept: text/html' '$URL/' | grep -iq '^location: /login?to=%2F'"
JAR=$SCRATCH/jar.txt
check "a wrong password is 401" test "$(code -c "$JAR" -X POST -H 'content-type: application/json' -d '{"password":"not it at all"}' "$URL/login")" = 401
check "the right password signs in through the published port" test "$(code -c "$JAR" -X POST -H 'content-type: application/json' -d "{\"password\":\"$PASSWORD\"}" "$URL/login")" = 200
call() { curl -s -b "$JAR" -H 'content-type: application/json' "$@"; }
check "with the cookie, the web app is served from /opt/mishu/resources/web" bash -c "curl -s -b '$JAR' '$URL/' | grep -q 'id=\"root\"'"
ID=$(call -X POST -d '{"agent":"fake","cwd":"/home/tester","title":"headless deb"}' "$URL/api/sessions" | jq -r .id)
check "a fake-agent session is created" test -n "$ID" -a "$ID" != null
call -X POST -d '{"text":"pong"}' "$URL/api/sessions/$ID/prompt" >/dev/null
for _ in $(seq 1 100); do
  [ "$(call "$URL/api/sessions" | jq -r --arg id "$ID" '.sessions[] | select(.id==$id) | .status')" = idle ] && break
  sleep 0.3
done
curl -sN -m 3 -b "$JAR" "$URL/api/sessions/$ID/events" >"$EVID/sse-pong.txt"
check "the event stream carried the agent's pong" grep -q '"text":"pong"' "$EVID/sse-pong.txt"
check "a terminal opens for the signed-in browser" test "$(code -b "$JAR" -X POST -H 'content-type: application/json' -d '{"cols":80,"rows":24}' "$URL/api/sessions/$ID/terminals")" = 201
check "adding a plugin from a folder is refused over the published port" test "$(code -b "$JAR" -X POST -H 'content-type: application/json' -H 'X-Forwarded-For: 203.0.113.9' -d '{"path":"/tmp"}' "$URL/api/plugins")" = 403
cp "$JAR" "$SCRATCH/jar-before-logout.txt"
check "logout answers 200" test "$(code -b "$JAR" -X POST "$URL/api/auth/logout")" = 200
check "after logout the saved cookie is 401" test "$(code -b "$SCRATCH/jar-before-logout.txt" "$URL/api/sessions")" = 401

paper_scenario() {
  local web=/opt/mishu/resources/web/assets server=/opt/mishu/resources/server/main.mjs
  inside "$IMAGE" dpkg-query -W -f='${Recommends}\n' mishu >"$EVID/paper-recommends.txt"
  check "the package recommends python3 (>= 3.11) and git for the paper pipeline" bash -c "grep -q 'python3 (>= 3.11)' '$EVID/paper-recommends.txt' && grep -q 'git' '$EVID/paper-recommends.txt'"
  inside "$IMAGE" python3 -c 'import sys; print(sys.version_info >= (3, 11))' >"$EVID/paper-python.txt"
  check "the box's python3 is 3.11 or newer after the documented apt line" grep -qx True "$EVID/paper-python.txt"
  inside "$IMAGE" bash -c "grep -l paper-new-run $web/*.js" >"$EVID/paper-chunk.txt"
  local chunk
  chunk=$(basename "$(head -n 1 "$EVID/paper-chunk.txt")")
  check "the deb carries the paper client in exactly one chunk, and that is not the entry chunk" bash -c "[ \$(wc -l <'$EVID/paper-chunk.txt') = 1 ] && case '$chunk' in index-*) false ;; *) true ;; esac"
  check "dpkg lists that chunk" grep -qx "$web/$chunk" "$EVID/dpkg-L.txt"
  inside "$IMAGE" bash -c "grep -c 'api/paper/runs' $server" >"$EVID/paper-server-bundle.txt"
  check "the bundled server holds the paper routes" bash -c "[ \$(cat '$EVID/paper-server-bundle.txt') -ge 1 ]"

  check "without a session, the paper routes and the client chunk are closed" bash -c "[ \$(curl -s -o /dev/null -w '%{http_code}' '$URL/api/paper/runs') = 401 ] && [ \$(curl -s -o /dev/null -w '%{http_code}' '$URL/api/paper/settings') = 401 ] && [ \$(curl -s -o /dev/null -w '%{http_code}' -X POST --data-binary x '$URL/api/paper/uploads') = 401 ] && [ \$(curl -s -o /dev/null -w '%{http_code}' '$URL/assets/$chunk') != 200 ]"
  local jar=$SCRATCH/jar-paper.txt
  check "signed in again for the paper checks" test "$(code -c "$jar" -X POST -H 'content-type: application/json' -d "{\"password\":\"$PASSWORD\"}" "$URL/login")" = 200
  pcall() { curl -s -b "$jar" -H 'content-type: application/json' "$@"; }
  check "the paper-pipeline plugin is active in the packaged server" bash -c "curl -s -b '$jar' '$URL/api/plugins' | jq -e '.plugins[] | select(.name==\"paper-pipeline\") | .state == \"active\"' >/dev/null"
  check "a signed-in browser gets the client chunk as JavaScript" bash -c "curl -s -b '$jar' -o /dev/null -w '%{http_code} %{content_type}' '$URL/assets/$chunk' | grep -q '^200 text/javascript'"

  docker cp "$SCRATCH/paper-auto-research.git" "$SERVER:/srv/paper-auto-research.git" >/dev/null
  docker exec --user root "$SERVER" chown -R tester /srv/paper-auto-research.git
  pcall -X POST -d '{"url":"file:///srv/paper-auto-research.git","name":"paper-auto-research"}' "$URL/api/skill-review/sources" >"$EVID/paper-source-add.json"
  check "the upstream repo is added as a skill source with git on the server (its read access is the server user's own)" bash -c "jq -e '.source.name == \"paper-auto-research\" and .source.status == \"current\" and ([.source.skills[].name] | index(\"research-pipeline\") != null)' '$EVID/paper-source-add.json'"
  pcall "$URL/api/paper/settings" >"$EVID/paper-settings-default.json"
  check "with no folder set, the plugin's upstream is the pull-only clone under the data directory" bash -c "jq -e '.settings.upstream == \"/home/tester/data/skill-sources/paper-auto-research\"' '$EVID/paper-settings-default.json'"
  local roles
  roles=$(docker exec --user tester "$SERVER" python3 -B /home/tester/data/skill-sources/paper-auto-research/skills/research-pipeline/scripts/pipeline.py describe | jq -c '[.roles[].id] | map({key: ., value: "fake"}) | from_entries')
  check "the settings give every role the fake agent" test "$(pcall -X POST -d "$(jq -nc --argjson roles "$roles" '{runAgent:"fake", roles:$roles}')" "$URL/api/paper/settings" -o /dev/null -w '%{http_code}')" = 200

  local key=p0/ablation/r0/ablation-critic hold=/home/tester/paper/go-critic
  docker exec --user tester "$SERVER" bash -c "mkdir -p /home/tester/paper && printf '%s\n' '{\"hold\":{\"$key\":\"$hold\"}}' >/home/tester/paper/scenario.json"
  HEADLESS_PASSWORD=$PASSWORD HEADLESS_CONTAINER=$SERVER HEADLESS_HOLD_FILE=$hold HEADLESS_HOLD_KEY=$key node "$S/headless-paper-browser.ts" "$URL" "$EVID/paper-browser" >"$EVID/paper-browser.log" 2>&1
  local paper_status=$?
  sed 's/^/paper browser: /' "$EVID/paper-browser.log" | tee -a "$SUMMARY"
  [ "$paper_status" = 0 ] && ok "a headless Chrome on the host ran a paper run: upload, advance, a SIGKILL restart in the middle, resume, finish" || bad "the paper browser drive failed (see $EVID/paper-browser.log)"

  check "signed in once more to read the finished run" test "$(code -c "$jar" -X POST -H 'content-type: application/json' -d "{\"password\":\"$PASSWORD\"}" "$URL/login")" = 200
  local id dir
  id=$(pcall "$URL/api/paper/runs" | jq -r '.runs[0].id')
  pcall "$URL/api/paper/runs/$id" >"$EVID/paper-run.json"
  dir=$(jq -r .run.dir "$EVID/paper-run.json")
  check "the run directory is under the data directory, owned by the server user" bash -c "case '$dir' in /home/tester/data/paper-pipeline/runs/*) true ;; *) false ;; esac && docker exec '$SERVER' stat -c %U '$dir' | grep -qx tester"
  check "the uploaded paper is the run's target" bash -c "docker exec '$SERVER' sh -c 'cat $dir/target/*.pdf' | grep -q 'uploaded from the remote browser'"
  pcall "$URL/api/paper/runs/$id/trajectory" >"$EVID/paper-trajectory.json"
  check "the trajectory route runs pipeline.py status with the box's python3 and returns the finished run's passes and export" bash -c "jq -e '.run.id == \"$id\" and (.trajectory.passes | length) >= 1 and .trajectory.export != null' '$EVID/paper-trajectory.json'"
  docker exec --user tester "$SERVER" python3 -I -B /home/tester/data/skill-sources/paper-auto-research/skills/research-pipeline/scripts/canned_run.py /tmp/paper-canned >"$EVID/paper-canned.txt"
  grep -v '^{' "$EVID/paper-canned.txt" | sort >"$EVID/paper-keys-canned.txt"
  jq -r '.[].key' "$EVID/paper-browser/run-sessions.json" | sort >"$EVID/paper-keys-run.txt"
  { cat "$EVID/paper-keys-canned.txt"; echo "$key"; } | sort >"$EVID/paper-keys-want.txt"
  check "the run's sessions are the keys canned_run.py alone makes, plus the one cut critic" cmp "$EVID/paper-keys-want.txt" "$EVID/paper-keys-run.txt"
  check "the export manifest names the paper" bash -c "docker exec '$SERVER' jq -e '.paper != null' '$dir/export/manifest.json' >/dev/null"
}

HEADLESS_PASSWORD=$PASSWORD node "$S/headless-browser.ts" "$URL" "$EVID/browser" >"$EVID/browser.log" 2>&1
browser_status=$?
sed 's/^/browser: /' "$EVID/browser.log" | tee -a "$SUMMARY"
[ "$browser_status" = 0 ] && ok "a headless Chrome on the host signed in through the published port, in light and dark" || bad "the Chrome drive failed (see $EVID/browser.log)"

if [ -n "$PAPER_UPSTREAM" ]; then paper_scenario; fi

docker logs "$SERVER" >"$EVID/server.log" 2>&1
check "the container is still running and the server logged no stack trace" bash -c "docker ps -q --filter name=$SERVER | grep -q . && ! grep -q 'at .*node:internal' '$EVID/server.log'"
echo "$FAILS check(s) failed" | tee -a "$SUMMARY"
[ "$FAILS" = 0 ]
