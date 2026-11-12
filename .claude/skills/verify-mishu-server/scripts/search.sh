#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq
load_state
S=$(cd "$(dirname "$0")" && pwd)

tag=$(date +%s)
english="quokka$tag"
failures=0

check() {
  if [ "$2" = ok ]; then echo "PASS  $1"; else echo "FAIL  $1 ($3)"; failures=$((failures + 1)); fi
}

search() {
  "$S/call.sh" GET "/api/search?q=$(jq -rn --arg q "$1" '$q|@uri')" 2>/dev/null
}

settled() {
  local out
  for _ in $(seq 1 100); do
    out=$(search "$1")
    if jq -e '.indexing == false' >/dev/null <<<"$out"; then echo "$out"; return 0; fi
    sleep 0.2
  done
  echo "$out"
  return 1
}

expect() {
  local label=$1 filter=$2 json=$3
  if jq -e --arg a "${A:-}" --arg b "${B:-}" "$filter" >/dev/null <<<"$json"; then check "$label" ok; else check "$label" fail "$(jq -c . <<<"$json" | cut -c1-300)"; fi
}

talk() {
  local id
  id=$("$S/call.sh" POST /api/sessions "$(jq -nc --arg t "$1" '{agent:"fake",cwd:"/tmp",title:$t}')" 2>/dev/null | jq -r .id)
  "$S/call.sh" POST "/api/sessions/$id/prompt" "$(jq -nc --arg t "$2" '{text:$t}')" >/dev/null 2>&1
  "$S/wait-status.sh" "$id" idle >/dev/null
  echo "$id"
}

A=$(talk "search verify english" "remember the $english deploy")
B=$(talk "搜索验证" "修复登录页面的崩溃问题 $tag")

out=$(search "$english")
expect "an English marker finds only its session" '.groups | map(.sessionId) == [$a]' "$out"
expect "the English snippet marks the match with private-use characters" ".groups[0].hits | map(.snippet) | any(. == \"remember the \\ue000$english\\ue001 deploy\")" "$out"
expect "each hit names the event: kind, seq and anchor" '.groups[0].hits | all(.seq > 0 and (.anchor | test("^(user|assistant):")))' "$out"

out=$(search "登录页")
expect "a 3-character Chinese query (MATCH) finds the Chinese session" ".groups | map(.sessionId) | index(\$b) != null and index(\$a) == null" "$out"
expect "the 3-character snippet marks 登录页" ".groups[0].hits | map(.snippet) | any(. == \"修复\\ue000登录页\\ue001面的崩溃问题 $tag\")" "$out"

out=$(search "登录")
expect "a 2-character Chinese query (LIKE) finds the Chinese session" ".groups | map(.sessionId) | index(\$b) != null and index(\$a) == null" "$out"
expect "the 2-character snippet marks 登录" ".groups[0].hits | map(.snippet) | any(. == \"修复\\ue000登录\\ue001页面的崩溃问题 $tag\")" "$out"

out=$(search "搜索")
expect "a session title is searchable" '.groups | map(select(.sessionId == $b and .titleSnippet != null)) | length == 1' "$out"

"$S/restart.sh" >/dev/null
out=$(settled "$english") || true
expect "after a restart the English marker is still found" '.groups | map(.sessionId) == [$a]' "$out"
out=$(settled "登录") || true
expect "after a restart the 2-character Chinese query is still found" '.groups | map(.sessionId) | index($b) != null' "$out"

before=$(date +%s)
MISHU_VERIFY_RM="search.db search.db-wal search.db-shm" "$S/restart.sh" >/dev/null
born=$(stat -f %B "$MISHU_VERIFY_DATA/search.db")
[ "$born" -ge "$before" ] && check "search.db was recreated by the restart" ok || check "search.db was recreated by the restart" fail "born $born, restart began $before"
out=$(settled "$english") || true
expect "after search.db is deleted the English marker is rebuilt from the event files" '.groups | map(.sessionId) == [$a]' "$out"
out=$(settled "登录页") || true
expect "after search.db is deleted the Chinese session is rebuilt too" '.groups | map(.sessionId) | index($b) != null' "$out"

MISHU_VERIFY_RM="sessions/$B.json sessions/$B.events.jsonl" "$S/restart.sh" >/dev/null
out=$(settled "登录") || true
expect "a deleted session no longer appears in results" '.groups | map(.sessionId) | index($b) == null' "$out"
out=$(settled "$english") || true
expect "the other session is untouched by the deletion" '.groups | map(.sessionId) == [$a]' "$out"
sessions=$("$S/call.sh" GET /api/sessions 2>/dev/null)
expect "the deleted session is gone from the session list too" '.sessions | map(.id) | index($b) == null' "$sessions"

[ "$failures" = 0 ] || { echo "$failures check(s) failed" >&2; exit 1; }
echo "all search checks passed"
