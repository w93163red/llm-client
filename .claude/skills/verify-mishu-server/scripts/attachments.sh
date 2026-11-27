#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq node shasum
load_state

S=$SKILL_DIR/scripts
FIX=$MISHU_VERIFY_SCRATCH/fixtures
SUMMARY=$MISHU_VERIFY_EVID/attachments-summary.txt
FAILS=0
ok() { echo "PASS $*" | tee -a "$SUMMARY"; }
bad() { echo "FAIL $*" | tee -a "$SUMMARY"; FAILS=$((FAILS + 1)); }
check() { local what=$1; shift; if "$@"; then ok "$what"; else bad "$what"; fi; }
api() { "$S/call.sh" "$@" 2>/dev/null; }
events() { "$S/sse.sh" "$1" "$2" 2 >/dev/null; grep '^data: {"seq"' "$MISHU_VERIFY_EVID/sse-$2.txt" | sed 's/^data: //'; }
sha() { shasum -a 256 "$1" | cut -d' ' -f1; }
stored() { find "$MISHU_VERIFY_DATA/attachments" -name "$1.*" 2>/dev/null | wc -l | tr -d ' '; }
new_session() { api POST /api/sessions '{"agent":"fake","cwd":"/tmp","title":"attachments"}' | jq -r .id; }
send() { api POST "/api/sessions/$1/prompt" "$(jq -nc --arg t "$2" --argjson i "$3" '{text:$t,images:$i}')" >/dev/null; }
tint=$(( ($(date +%s) % 150) + 50 ))

mkdir -p "$FIX"
node "$S/make-png.ts" 96 64 "$tint" 120 200 "$FIX/a.png"
node "$S/make-png.ts" 80 80 200 "$tint" 90 "$FIX/b.png"
node "$S/make-png.ts" 40 40 10 20 "$tint" "$FIX/orphan.png"
node "$S/make-png.ts" 30 30 70 "$tint" 20 "$FIX/fresh.png"
printf 'not an image at all' >"$FIX/fake.png"
head -c 4300000 /dev/zero >"$FIX/huge.bin"
{ cat "$FIX/a.png"; head -c 4300000 /dev/zero; } >"$FIX/huge.png"
SIZE_A=$(wc -c <"$FIX/a.png" | tr -d ' ')
SHA_A=$(sha "$FIX/a.png")
SHA_B=$(sha "$FIX/b.png")

echo "== 1. upload and fetch"
REF=$("$S/upload.sh" "$FIX/a.png" image/png 2>/dev/null)
check "upload: the id is the sha256 of the bytes" test "$(jq -r .id <<<"$REF")" = "$SHA_A"
check "upload: the reference holds the mime type and byte count, no data" test "$(jq -c . <<<"$REF")" = "{\"id\":\"$SHA_A\",\"mimeType\":\"image/png\",\"bytes\":$SIZE_A}"
check "upload: the file is in the data dir under its hash" test -f "$MISHU_VERIFY_DATA/attachments/$SHA_A.png"
curl -sS -D "$MISHU_VERIFY_EVID/get-a.headers.txt" -o "$FIX/a.back" "$MISHU_VERIFY_URL/api/attachments/$SHA_A"
check "fetch: GET returns the identical bytes" cmp -s "$FIX/a.png" "$FIX/a.back"
check "fetch: the content type is image/png" grep -qi '^content-type: image/png' "$MISHU_VERIFY_EVID/get-a.headers.txt"
check "fetch: an unknown id is 404" test "$(EXPECT=404 api GET "/api/attachments/$(printf '0%.0s' $(seq 1 64))" | jq -r .error.code)" = not-found

echo "== 2. what an upload may not be"
check "refuse: a type outside the accepted table" test "$(EXPECT=400 "$S/upload.sh" "$FIX/a.png" image/svg+xml 2>/dev/null | jq -r .error.message)" = "image/svg+xml is not a type Mishu accepts (png, jpeg, gif, webp, pdf)"
check "refuse: bytes that are not the declared type" test "$(EXPECT=400 "$S/upload.sh" "$FIX/fake.png" image/png 2>/dev/null | jq -r .error.message)" = "the bytes are not a type Mishu accepts, not image/png"
check "refuse: an image over its own 4 MiB cap" test "$(EXPECT=400 "$S/upload.sh" "$FIX/huge.png" image/png 2>/dev/null | jq -r .error.message)" = "a png is larger than 4194304 bytes"
node -e "process.stdout.write(JSON.stringify({text:'x'.repeat(1024*1024+1)}))" >"$FIX/big.json"
check "refuse: a prompt body over 1 MiB is still refused" test "$(curl -sS -X POST -H 'content-type: application/json' --data-binary "@$FIX/big.json" "$MISHU_VERIFY_URL/api/sessions/none/prompt" | jq -r .error.message)" = "request body is larger than 1048576 bytes"
check "refuse: an empty prompt" test "$(EXPECT=400 api POST /api/sessions/none/prompt '{"text":" ","images":[]}' | jq -r .error.message)" = "a prompt needs text, an image or a file"

echo "== 3. send: the agent sees the exact bytes and the log keeps a reference only"
ONE=$(new_session)
send "$ONE" "look at this" "[\"$SHA_A\"]"
"$S/wait-status.sh" "$ONE" idle 15 >/dev/null
events "$ONE" send >"$MISHU_VERIFY_EVID/send.jsonl"
check "send: the agent reports mime, byte count and sha256" test "$(jq -r 'select(.kind=="assistant") | .text' "$MISHU_VERIFY_EVID/send.jsonl")" = "saw 1 image: image/png $SIZE_A bytes sha256 $SHA_A"
check "send: the user event carries the reference" test "$(jq -c 'select(.kind=="user") | .images' "$MISHU_VERIFY_EVID/send.jsonl")" = "[{\"id\":\"$SHA_A\",\"mimeType\":\"image/png\",\"bytes\":$SIZE_A}]"
check "send: no base64 and no data: URL in the SSE frames" test "$(grep -c -e 'data:image' -e "$(base64 <"$FIX/a.png" | tr -d '\n' | cut -c1-60)" "$MISHU_VERIFY_EVID/sse-send.txt")" = 0
check "send: no base64 and no data: URL in the event log file" test "$(grep -c -e 'data:image' -e "$(base64 <"$FIX/a.png" | tr -d '\n' | cut -c1-60)" "$MISHU_VERIFY_DATA/sessions/$ONE.events.jsonl")" = 0
UNSTORED=$(printf 'f%.0s' $(seq 1 64))
check "send: an image id the server never stored is refused" test "$(EXPECT=400 api POST "/api/sessions/$ONE/prompt" "$(jq -nc --arg u "$UNSTORED" '{text:"x",images:[$u]}')" | jq -r .error.message)" = "no stored image $UNSTORED"

echo "== 4. an agent that rejects the image"
TWO=$(new_session)
send "$TWO" "rejectimages please" "[\"$SHA_A\"]"
"$S/wait-status.sh" "$TWO" failed 15 >/dev/null
events "$TWO" reject >"$MISHU_VERIFY_EVID/reject.jsonl"
check "reject: the turn ends failed with the agent's reason" test "$(jq -r 'select(.kind=="error") | .message' "$MISHU_VERIFY_EVID/reject.jsonl")" = "Invalid request: The current model does not support image input"
check "reject: the idle status says failed" test "$(jq -r 'select(.kind=="status" and .status.state=="idle") | .status.stopReason' "$MISHU_VERIFY_EVID/reject.jsonl")" = failed
send "$TWO" pong "[]"
check "reject: the session takes the next prompt" "$S/wait-status.sh" "$TWO" idle 15

echo "== 5. reload: restart, load, and the transcript is the same with no data: URL"
"$S/restart.sh" >/dev/null
load_state
send "$ONE" "pong" "[]"
"$S/wait-status.sh" "$ONE" idle 15 >/dev/null
events "$ONE" reload >"$MISHU_VERIFY_EVID/reload.jsonl"
check "reload: one user event still carries the image reference" test "$(jq -c 'select(.kind=="user" and (.images | length) > 0) | .images[0].id' "$MISHU_VERIFY_EVID/reload.jsonl" | wc -l | tr -d ' ')" = 1
check "reload: the replay added no data: URL to the event log" test "$(grep -c 'data:image' "$MISHU_VERIFY_DATA/sessions/$ONE.events.jsonl")" = 0
check "reload: the file is still served" test "$(curl -sS -o /dev/null -w '%{http_code}' "$MISHU_VERIFY_URL/api/attachments/$SHA_A")" = 200

echo "== 6. delete"
THREE=$(new_session)
"$S/upload.sh" "$FIX/b.png" image/png >/dev/null 2>&1
send "$THREE" "same image" "[\"$SHA_A\",\"$SHA_B\"]"
"$S/wait-status.sh" "$THREE" idle 15 >/dev/null
check "delete: both files are stored" test "$(stored "$SHA_A")$(stored "$SHA_B")" = 11
RUNNING=$(new_session)
api POST "/api/sessions/$RUNNING/prompt" '{"text":"slow"}' >/dev/null
check "delete: a running session is refused with 409" test "$(EXPECT=409 api DELETE "/api/sessions/$RUNNING" | jq -r .error.message)" = "stop the session before deleting it"
api POST "/api/sessions/$RUNNING/cancel" >/dev/null
check "delete: DELETE answers ok for an idle session" test "$(api DELETE "/api/sessions/$THREE" | jq -r .ok)" = true
check "delete: the image only that session used is gone" test "$(stored "$SHA_B")" = 0
check "delete: the image another session still uses stays" test "$(stored "$SHA_A")" = 1
check "delete: the session files are gone" test ! -e "$MISHU_VERIFY_DATA/sessions/$THREE.json" -a ! -e "$MISHU_VERIFY_DATA/sessions/$THREE.events.jsonl"
check "delete: it is not in the list" test "$(curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq -r --arg id "$THREE" '[.sessions[] | select(.id==$id)] | length')" = 0
check "delete: deleting it again is 404" test "$(EXPECT=404 api DELETE "/api/sessions/$THREE" | jq -r .error.code)" = not-found
api DELETE "/api/sessions/$ONE" >/dev/null
api DELETE "/api/sessions/$TWO" >/dev/null
check "delete: the last session using the image takes it with it" test "$(stored "$SHA_A")" = 0

echo "== 7. sweep at startup"
"$S/upload.sh" "$FIX/orphan.png" image/png >/dev/null 2>&1
"$S/upload.sh" "$FIX/fresh.png" image/png >/dev/null 2>&1
SHA_O=$(sha "$FIX/orphan.png")
SHA_F=$(sha "$FIX/fresh.png")
touch -t "$(date -v-3H +%Y%m%d%H%M)" "$MISHU_VERIFY_DATA/attachments/$SHA_O.png"
"$S/restart.sh" >/dev/null
load_state
check "sweep: an unreferenced image older than the grace period is removed" test "$(stored "$SHA_O")" = 0
check "sweep: a fresh upload no session uses yet is kept" test "$(stored "$SHA_F")" = 1
"$S/restart.sh" >/dev/null
load_state
check "sweep: a second startup changes nothing" test "$(stored "$SHA_O")$(stored "$SHA_F")" = 01

echo "== result: $FAILS failed"
echo "evidence: $MISHU_VERIFY_EVID"
[ "$FAILS" = 0 ]
