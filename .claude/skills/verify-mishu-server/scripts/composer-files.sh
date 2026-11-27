#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq node shasum git
load_state
[ "${MISHU_FAKE_COMMANDS:-}" = 1 ] || { echo "launch with MISHU_FAKE_COMMANDS=1 so the fake agent announces commands" >&2; exit 2; }

S=$SKILL_DIR/scripts
init_checks "$MISHU_VERIFY_EVID/composer-files-summary.txt"
FIX=$MISHU_VERIFY_SCRATCH/fixtures
REPO_DIR=$MISHU_VERIFY_SCRATCH/repo
PLAIN=$(mktemp -d "${TMPDIR:-/tmp}/mishu-plain.XXXXXX")
trap 'rm -rf "$PLAIN"' EXIT
CAP=26214400
pdf_prompt() { jq -nc --arg t "$1" --arg i "$2" --arg n "$3" '{text:$t,files:[{id:$i,name:$n}]}'; }
fails_with() { jq -e --arg f "$2" '.error.code=="bad-request" and (.error.message | contains($f))' <<<"$1"; }

mkdir -p "$FIX" "$PLAIN/sub" "$PLAIN/node_modules" "$PLAIN/.hidden"
make_secret_pdf "$FIX/secret.pdf"
node "$S/make-pdf.ts" "$FIX/small.pdf" "small pdf $RANDOM"
node "$S/make-png.ts" 8 8 1 2 3 "$FIX/a.png"
printf 'plain text that is not a pdf' >"$FIX/text.bin"
{ printf '%%PDF-'; head -c $((CAP - 6)) /dev/zero; } >"$FIX/under.pdf"
{ printf '%%PDF-'; head -c $((CAP - 4)) /dev/zero; } >"$FIX/over.pdf"
touch "$PLAIN/a.txt" "$PLAIN/sub/b.txt" "$PLAIN/node_modules/skip.js" "$PLAIN/.hidden/x"
make_mention_repo "$REPO_DIR"
ln -s /etc/hosts "$REPO_DIR/linkfile"
ln -s /etc "$REPO_DIR/linkdir"
mkdir "$REPO_DIR/dir"
SIZE=$(wc -c <"$FIX/secret.pdf" | tr -d ' ')
SHA=$(sha "$FIX/secret.pdf")

echo "== 1. PDF upload and fetch"
REF=$("$S/upload.sh" "$FIX/secret.pdf" application/pdf 2>/dev/null)
check "pdf upload: the answer is {id, mimeType, bytes} and the id is the sha256" test "$(jq -c . <<<"$REF")" = "{\"id\":\"$SHA\",\"mimeType\":\"application/pdf\",\"bytes\":$SIZE}"
"$S/upload.sh" "$FIX/secret.pdf" application/pdf >/dev/null 2>&1
check "pdf upload: the same bytes twice are one file under <data>/attachments/<sha>.pdf" test "$(find "$MISHU_VERIFY_DATA/attachments" -name '*.pdf' | wc -l | tr -d ' ')" = 1 -a -f "$MISHU_VERIFY_DATA/attachments/$SHA.pdf"
check "pdf upload: a different small PDF is a second file" test "$(jq -r .id <<<"$("$S/upload.sh" "$FIX/small.pdf" application/pdf 2>/dev/null)")" = "$(sha "$FIX/small.pdf")" -a "$(find "$MISHU_VERIFY_DATA/attachments" -name '*.pdf' | wc -l | tr -d ' ')" = 2
check "pdf upload: the stored file is the uploaded bytes" cmp -s "$FIX/secret.pdf" "$MISHU_VERIFY_DATA/attachments/$SHA.pdf"
curl -sS -D "$MISHU_VERIFY_EVID/get-secret.headers.txt" -o "$FIX/secret.back" "$MISHU_VERIFY_URL/api/attachments/$SHA"
check "pdf fetch: GET answers application/pdf" grep -qi '^content-type: application/pdf' "$MISHU_VERIFY_EVID/get-secret.headers.txt"
check "pdf fetch: GET returns bytes with the same sha256" test "$(sha "$FIX/secret.back")" = "$SHA"

echo "== 2. PDF sniff"
check "pdf sniff: PNG bytes declared as pdf are 400" fails_with "$(EXPECT=400 "$S/upload.sh" "$FIX/a.png" application/pdf 2>/dev/null)" 'the bytes are image/png, not application/pdf'
check "pdf sniff: text bytes declared as pdf are 400" fails_with "$(EXPECT=400 "$S/upload.sh" "$FIX/text.bin" application/pdf 2>/dev/null)" 'not application/pdf'
check "pdf sniff: an empty body is 400" fails_with "$(EXPECT=400 "$S/upload.sh" /dev/null application/pdf 2>/dev/null)" 'the file is empty'
check "pdf sniff: a PDF declared as image/png is 400" fails_with "$(EXPECT=400 "$S/upload.sh" "$FIX/secret.pdf" image/png 2>/dev/null)" 'the bytes are application/pdf, not image/png'

echo "== 3. PDF cap (25 MiB)"
check "pdf cap: a body one byte over 25 MiB is 400" fails_with "$(EXPECT=400 "$S/upload.sh" "$FIX/over.pdf" application/pdf 2>/dev/null)" "larger than $CAP bytes"
check "pdf cap: a body one byte under 25 MiB is stored" test "$(jq -r .bytes <<<"$("$S/upload.sh" "$FIX/under.pdf" application/pdf 2>/dev/null)")" = $((CAP - 1))
rm -f "$FIX/over.pdf" "$FIX/under.pdf"

echo "== 4. send with a PDF"
ONE=$(new_session fake "$REPO_DIR" pdf-one)
send_prompt "$ONE" "$(pdf_prompt 'here is the paper' "$SHA" paper.pdf)"
"$S/wait-status.sh" "$ONE" idle 15 >/dev/null
events "$ONE" pdf-send >"$MISHU_VERIFY_EVID/pdf-send.jsonl"
check "pdf send: the agent opened the stored file (name, bytes, sha256)" test "$(jq -r 'select(.kind=="assistant") | .text' "$MISHU_VERIFY_EVID/pdf-send.jsonl")" = "link paper.pdf $SIZE bytes sha256 $SHA"
check "pdf send: the user event has files[0] with the name and the id" jq -e --arg id "$SHA" 'select(.kind=="user") | .files[0] | .name=="paper.pdf" and .id==$id and .mimeType=="application/pdf"' "$MISHU_VERIFY_EVID/pdf-send.jsonl"
PDF_BYTES=$(head -c 24 "$FIX/secret.pdf" | base64 | cut -c1-16)
check "pdf send: the SSE frames hold no PDF bytes" test "$(grep -c -e '%PDF' -e "$PDF_BYTES" "$MISHU_VERIFY_EVID/sse-pdf-send.txt")" = 0
check "pdf send: the event log file holds no PDF bytes" test "$(grep -c -e '%PDF' -e "$PDF_BYTES" "$MISHU_VERIFY_DATA/sessions/$ONE.events.jsonl")" = 0
UNSTORED=$(printf 'e%.0s' $(seq 1 64))
check "pdf send: a file id the server never stored is 400" fails_with "$(EXPECT=400 api POST "/api/sessions/$ONE/prompt" "$(pdf_prompt x "$UNSTORED" x.pdf)")" "$UNSTORED"
TWO=$(new_session fake "$REPO_DIR" pdf-two)
send_prompt "$TWO" "$(pdf_prompt 'the same paper again' "$SHA" paper.pdf)"
"$S/wait-status.sh" "$TWO" idle 15 >/dev/null

echo "== 5. replay and delete"
"$S/restart.sh" >/dev/null
load_state
send_prompt "$ONE" '{"text":"pong"}'
"$S/wait-status.sh" "$ONE" idle 15 >/dev/null
events "$ONE" pdf-restart-1 >"$MISHU_VERIFY_EVID/pdf-restart-1.jsonl"
check "pdf replay: after restart and load one user event carries the file" test "$(user_events <"$MISHU_VERIFY_EVID/pdf-restart-1.jsonl" | jq -c 'select((.files // []) | length > 0) | .files[0].name' | wc -l | tr -d ' ')" = 1
check "pdf replay: the load added no user event of its own (2 prompts, 2 user events)" test "$(user_events <"$MISHU_VERIFY_EVID/pdf-restart-1.jsonl" | wc -l | tr -d ' ')" = 2
"$S/restart.sh" >/dev/null
load_state
send_prompt "$ONE" '{"text":"pong"}'
"$S/wait-status.sh" "$ONE" idle 15 >/dev/null
events "$ONE" pdf-restart-2 >"$MISHU_VERIFY_EVID/pdf-restart-2.jsonl"
check "pdf replay: after a second restart the file-bearing user event is the same, once" test "$(user_events <"$MISHU_VERIFY_EVID/pdf-restart-1.jsonl" | jq -c 'select((.files // []) | length > 0)')" = "$(user_events <"$MISHU_VERIFY_EVID/pdf-restart-2.jsonl" | jq -c 'select((.files // []) | length > 0)')"
check "pdf replay: a second restart repeated no user event (3 prompts, 3 user events)" test "$(user_events <"$MISHU_VERIFY_EVID/pdf-restart-2.jsonl" | wc -l | tr -d ' ')" = 3
api DELETE "/api/sessions/$ONE" >/dev/null
check "pdf delete: a PDF another session still uses survives deleting one" test "$(stored "$SHA")" = 1
api DELETE "/api/sessions/$TWO" >/dev/null
check "pdf delete: the last session using the PDF takes the file with it" test "$(stored "$SHA")" = 0

echo "== 6. the file list"
LIST=$(api GET "/api/files?cwd=$REPO_DIR")
check "files: tracked and untracked files are listed, the ignored ones are not" test "$(jq -r '.files | sort | join(",")' <<<"$LIST")" = ".gitignore,docs/environment-notes.md,mention.txt,notes.txt,src/a.txt" -a "$(jq -r .truncated <<<"$LIST")" = false
check "files: a symlink that points outside the folder is not offered" test "$(jq -r '[.files[] | select(startswith("link"))] | length' <<<"$LIST")" = 0
check "files: q=ment ranks mention.txt first among several matches" test "$(api GET "/api/files?cwd=$REPO_DIR&q=ment" | jq -c '[.files[0], (.files | length > 1)]')" = '["mention.txt",true]'
check "files: limit=1 returns one file and truncated true" test "$(api GET "/api/files?cwd=$REPO_DIR&limit=1" | jq -c '[(.files | length), .truncated]')" = '[1,true]'
check "files: a folder that is not a git repo lists through the fallback walk" test "$(api GET "/api/files?cwd=$PLAIN" | jq -r '.files | sort | join(",")')" = "a.txt,sub/b.txt"
check "files: a relative cwd is 400" fails_with "$(EXPECT=400 api GET '/api/files?cwd=repo')" 'absolute'
check "files: no cwd is 400" fails_with "$(EXPECT=400 api GET '/api/files')" 'absolute'
check "files: a folder that does not exist is 404" test "$(EXPECT=404 api GET "/api/files?cwd=$REPO_DIR/none" | jq -r .error.code)" = not-found
for header in 'X-Forwarded-For: 203.0.113.9' 'Origin: http://evil.example' 'Host: evil.example'; do
  want=$(curl -s -o /dev/null -w '%{http_code}' -H "$header" "$MISHU_VERIFY_URL/api/folders?path=$REPO_DIR")
  check "files auth: with '$header' /api/files answers like /api/folders ($want)" test "$(curl -s -o /dev/null -w '%{http_code}' -H "$header" "$MISHU_VERIFY_URL/api/files?cwd=$REPO_DIR")" = "$want" -a "$want" = 403
done

echo "== 7. send with a mention"
MENT=$(new_session fake "$REPO_DIR" mention)
send_prompt "$MENT" '{"text":"what is in @mention.txt","mentions":["mention.txt"]}'
"$S/wait-status.sh" "$MENT" idle 15 >/dev/null
events "$MENT" mention-send >"$MISHU_VERIFY_EVID/mention-send.jsonl"
check "mention send: the agent read the file and printed its first line" jq -e 'select(.kind=="assistant") | .text | contains("first line: Mishu mention fixture")' "$MISHU_VERIFY_EVID/mention-send.jsonl"
check "mention send: the user event keeps @mention.txt in the text and has mentions [mention.txt]" jq -e 'select(.kind=="user") | .text=="what is in @mention.txt" and .mentions==["mention.txt"]' "$MISHU_VERIFY_EVID/mention-send.jsonl"

echo "== 8. a mention that escapes the folder is refused before any event is written"
BEFORE=$(wc -l <"$MISHU_VERIFY_DATA/sessions/$MENT.events.jsonl" | tr -d ' ')
for row in '../x|leaves the session folder' '/etc/hosts|is an absolute path' 'a/../../x|leaves the session folder' 'linkfile|resolves outside the session folder' 'linkdir/hosts|resolves outside the session folder' 'missing.txt|does not exist' 'dir|is not a regular file'; do
  mention=${row%%|*}
  check "mention refused: $mention is 400 ('${row#*|}')" fails_with "$(EXPECT=400 api POST "/api/sessions/$MENT/prompt" "$(jq -nc --arg m "$mention" '{text:("see @" + $m),mentions:[$m]}')")" "${row#*|}"
done
check "mention refused: no event was written for any of them" test "$(wc -l <"$MISHU_VERIFY_DATA/sessions/$MENT.events.jsonl" | tr -d ' ')" = "$BEFORE"
check "mention refused: the session is still idle and takes the next prompt" "$S/wait-status.sh" "$MENT" idle 5

echo "== 9. agent commands"
CMD=$(new_session fake "$REPO_DIR" commands)
events "$CMD" commands-new | jq -c 'select(.kind=="commands") | .commands' >"$MISHU_VERIFY_EVID/commands-new.json"
check "commands: right after session/new the log has review (hint 'what to review'), init and compact" test "$(jq -c '[.[] | .name, .hint]' "$MISHU_VERIFY_EVID/commands-new.json")" = '["review","what to review","init",null,"compact",null]'
check "commands: GET /api/agents/fake/commands returns the same three" test "$(api GET /api/agents/fake/commands | jq -c .commands)" = "$(jq -c . "$MISHU_VERIFY_EVID/commands-new.json")"
send_prompt "$CMD" '{"text":"refresh commands"}'
"$S/wait-status.sh" "$CMD" idle 15 >/dev/null
check "commands: refresh commands makes the latest list ship and status" test "$(events "$CMD" commands-refreshed | jq -c 'select(.kind=="commands") | [.commands[].name]' | tail -1)" = '["ship","status"]'
check "commands: the route follows the latest list" test "$(api GET /api/agents/fake/commands | jq -c '[.commands[].name]')" = '["ship","status"]'
"$S/restart.sh" >/dev/null
load_state
check "commands: after a restart the route still answers the latest list" test "$(api GET /api/agents/fake/commands | jq -c '[.commands[].name]')" = '["ship","status"]'
send_prompt "$CMD" '{"text":"pong"}'
"$S/wait-status.sh" "$CMD" idle 15 >/dev/null
check "commands: after session/load the route still answers the latest list" test "$(api GET /api/agents/fake/commands | jq -c '[.commands[].name]')" = '["ship","status"]'
check "commands: an unknown agent is 404" test "$(EXPECT=404 api GET /api/agents/nope/commands | jq -r .error.code)" = not-found
MISHU_VERIFY_UNSET=MISHU_FAKE_COMMANDS "$S/restart.sh" >/dev/null
load_state
PLAIN_ID=$(new_session fake "$REPO_DIR" no-commands)
send_prompt "$PLAIN_ID" '{"text":"pong"}'
"$S/wait-status.sh" "$PLAIN_ID" idle 15 >/dev/null
check "commands: a server whose agent has no commands (MISHU_FAKE_COMMANDS unset) writes no commands event" test "$(events "$PLAIN_ID" commands-none | jq -c 'select(.kind=="commands")' | wc -l | tr -d ' ')" = 0
"$S/restart.sh" >/dev/null
load_state
BACK=$(new_session fake "$REPO_DIR" commands-back)
check "commands: with the variable set again the next session gets its commands event" test "$(events "$BACK" commands-back | jq -c 'select(.kind=="commands")' | wc -l | tr -d ' ')" = 1

echo "== result: $FAILS failed"
echo "evidence: $MISHU_VERIFY_EVID"
[ "$FAILS" = 0 ]
