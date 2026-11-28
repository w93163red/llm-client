#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq shasum
load_state

S=$SKILL_DIR/scripts
init_checks "$MISHU_VERIFY_EVID/import-summary.txt"
EVID=$MISHU_VERIFY_EVID
AGENT_DIR=$MISHU_VERIFY_DATA/fake-agent

post_raw() {
  local code
  code=$(curl -sS -X "$1" -o "$EVID/$4.json" -w '%{http_code}' -H 'content-type: application/json' --data "$3" "$MISHU_VERIFY_URL$2")
  echo "$code" >"$EVID/$4.status.txt"
  echo "$code"
}
get_raw() {
  local code
  code=$(curl -sS -o "$EVID/$2.json" -w '%{http_code}' "$MISHU_VERIFY_URL$1")
  echo "$code" >"$EVID/$2.status.txt"
  echo "$code"
}
log_events() {
  "$S/sse.sh" "$1" "$2" 1 >/dev/null
  rg '^data: \{"seq"' "$EVID/sse-$2.txt" | sed 's/^data: //' >"$EVID/events-$2.jsonl"
}
sessions_of() { curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq -c --arg a "$1" '[.sessions[] | select(.agentSessionId == $a)]'; }
count_of() { sessions_of "$1" | jq 'length'; }
id_of() { sessions_of "$1" | jq -r '.[0].id'; }
user_texts() { jq -c -s '[.[] | select(.kind == "user") | .text]' <"$EVID/events-$1.jsonl"; }
user_count() { jq -s '[.[] | select(.kind == "user")] | length' <"$EVID/events-$1.jsonl"; }
last_reply() { jq -rs '[.[] | select(.kind == "assistant")] | last | .text // ""' <"$EVID/events-$1.jsonl"; }
reason_of() { jq -r '.error.message' <"$EVID/$1.json"; }
say() { send_prompt "$1" "$(jq -nc --arg t "$2" '{text:$t}')"; "$S/wait-status.sh" "$1" idle 30 >/dev/null; }
body_of() { jq -nc --arg a "$1" --arg c "$2" --arg t "${3:-}" --arg u "${4:-}" '{agent:"fake",agentSessionId:$a,cwd:$c} + (if $t == "" then {} else {title:$t} end) + (if $u == "" then {} else {updatedAt:$u} end)'; }
listed() { curl -fsS "$MISHU_VERIFY_URL/api/agents/fake/importable${1:-}"; }

echo "import.sh against $MISHU_VERIFY_URL" | tee "$SUMMARY"

curl -fsS "$MISHU_VERIFY_URL/api/agents" | jq -e '.agents[] | select(.id == "fake" and .installed)' >/dev/null || { echo "SKIP the fake agent is not installed" | tee -a "$SUMMARY"; exit 0; }
[ "${MISHU_FAKE_LIST:-}" = 1 ] || { echo "launch with MISHU_FAKE_LIST=1 MISHU_FAKE_FORK=1 MISHU_FAKE_LIST_PAGE=2" >&2; exit 2; }

FA=$MISHU_VERIFY_SCRATCH/work/import-a
FB=$MISHU_VERIFY_SCRATCH/work/import-b
mkdir -p "$FA" "$FB"
FA=$(cd "$FA" && pwd -P)
FB=$(cd "$FB" && pwd -P)
RECENT=$(date -u -v-2M +%Y-%m-%dT%H:%M:%S.000Z 2>/dev/null || date -u -d '2 minutes ago' +%Y-%m-%dT%H:%M:%S.000Z)
T_PINE=2026-11-10T10:00:00.000Z
T_B2=2026-11-12T10:00:00.000Z
T_C3=2026-11-14T10:00:00.000Z
T_D4=2026-11-16T10:00:00.000Z
CODE='Remember: the code word is PINEAPPLE-42.'

SEED_TITLE='Pineapple notes' SEED_TOOL_TURN=2 "$S/seed-external.sh" imp-pine "$FA" "$T_PINE" "$CODE" 'Noted, the code word is PINEAPPLE-42.' 'list the files please' 'Here are the files.' >/dev/null
"$S/seed-external.sh" imp-b2 "$FA" "$T_B2" 'first question for b2' 'first answer for b2' >/dev/null
"$S/seed-external.sh" imp-c3 "$FB" "$T_C3" 'only question for c3' 'only answer for c3' >/dev/null
"$S/seed-external.sh" imp-d4 "$FB" "$T_D4" 'question one for d4' 'answer one for d4' 'question two for d4' 'answer two for d4' 'question three for d4' 'answer three for d4' >/dev/null
"$S/seed-external.sh" imp-recent "$FA" "$RECENT" 'a chat that is going on right now' 'still answering' >/dev/null
SUM_PINE=$(sha "$AGENT_DIR/imp-pine.json")
SUM_B2=$(sha "$AGENT_DIR/imp-b2.json")

echo "--- a: list" | tee -a "$SUMMARY"
check "a: the list answers 200" test "$(get_raw /api/agents/fake/importable list-all)" = 200
check "a: all 5 sessions are listed across the pages of 2, newest first" jq -e '[.sessions[].agentSessionId] == ["imp-recent","imp-d4","imp-c3","imp-b2","imp-pine"] and .truncated == false' "$EVID/list-all.json"
check "a: title, folder, updatedAt and message count are those of the agent's own record" jq -e --arg fa "$FA" --arg fb "$FB" --arg p "$T_PINE" --arg d "$T_D4" '
  (.sessions[] | select(.agentSessionId == "imp-pine")) as $pine
  | (.sessions[] | select(.agentSessionId == "imp-d4")) as $d4
  | $pine.title == "Pineapple notes" and $pine.cwd == $fa and $pine.updatedAt == $p and $pine.messages == 2
    and $d4.title == "question one for d4" and $d4.cwd == $fb and $d4.updatedAt == $d and $d4.messages == 3' "$EVID/list-all.json"
check "a: recentlyActive is true only on the session updated 2 minutes ago" jq -e '[.sessions[] | select(.recentlyActive) | .agentSessionId] == ["imp-recent"]' "$EVID/list-all.json"
check "a: none of them is imported yet" jq -e '[.sessions[].imported] | all(. == null)' "$EVID/list-all.json"
check "a: the store is the fake agent's own folder in the data dir" jq -e --arg s "$AGENT_DIR" '.store == $s' "$EVID/list-all.json"
check "a: ?cwd= keeps only that folder's sessions (still newest first)" test "$(get_raw "/api/agents/fake/importable?cwd=$FB" list-cwd)" = 200
check "a: the folder filter answers imp-d4 and imp-c3" jq -e '[.sessions[].agentSessionId] == ["imp-d4","imp-c3"]' "$EVID/list-cwd.json"
check "a: nothing is imported by listing: Mishu has no session yet" test "$(curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq '.sessions | length')" = 0

echo "--- b: import one" | tee -a "$SUMMARY"
CODE_IMPORT=$(post_raw POST /api/sessions/import "$(body_of imp-pine "$FA" 'Pineapple notes' "$T_PINE")" import-pine)
check "b: the first import answers 201" test "$CODE_IMPORT" = 201
PINE=$(jq -r '.session.id' "$EVID/import-pine.json")
check "b: the answer names a new Mishu session, not existing, with the agent's session id" jq -e '.existing == false and .session.agentSessionId == "imp-pine" and .session.agent == "fake" and .session.status == "idle" and .session.title == "Pineapple notes"' "$EVID/import-pine.json"
check "b: the session records imported.messages 2" jq -e '.session.imported.messages == 2 and (.session.imported.at | length > 0)' "$EVID/import-pine.json"
log_events "$PINE" pine-1
check "b: the user messages of the past conversation are in the transcript, in order" test "$(user_texts pine-1)" = '["'"$CODE"'","list the files please"]'
check "b: the assistant messages keep the agent's own message ids" jq -e -s '[.[] | select(.kind == "assistant" or .kind == "assistant.delta") | .messageId] | unique == ["imp-pine-a1","imp-pine-a2"]' "$EVID/events-pine-1.jsonl"
check "b: the tool call of turn 2 is there, started and ended" jq -e -s '[.[] | select(.kind == "tool.start" and .toolCallId == "imp-pine-t2")] | length == 1' "$EVID/events-pine-1.jsonl"
check "b: the tool call ended ok with its output" jq -e -s '[.[] | select(.kind == "tool.end" and .toolCallId == "imp-pine-t2")] | length == 1 and .[0].ok == true and (.[0].output | contains("seed-listing.txt"))' "$EVID/events-pine-1.jsonl"
check "b: there is one idle status per past turn (2)" jq -e -s '[.[] | select(.kind == "status" and .status.state == "idle")] | length == 2' "$EVID/events-pine-1.jsonl"
check "b: the last event is imported, with 2 messages" jq -e -s '.[-1] | .kind == "imported" and .messages == 2 and .agent == "fake"' "$EVID/events-pine-1.jsonl"
check "b: the agent's file is byte-identical after the import (Mishu only read it)" test "$(sha "$AGENT_DIR/imp-pine.json")" = "$SUM_PINE"

echo "--- c: the same session again" | tee -a "$SUMMARY"
CODE_AGAIN=$(post_raw POST /api/sessions/import "$(body_of imp-pine "$FA")" import-pine-again)
check "c: importing it again answers 200, existing, with the same Mishu session id" test "$CODE_AGAIN $(jq -r '[.existing, .session.id] | join(" ")' "$EVID/import-pine-again.json")" = "200 true $PINE"
check "c: Mishu has exactly one session for it" test "$(count_of imp-pine)" = 1
log_events "$PINE" pine-again
check "c: the second import added nothing to the transcript" test "$(jq -s length <"$EVID/events-pine-again.jsonl")" = "$(jq -s length <"$EVID/events-pine-1.jsonl")"
curl -sS -o "$EVID/race-1.json" -w '%{http_code}' -X POST -H 'content-type: application/json' --data "$(body_of imp-b2 "$FA" '' "$T_B2")" "$MISHU_VERIFY_URL/api/sessions/import" >"$EVID/race-1.status.txt" &
RACE_1=$!
curl -sS -o "$EVID/race-2.json" -w '%{http_code}' -X POST -H 'content-type: application/json' --data "$(body_of imp-b2 "$FA" '' "$T_B2")" "$MISHU_VERIFY_URL/api/sessions/import" >"$EVID/race-2.status.txt" &
RACE_2=$!
wait "$RACE_1" "$RACE_2"
check "c: two imports at once both succeed (201 and 200 in some order)" test "$(sort "$EVID/race-1.status.txt" "$EVID/race-2.status.txt" | tr '\n' ' ')" = '200 201 '
check "c: both answers carry the same Mishu session id" test "$(jq -r '.session.id' "$EVID/race-1.json")" = "$(jq -r '.session.id' "$EVID/race-2.json")"
check "c: exactly one Mishu session exists for it" test "$(count_of imp-b2)" = 1
B2=$(id_of imp-b2)
check "c: GET /api/sessions lists one session for each imported native session (2 in all)" test "$(curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq '.sessions | length')" = 2
check "c: the importable list shows imp-pine as imported with the Mishu id" jq -e --arg id "$PINE" '(.sessions[] | select(.agentSessionId == "imp-pine") | .imported) == $id' <(listed)
check "c: and imp-d4, not imported, still says null" jq -e '(.sessions[] | select(.agentSessionId == "imp-d4") | .imported) == null' <(listed)

echo "--- d: continue" | tee -a "$SUMMARY"
say "$PINE" recall
log_events "$PINE" pine-2
REPLY=$(last_reply pine-2)
echo "recall answer: $REPLY" | tee -a "$SUMMARY"
check "d: the reply to recall holds a fact only the earlier history has (PINEAPPLE-42)" rg -qF PINEAPPLE-42 <<<"$REPLY"
check "d: the reply counts the earlier messages as the agent's own memory" rg -q '^recalled [0-9]+: \[1\] Remember' <<<"$REPLY"
check "d: the agent's file changed only now, by the agent (it keeps the new turn)" test "$(sha "$AGENT_DIR/imp-pine.json")" != "$SUM_PINE"
check "b: every event before the imported marker is flagged replayed, because the agent gave no time for it" jq -e -s '.[:-1] | all(.replayed == true)' "$EVID/events-pine-1.jsonl"
check "d: nothing after the imported event is flagged replayed" jq -e -s '([.[] | .kind] | rindex("imported")) as $i | .[$i + 1:] | length > 0 and all(.replayed == null)' "$EVID/events-pine-2.jsonl"
check "d: the prompt came after the imported event, in the same session" jq -e -s '([.[] | select(.kind == "imported")] | length) == 1 and ([.[] | select(.kind == "imported")][0].seq < ([.[] | select(.kind == "user")] | last).seq)' "$EVID/events-pine-2.jsonl"
check "d: a message sent after the import has a checkpoint event after its user event" jq -e -s '
  ([.[] | select(.kind == "user")] | last) as $u
  | $u.text == "recall" and ([.[] | select(.kind == "checkpoint" and .userId == $u.id and .seq > $u.seq)] | length) == 1' "$EVID/events-pine-2.jsonl"

echo "--- e: restart, continue again" | tee -a "$SUMMARY"
USERS_BEFORE=$(user_count pine-2)
cp "$EVID/events-pine-2.jsonl" "$EVID/events-pine-2-before-restart.jsonl"
"$S/restart.sh" >/dev/null
check "e: the restarted server still lists one Mishu session for it" test "$(count_of imp-pine)" = 1
check "e: and it is the same Mishu session" test "$(id_of imp-pine)" = "$PINE"
say "$PINE" recall
log_events "$PINE" pine-3
REPLY=$(last_reply pine-3)
echo "recall answer after restart: $REPLY" | tee -a "$SUMMARY"
check "e: recall after the restart still has PINEAPPLE-42" rg -qF PINEAPPLE-42 <<<"$REPLY"
check "e: only the new recall prompt was added to the user events (the reload did not repeat the history)" test "$USERS_BEFORE $(user_count pine-3)" = "3 4"
check "e: the events before the restart are unchanged, seq for seq" bash -c 'test "$(jq -c "select(.seq <= $(jq -s "map(.seq) | max" <"$0"))" <"$1" | shasum -a 256)" = "$(jq -c . <"$0" | shasum -a 256)"' "$EVID/events-pine-2-before-restart.jsonl" "$EVID/events-pine-3.jsonl"
check "e: there is still one imported event" jq -e -s '[.[] | select(.kind == "imported")] | length == 1' "$EVID/events-pine-3.jsonl"
check "e: the importable list still points at the imported session" jq -e --arg id "$PINE" '(.sessions[] | select(.agentSessionId == "imp-pine") | .imported) == $id' <(listed)
check "e: the session record keeps imported.messages 2" jq -e '.sessions[] | select(.agentSessionId == "imp-pine") | .imported.messages == 2' <(curl -fsS "$MISHU_VERIFY_URL/api/sessions")

echo "--- f: the agent's file is never deleted" | tee -a "$SUMMARY"
check "f: the agent's file of the session that was only imported is unchanged" test "$(sha "$AGENT_DIR/imp-b2.json")" = "$SUM_B2"
check "f: deleting the session in Mishu answers 2xx" test "$(post_raw DELETE "/api/sessions/$B2" '' delete-b2)" -lt 300
check "f: Mishu has no session for it any more" test "$(count_of imp-b2)" = 0
check "f: the agent's file still exists and is unchanged" test "$(sha "$AGENT_DIR/imp-b2.json" 2>/dev/null)" = "$SUM_B2"
check "f: the list offers it again as not imported" jq -e '(.sessions[] | select(.agentSessionId == "imp-b2") | .imported) == null' <(listed)
CODE_RE=$(post_raw POST /api/sessions/import "$(body_of imp-b2 "$FA")" import-b2-again)
check "f: importing it again makes a new Mishu session (201, a different id)" test "$CODE_RE $(jq -r '[.existing, (.session.id != "'"$B2"'")] | join(" ")' "$EVID/import-b2-again.json")" = "201 false true"

echo "--- g: rewind" | tee -a "$SUMMARY"
PINE_U2=$(jq -rs '[.[] | select(.kind == "user")] | .[1].id' "$EVID/events-pine-3.jsonl")
PINE_NEW=$(jq -rs '[.[] | select(.kind == "user")] | last | .id' "$EVID/events-pine-3.jsonl")
SENTENCE='This message is from before the session was imported.'
check "g: the preview of an imported message answers 200" test "$(get_raw "/api/sessions/$PINE/branch-preview?userId=$PINE_U2" preview-old)" = 200
check "g: the preview says files are unavailable, in the sentence about the import" jq -e --arg s "$SENTENCE" '.files.state == "unavailable" and (.files.why | startswith($s))' "$EVID/preview-old.json"
check "g: a message sent after the import has a snapshot, so its files are not unavailable" jq -e '.files.state | IN("restorable","unchanged")' <(curl -fsS "$MISHU_VERIFY_URL/api/sessions/$PINE/branch-preview?userId=$PINE_NEW")
check "g: rewind with files restore on an imported message is 400" test "$(post_raw POST "/api/sessions/$PINE/branch" "$(jq -nc --arg u "$PINE_U2" '{userId:$u,action:"rewind",files:"restore"}')" rewind-restore)" = 400
check "g: its reason starts with the sentence about the import" jq -e --arg s "$SENTENCE" '.error.message | startswith($s)' "$EVID/rewind-restore.json"
check "g: rewind with files keep forks the session (201)" test "$(post_raw POST "/api/sessions/$PINE/branch" "$(jq -nc --arg u "$PINE_U2" '{userId:$u,action:"rewind",files:"keep"}')" rewind-keep)" = 201
RW=$(jq -r '.session.id' "$EVID/rewind-keep.json")
check "g: the draft is the rewound message and the new session names its source" jq -e --arg src "$PINE" '.draft == "list the files please" and .session.branch.from == $src' "$EVID/rewind-keep.json"
say "$RW" recall
log_events "$RW" rewound
RREPLY=$(last_reply rewound)
echo "recall answer after rewind: $RREPLY" | tee -a "$SUMMARY"
check "g: recall in the rewound session shows the first message (PINEAPPLE-42)" rg -qF PINEAPPLE-42 <<<"$RREPLY"
check "g: and none of the messages from the rewound one on" bash -c '! rg -qF "list the files" <<<"$0"' "$RREPLY"
check "g: the rewound session counts 1 earlier message and the recall prompt" rg -q '^recalled 2: \[1\] Remember.*\[2\] recall' <<<"$RREPLY"

echo "--- i: search" | tee -a "$SUMMARY"
found_in_search() { curl -fsS "$MISHU_VERIFY_URL/api/search?q=$1" | jq -e --arg id "$2" '[.groups[].sessionId] | index($id) != null'; }
wait_search() { for _ in $(seq 40); do found_in_search "$1" "$2" >/dev/null 2>&1 && return 0; sleep 0.25; done; return 1; }
check "i: global search finds the text of the imported conversation in the imported session" wait_search PINEAPPLE "$PINE"
check "i: it finds a word only the imported history holds ('files' answer of turn 2)" wait_search "Here%20are%20the%20files" "$PINE"

echo "--- h: errors" | tee -a "$SUMMARY"
CODE_GONE=$(post_raw POST /api/sessions/import "$(body_of imp-nobody "$FA")" err-gone)
check "h: a session the agent does not have answers 404" test "$CODE_GONE" = 404
check "h: with the sentence that says the agent no longer has it" jq -e '.error.message | startswith("The fake agent no longer has that session.")' "$EVID/err-gone.json"
check "h: nothing was created for it" test "$(count_of imp-nobody)" = 0
SEED_UNLOADABLE='the transcript is corrupt' "$S/seed-external.sh" imp-broken "$FA" 2026-11-01T10:00:00.000Z 'a question' 'an answer' >/dev/null
SUM_BROKEN=$(sha "$AGENT_DIR/imp-broken.json")
SESSIONS_BEFORE=$(curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq '.sessions | length')
CODE_BROKEN=$(post_raw POST /api/sessions/import "$(body_of imp-broken "$FA")" err-broken)
check "h: a session the agent cannot load answers 502" test "$CODE_BROKEN" = 502
check "h: the reason says the agent could not load that session" jq -e '.error.message | contains("could not load that session")' "$EVID/err-broken.json"
check "h: no Mishu session was left behind" test "$(count_of imp-broken) $(curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq '.sessions | length')" = "0 $SESSIONS_BEFORE"
check "h: the agent's file was left alone" test "$(sha "$AGENT_DIR/imp-broken.json")" = "$SUM_BROKEN"
GONE_DIR=$MISHU_VERIFY_SCRATCH/work/import-removed
"$S/seed-external.sh" imp-nofolder "$GONE_DIR" 2026-11-02T10:00:00.000Z 'a question' 'an answer' >/dev/null
CODE_FOLDER=$(post_raw POST /api/sessions/import "$(body_of imp-nofolder "$GONE_DIR")" err-folder)
check "h: a session whose folder is gone answers 400" test "$CODE_FOLDER" = 400
check "h: with the sentence naming the folder" test "$(reason_of err-folder)" = "The folder $GONE_DIR no longer exists, so that session cannot be continued there."
check "h: no Mishu session was left behind for it" test "$(count_of imp-nofolder)" = 0
check "h: an unknown agent answers 404 on the list" test "$(get_raw /api/agents/nope/importable err-agent)" = 404
check "h: a request with no agentSessionId answers 400" test "$(post_raw POST /api/sessions/import "$(jq -nc --arg c "$FA" '{agent:"fake",cwd:$c}')" err-missing)" = 400
MISHU_VERIFY_UNSET=MISHU_FAKE_LIST "$S/restart.sh" >/dev/null
check "h: an agent that does not list its sessions answers 502" test "$(get_raw /api/agents/fake/importable err-nolist)" = 502
check "h: the reason says Mishu cannot import from it" test "$(reason_of err-nolist)" = 'The fake agent does not offer a list of its sessions, so Mishu cannot import from it.'
"$S/restart.sh" >/dev/null
check "h: after a normal restart the list works again" test "$(get_raw /api/agents/fake/importable list-after)" = 200
check "h: and still shows the imported session" jq -e --arg id "$PINE" '(.sessions[] | select(.agentSessionId == "imp-pine") | .imported) == $id' "$EVID/list-after.json"

echo "evidence: $EVID ($FAILS failed)" | tee -a "$SUMMARY"
[ "$FAILS" = 0 ]
