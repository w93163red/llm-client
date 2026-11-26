#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq node
load_state

S=$SKILL_DIR/scripts
SUMMARY=$MISHU_VERIFY_EVID/markdown-summary.txt
FAILS=0
ok() { echo "PASS $*" | tee -a "$SUMMARY"; }
bad() { echo "FAIL $*" | tee -a "$SUMMARY"; FAILS=$((FAILS + 1)); }
check() { local what=$1; shift; if "$@" >/dev/null 2>&1; then ok "$what"; else bad "$what"; fi; }
api() { "$S/call.sh" "$@" 2>/dev/null; }
uri() { jq -rn --arg p "$1" '$p|@uri'; }
list_url() { echo "/api/sessions/$1/markdowns"; }
read_url() { echo "/api/sessions/$1/markdown?path=$(uri "$2")${3:+&known=$3}"; }
media_url() { echo "/api/sessions/$1/media?path=$(uri "$2")"; }
new_session() { api POST /api/sessions "$(jq -nc --arg cwd "$1" '{agent:"fake",cwd:$cwd,title:"markdown"}')" | jq -r .id; }
age() { touch -t "2021010100.$(printf '%02d' "$2")" "$1"; }
bytes() { wc -c <"$1" | tr -d ' '; }
sizes_match() {
  local line path size
  while read -r line; do
    path=${line% *}
    size=${line##* }
    [ "$(bytes "$ROOT/$path")" = "$size" ] || return 1
  done < <(jq -r '.files[] | "\(.path) \(.size)"' <<<"$1")
}
status_is() { local body; body=$(EXPECT=$1 api GET "$2") || return 1; ! grep -q "$SECRET" <<<"$body"; }
paths_of() { jq -c '[.files[].path]' <<<"$1"; }
names() { jq -nc '$ARGS.positional' --args "$@"; }

SECRET="SECRET-$(date +%s)-$$"
WORK=$(mktemp -d "$MISHU_VERIFY_SCRATCH/markdown.XXXXXX")
WORK=$(cd "$WORK" && pwd -P)
ROOT=$WORK/md
CAP=$WORK/cap
OUT=$WORK/secret
mkdir -p "$ROOT" "$CAP" "$OUT"

echo "== fixture: $ROOT"
printf '# Outside\n%s\n' "$SECRET" >"$OUT/outside.md"
printf '%s\n' "$SECRET" >"$OUT/outside.png"
mkdir -p "$ROOT/sub" "$ROOT/docs" "$ROOT/build" "$ROOT/img" "$ROOT/folder.md" "$ROOT/node_modules/pkg" "$ROOT/__pycache__" "$ROOT/d1/d2/d3/d4/d5/d6/d7"
printf 'ignored.md\nbuild/\n*.draft.md\n!keep.draft.md\n' >"$ROOT/.gitignore"
printf 'local.md\n' >"$ROOT/sub/.gitignore"
printf '# Old\n' >"$ROOT/old.md"
printf '# Upper\n' >"$ROOT/Upper.MD"
printf '# Shown\n' >"$ROOT/sub/shown.md"
printf '# Keep\n' >"$ROOT/keep.draft.md"
printf '# Root local\n' >"$ROOT/local.md"
printf '# Deep ok\n' >"$ROOT/d1/d2/d3/d4/d5/d6/ok.md"
printf '# Guide\n' >"$ROOT/docs/guide.MarkDown"
printf '# Notes v1\n\n![pic](img/pic.png)\n' >"$ROOT/notes.md"
printf '# Hidden by root rule\nNOT-LISTED\n' >"$ROOT/ignored.md"
printf '# Draft\n' >"$ROOT/a.draft.md"
printf '# Build\n' >"$ROOT/build/out.md"
printf '# Hidden by nested rule\n' >"$ROOT/sub/local.md"
printf '# Pkg\n' >"$ROOT/node_modules/pkg/readme.md"
printf '# Cache\n' >"$ROOT/__pycache__/x.md"
printf '# Too deep\n' >"$ROOT/d1/d2/d3/d4/d5/d6/d7/deep.md"
printf 'plain text\n' >"$ROOT/plain.txt"
printf '\\documentclass{article}\n' >"$ROOT/main.tex"
ln -s "$OUT/outside.md" "$ROOT/leak.md"
ln -s "$OUT/outside.png" "$ROOT/leak.png"
ln -s "$OUT" "$ROOT/linked"
node "$S/make-png.ts" 48 32 200 90 40 "$ROOT/img/pic.png"
printf '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><script>alert(1)</script></svg>\n' >"$ROOT/img/logo.svg"
n=0
for f in old.md Upper.MD sub/shown.md keep.draft.md local.md d1/d2/d3/d4/d5/d6/ok.md docs/guide.MarkDown notes.md; do n=$((n + 1)); age "$ROOT/$f" "$n"; done

SID=$(new_session "$ROOT")
check "the session folder is under the run's scratch dir, not a path of the user" test "${ROOT#"$MISHU_VERIFY_SCRATCH"/}" != "$ROOT"

echo "== 1. list"
LIST=$(api GET "$(list_url "$SID")")
check "list: only Markdown files, newest first, any case of the extension, and not what a symlink points at" \
  test "$(paths_of "$LIST")" = "$(names notes.md docs/guide.MarkDown d1/d2/d3/d4/d5/d6/ok.md local.md keep.draft.md sub/shown.md Upper.MD old.md)"
check "list: truncated is false for 8 files" test "$(jq -r .truncated <<<"$LIST")" = false
check "list: every size is the byte count of the file" sizes_match "$LIST"
check "list: the root .gitignore hides a file by name (ignored.md)" test "$(jq '[.files[].path|select(.=="ignored.md")]|length' <<<"$LIST")" = 0
check "list: a glob rule hides a.draft.md and its negation keeps keep.draft.md" test "$(jq -c '[.files[].path|select(endswith(".draft.md"))]' <<<"$LIST")" = '["keep.draft.md"]'
check "list: a folder rule hides build/out.md" test "$(jq '[.files[].path|select(startswith("build/"))]|length' <<<"$LIST")" = 0
check "list: a nested .gitignore hides sub/local.md but not local.md at the root" test "$(jq -c '[.files[].path|select(endswith("local.md"))]' <<<"$LIST")" = '["local.md"]'
check "list: node_modules and __pycache__ are skipped" test "$(jq '[.files[].path|select(startswith("node_modules/") or startswith("__pycache__/"))]|length' <<<"$LIST")" = 0
check "list: depth 6 is listed and depth 7 is not" test "$(jq -c '[.files[].path|select(startswith("d1/"))]' <<<"$LIST")" = '["d1/d2/d3/d4/d5/d6/ok.md"]'
check "list: a symlink to a file and a symlinked folder out are not listed" test "$(jq '[.files[].path|select(.=="leak.md" or startswith("linked/"))]|length' <<<"$LIST")" = 0

echo "== 2. an ignored file is still readable by name"
IGN=$(api GET "$(read_url "$SID" ignored.md)")
check "read: ignored.md answers 200 with its text" test "$(jq -r .text <<<"$IGN")" = "$(printf '# Hidden by root rule\nNOT-LISTED')"
check "read: sub/local.md (hidden by a nested rule) is readable by name" test "$(api GET "$(read_url "$SID" sub/local.md)" | jq -r .path)" = sub/local.md

echo "== 3. read"
DOC=$(api GET "$(read_url "$SID" notes.md)")
check "read: the text is the file's text" jq -e --rawfile t "$ROOT/notes.md" '.text==$t' <<<"$DOC"
check "read: the size is the byte count and the path is relative" jq -e --argjson n "$(bytes "$ROOT/notes.md")" '.size==$n and .path=="notes.md"' <<<"$DOC"
check "read: an absolute path inside the folder gives the same relative path" test "$(api GET "$(read_url "$SID" "$ROOT/docs/guide.MarkDown")" | jq -r .path)" = docs/guide.MarkDown
check "read: a dot segment that stays inside works (sub/../notes.md)" test "$(api GET "$(read_url "$SID" sub/../notes.md)" | jq -r .path)" = notes.md

echo "== 4. the known stamp and live change"
STAMP=$(jq -r '"\(.size):\(.mtimeMs)"' <<<"$DOC")
SAME=$(api GET "$(read_url "$SID" notes.md "$STAMP")")
check "known: the current stamp $STAMP returns text null and the same size" jq -e --argjson s "$(jq .size <<<"$DOC")" '.text==null and .size==$s' <<<"$SAME"
check "known: a stale stamp returns the text" jq -e --rawfile t "$ROOT/notes.md" '.text==$t' < <(api GET "$(read_url "$SID" notes.md 1:1)")
printf '# Notes v2\n\n![pic](img/pic.png)\n' >"$ROOT/notes.md"
age "$ROOT/notes.md" 20
check "live: the rewritten file has the same size, so only the mtime tells it apart" test "$(bytes "$ROOT/notes.md")" = "$(jq .size <<<"$DOC")"
CHANGED=$(api GET "$(read_url "$SID" notes.md "$STAMP")")
check "known: the old stamp now returns the new text" jq -e --rawfile t "$ROOT/notes.md" '.text==$t' <<<"$CHANGED"
check "known: the new stamp differs from the old one" test "$(jq -r '"\(.size):\(.mtimeMs)"' <<<"$CHANGED")" != "$STAMP"
printf '# Notes v3\n\nA third line that makes the file longer.\n' >"$ROOT/notes.md"
age "$ROOT/notes.md" 21
SECOND=$(api GET "$(read_url "$SID" notes.md)")
check "live: a second read sees the third version and its new size" jq -e --rawfile t "$ROOT/notes.md" --argjson n "$(bytes "$ROOT/notes.md")" '.text==$t and .size==$n' <<<"$SECOND"
touch -t 203001010000 "$ROOT/old.md"
check "live: the list puts the file touched last first, and notes.md has its new size" test "$(api GET "$(list_url "$SID")" | jq -r '[.files[0].path, (.files[]|select(.path=="notes.md")|.size)]|join(" ")')" = "old.md $(bytes "$ROOT/notes.md")"
printf '# Late\n' >"$ROOT/late.md"
check "live: a file created after the first list shows up in the next list" test "$(api GET "$(list_url "$SID")" | jq '[.files[].path|select(.=="late.md")]|length')" = 1

echo "== 5. a path outside the folder"
ENCODED_OUT=$(uri "$OUT/outside.md")
for attempt in '../secret/outside.md' 'sub/../../secret/outside.md' "$OUT/outside.md" leak.md linked/outside.md; do
  check "escape: $attempt is 403 and carries no bytes" status_is 403 "$(read_url "$SID" "$attempt")"
done
check "escape: %2e%2e/ is 403 and carries no bytes" status_is 403 "/api/sessions/$SID/markdown?path=%2e%2e/secret/outside.md"
check "escape: %2e%2e%2f is 403 and carries no bytes" status_is 403 "/api/sessions/$SID/markdown?path=%2e%2e%2fsecret%2foutside.md"
check "escape: an absolute path given percent-encoded is 403 and carries no bytes" status_is 403 "/api/sessions/$SID/markdown?path=$ENCODED_OUT"
check "escape: a known stamp does not turn a refusal into an answer" status_is 403 "$(read_url "$SID" ../secret/outside.md 1:1)"

echo "== 6. what is not previewed"
printf 'a\0b\n# not text\n' >"$ROOT/bin.md"
head -c 2097153 /dev/zero | tr '\0' 'a' >"$ROOT/over.md"
head -c 2097152 /dev/zero | tr '\0' 'a' >"$ROOT/exact.md"
check "refuse: a .txt file is 400" status_is 400 "$(read_url "$SID" plain.txt)"
check "refuse: a .tex file is 400" status_is 400 "$(read_url "$SID" main.tex)"
check "refuse: a file with a NUL byte is 400" status_is 400 "$(read_url "$SID" bin.md)"
check "refuse: a file of 2 MiB plus one byte is 400" status_is 400 "$(read_url "$SID" over.md)"
check "read: a file of exactly 2 MiB is read" test "$(api GET "$(read_url "$SID" exact.md)" | jq -r .size)" = 2097152
check "refuse: a folder named like a Markdown file is 400" status_is 400 "$(read_url "$SID" folder.md)"
check "refuse: a missing .md file is 404" status_is 404 "$(read_url "$SID" missing.md)"
check "refuse: a request with no path is 400" status_is 400 "/api/sessions/$SID/markdown"
check "refuse: an unknown session is 404 on the list" status_is 404 "$(list_url no-such-session)"
check "refuse: an unknown session is 404 on a read" status_is 404 "$(read_url no-such-session notes.md)"
check "refuse: an unknown session is 404 on media" status_is 404 "$(media_url no-such-session img/pic.png)"

echo "== 7. media"
PNG_HEADERS=$MISHU_VERIFY_EVID/media-png.headers.txt
curl -sS -D "$PNG_HEADERS" -o "$WORK/pic.back" "$MISHU_VERIFY_URL$(media_url "$SID" img/pic.png)"
check "media: the png comes back byte for byte" cmp -s "$ROOT/img/pic.png" "$WORK/pic.back"
check "media: 200 with content-type image/png" grep -qi '^content-type: image/png' "$PNG_HEADERS"
check "media: x-content-type-options is nosniff" grep -qi '^x-content-type-options: nosniff' "$PNG_HEADERS"
check "media: a png carries a sandbox content-security-policy" grep -qi '^content-security-policy: sandbox;' "$PNG_HEADERS"
SVG_HEADERS=$MISHU_VERIFY_EVID/media-svg.headers.txt
curl -sS -D "$SVG_HEADERS" -o /dev/null "$MISHU_VERIFY_URL$(media_url "$SID" img/logo.svg)"
check "media: the svg is image/svg+xml under a sandbox policy" bash -c "grep -qi '^content-type: image/svg+xml' '$SVG_HEADERS' && grep -qi '^content-security-policy: sandbox;' '$SVG_HEADERS'"
check "media: an absolute path inside the folder works" test "$(curl -sS -o /dev/null -w '%{http_code}' "$MISHU_VERIFY_URL$(media_url "$SID" "$ROOT/img/pic.png")")" = 200
for attempt in '../secret/outside.png' "$OUT/outside.png" leak.png linked/outside.png; do
  check "media escape: $attempt is 403 and carries no bytes" status_is 403 "$(media_url "$SID" "$attempt")"
done
check "media escape: %2e%2e/ is 403 and carries no bytes" status_is 403 "/api/sessions/$SID/media?path=%2e%2e/secret/outside.png"
check "media: a .md file is 400" status_is 400 "$(media_url "$SID" notes.md)"
check "media: a .txt file is 400" status_is 400 "$(media_url "$SID" plain.txt)"
check "media: a missing png is 404" status_is 404 "$(media_url "$SID" img/missing.png)"

echo "== 8. the cap of 300"
for i in $(seq 1 305); do printf '# File %s\n' "$i" >"$CAP/$(printf 'f%03d' "$i").md"; done
for i in 1 2 3 4 5; do age "$CAP/$(printf 'f%03d' "$i").md" "$i"; done
CAP_SID=$(new_session "$CAP")
CAP_LIST=$(api GET "$(list_url "$CAP_SID")")
check "cap: 305 files give 300 and truncated true" jq -e '(.files|length)==300 and .truncated==true' <<<"$CAP_LIST"
check "cap: the 5 oldest are the ones left out" jq -e '[.files[].path|select(test("^f00[1-5]\\.md$"))]|length==0' <<<"$CAP_LIST"
find "$CAP" -name 'f00[1-5].md' -delete
check "cap: exactly 300 files give 300 and truncated false" jq -e '(.files|length)==300 and .truncated==false' < <(api GET "$(list_url "$CAP_SID")")

api DELETE "/api/sessions/$SID" >/dev/null
api DELETE "/api/sessions/$CAP_SID" >/dev/null

echo "== result: $FAILS failed"
echo "evidence: $MISHU_VERIFY_EVID"
[ "$FAILS" = 0 ]
