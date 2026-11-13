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
check "apt installed the .deb into a clean debian:bookworm image" grep -q 'Setting up mishu' "$EVID/image-build.log"
(cd "$REPO" && node scripts/package/bundle.ts packages/acp-fake-agent/src/main.ts "$SCRATCH/fake-agent.mjs")

inside() { docker run --rm --platform "$PLATFORM" --name "mishu-headless-inspect-$ARCH" "$@"; }
inside "$IMAGE" dpkg -L mishu >"$EVID/dpkg-L.txt"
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
  -v "$SCRATCH/fake-agent.mjs:/work/fake-agent.mjs:ro" \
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

HEADLESS_PASSWORD=$PASSWORD node "$S/headless-browser.ts" "$URL" "$EVID/browser" >"$EVID/browser.log" 2>&1
browser_status=$?
sed 's/^/browser: /' "$EVID/browser.log" | tee -a "$SUMMARY"
[ "$browser_status" = 0 ] && ok "a headless Chrome on the host signed in through the published port, in light and dark" || bad "the Chrome drive failed (see $EVID/browser.log)"

docker logs "$SERVER" >"$EVID/server.log" 2>&1
check "the container is still running and the server logged no stack trace" bash -c "docker ps -q --filter name=$SERVER | grep -q . && ! grep -q 'at .*node:internal' '$EVID/server.log'"
echo "$FAILS check(s) failed" | tee -a "$SUMMARY"
[ "$FAILS" = 0 ]
