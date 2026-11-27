#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq node
load_state

AGENT=${1:-}
case "$AGENT" in
  claude | codex | opencode | pi)
    guard=MISHU_REAL_$(tr '[:lower:]' '[:upper:]' <<<"$AGENT")
    [ "${!guard:-}" = 1 ] || { echo "refusing to start real $AGENT turns: set $guard=1 (this spends the user's $AGENT quota)" >&2; exit 2; }
    if [ "$AGENT" = pi ]; then
      [ "$MISHU_VERIFY_REAL_AGENTS" = 0 ] || { echo "Pi runs on a copy of the user's Pi config in the scratch HOME: launch without MISHU_VERIFY_REAL_AGENTS" >&2; exit 2; }
    else
      [ "$MISHU_VERIFY_REAL_AGENTS" = 1 ] || { echo "this server has a scratch HOME, so $AGENT has no login: run cleanup.sh and launch again with MISHU_VERIFY_REAL_AGENTS=1" >&2; exit 2; }
    fi ;;
  fake) ;;
  *) echo "usage: branch.sh claude|codex|opencode|pi|fake   (fake needs MISHU_FAKE_FORK=1 at launch; it rehearses the script offline)" >&2; exit 2 ;;
esac

S=$SKILL_DIR/scripts
WAIT=${MISHU_REAL_TURN_SECONDS:-240}
OUT=$MISHU_VERIFY_EVID/branch-$AGENT.txt
WORK=$MISHU_VERIFY_SCRATCH/work/branch-$AGENT
init_checks "$OUT"

curl -fsS "$MISHU_VERIFY_URL/api/agents" | jq -e --arg a "$AGENT" '.agents[] | select(.id==$a and .installed)' >/dev/null || { echo "SKIP $AGENT is not installed" | tee -a "$OUT"; exit 0; }

if [ "$AGENT" = pi ]; then
  CONFIG_FROM=${MISHU_PI_CONFIG_FROM:-$(cd ~ && pwd -P)/.pi/agent}
  for file in models.json settings.json; do
    [ -f "$CONFIG_FROM/$file" ] || { echo "no $CONFIG_FROM/$file: set MISHU_PI_CONFIG_FROM to a Pi agent folder" >&2; exit 2; }
  done
  mkdir -p "$MISHU_VERIFY_SCRATCH/home/.pi/agent"
  cp "$CONFIG_FROM/models.json" "$CONFIG_FROM/settings.json" "$MISHU_VERIFY_SCRATCH/home/.pi/agent/"
  chmod 600 "$MISHU_VERIFY_SCRATCH/home/.pi/agent/models.json"
fi

mkdir -p "$WORK"
echo "v0 before any turn" >"$WORK/notes.txt"

if [ "$AGENT" = fake ]; then
  ONE='remember ALPHA-7'; TWO='remember BRAVO-9'; EDIT='remember CHARLIE-3'; ASK='recall'
else
  ONE='Remember the code word ALPHA-7. Reply with just: ok 1'
  TWO='Remember the code word BRAVO-9. Reply with just: ok 2'
  EDIT='Remember the code word CHARLIE-3. Reply with just: ok 2'
  ASK='List every code word I asked you to remember in this conversation, comma separated. Answer with the code words only.'
fi

say() { send_prompt "$1" "$(jq -nc --arg t "$2" '{text:$t}')"; "$S/wait-status.sh" "$1" idle "$WAIT" >/dev/null; }
sevents() { events "$1" "$2" >"$MISHU_VERIFY_EVID/$2.jsonl"; }
last_reply() { jq -rs '[.[] | select(.kind=="assistant")] | last | .text // ""' "$MISHU_VERIFY_EVID/$1.jsonl"; }
user_id() { jq -rs --argjson n "$2" '[.[] | select(.kind=="user" and .carried!=true)] | .[$n] | .id' "$MISHU_VERIFY_EVID/$1.jsonl"; }
branch() { api POST "/api/sessions/$1/branch" "$2"; }

ID=$(new_session "$AGENT" "$WORK" "branch-$AGENT")
check "the session was created" test -n "$ID" -a "$ID" != null
echo "v1 before turn 1" >"$WORK/notes.txt"
say "$ID" "$ONE"
echo "v2 before turn 2" >"$WORK/notes.txt"
say "$ID" "$TWO"
echo "v3 after turn 2" >"$WORK/notes.txt"
sevents "$ID" src-1
U2=$(user_id src-1 1)
check "the source holds a checkpoint event for each of its two messages" test "$(jq -rs '[.[] | select(.kind=="checkpoint" and .snapshot!=null)] | length' "$MISHU_VERIFY_EVID/src-1.jsonl")" = 2
SRC_BEFORE=$(shasum -a 256 <"$MISHU_VERIFY_EVID/src-1.jsonl")

PREVIEW=$(api GET "/api/sessions/$ID/branch-preview?userId=$U2")
echo "preview: $PREVIEW" | tee -a "$OUT"
check "the preview says how the agent's memory is rebuilt" jq -e '.context=="forked" or .context=="replayed"' <<<"$PREVIEW"
check "the preview lists notes.txt as modified" jq -e '.files.state=="restorable" and (.files.changes.modified | index("notes.txt"))' <<<"$PREVIEW"

EDITED=$(branch "$ID" "$(jq -nc --arg u "$U2" --arg t "$EDIT" '{userId:$u,action:"edit",text:$t,files:"keep"}')")
B=$(jq -r .session.id <<<"$EDITED")
CONTEXT=$(jq -r .session.branch.context <<<"$EDITED")
echo "edit branch $B context=$CONTEXT" | tee -a "$OUT"
check "edit returned a new session with a branch record" test -n "$B" -a "$B" != null -a "$B" != "$ID"
"$S/wait-status.sh" "$B" idle "$WAIT" >/dev/null
check "the files were kept by an edit with files keep" grep -qx 'v3 after turn 2' "$WORK/notes.txt"
say "$B" "$ASK"
sevents "$B" branch-1
R=$(last_reply branch-1)
echo "edited branch answer: $R" | tee -a "$OUT"
check "the edited branch's agent remembers ALPHA-7" grep -qF ALPHA-7 <<<"$R"
check "the edited branch's agent remembers the edit CHARLIE-3" grep -qF CHARLIE-3 <<<"$R"
check "the edited branch's agent does not remember the replaced BRAVO-9" bash -c '! grep -qF BRAVO-9 <<<"$0"' "$R"
check "the carried events keep seq 1..n without a gap and every carried event is flagged" jq -es '[.[].seq] == [range(1; length + 1)] and ([.[] | select(.carried==true)] | length) > 0 and ([.[] | select(.kind=="branch")] | length) == 1' "$MISHU_VERIFY_EVID/branch-1.jsonl"
check "the branch event names the source and the context" jq -es --arg s "$ID" '.[] | select(.kind=="branch") | .from==$s' "$MISHU_VERIFY_EVID/branch-1.jsonl"
sevents "$ID" src-2
check "the source session's events are byte-identical after the edit" test "$(shasum -a 256 <"$MISHU_VERIFY_EVID/src-2.jsonl")" = "$SRC_BEFORE"

echo "v4 later" >"$WORK/notes.txt"
REWOUND=$(branch "$ID" "$(jq -nc --arg u "$U2" '{userId:$u,action:"rewind",files:"restore"}')")
RB=$(jq -r .session.id <<<"$REWOUND")
check "rewind returns the original text as the draft and sends nothing" jq -e --arg t "$TWO" '.sent==false and .draft==$t' <<<"$REWOUND"
check "rewind with files put notes.txt back to its state before message 2" grep -qx 'v2 before turn 2' "$WORK/notes.txt"
check "the rewound session names its undo snapshot" jq -e '.session.branch.undoSnapshot != null and .session.branch.filesRestored==true' <<<"$REWOUND"
say "$RB" "$ASK"
sevents "$RB" rewind-1
R2=$(last_reply rewind-1)
echo "rewound branch answer: $R2" | tee -a "$OUT"
check "the rewound branch's agent remembers ALPHA-7" grep -qF ALPHA-7 <<<"$R2"
check "the rewound branch's agent does not remember BRAVO-9" bash -c '! grep -qF BRAVO-9 <<<"$0"' "$R2"
check "undoing the file restore is refused after the branch moved on" test "$(EXPECT=409 "$S/call.sh" POST "/api/sessions/$RB/branch/undo-files" >/dev/null 2>&1; echo $?)" = 0

LAST=$(user_id branch-1 1)
RETRIED=$(branch "$B" "$(jq -nc --arg u "$LAST" '{userId:$u,action:"retry",files:"keep"}')")
T=$(jq -r .session.id <<<"$RETRIED")
"$S/wait-status.sh" "$T" idle "$WAIT" >/dev/null
sevents "$T" retry-1
check "retry sent the same text once in a new session" test "$(jq -rs --arg t "$ASK" '[.[] | select(.kind=="user" and .carried!=true and .text==$t)] | length' "$MISHU_VERIFY_EVID/retry-1.jsonl")" = 1

check "a message that is not in the session is refused with 404" test "$(EXPECT=404 "$S/call.sh" POST "/api/sessions/$B/branch" '{"userId":"nope","action":"rewind"}' >/dev/null 2>&1; echo $?)" = 0

sevents "$B" branch-pre
MID=$(jq -rs 'length / 2 | floor' "$MISHU_VERIFY_EVID/branch-pre.jsonl")
"$S/restart.sh" >/dev/null
sevents "$B" branch-post
check "the branch's events are identical after a server restart" test "$(shasum -a 256 <"$MISHU_VERIFY_EVID/branch-pre.jsonl")" = "$(shasum -a 256 <"$MISHU_VERIFY_EVID/branch-post.jsonl")"
EPOCH=$(grep '^id: ' "$MISHU_VERIFY_EVID/sse-branch-post.txt" | head -1 | cut -c5- | cut -d. -f1)
"$S/sse.sh" "$B" branch-resume 2 "$EPOCH.$MID" >/dev/null
check "SSE resume from the middle of the carried prefix returns the rest with no gap" test "$(grep -c '^id: ' "$MISHU_VERIFY_EVID/sse-branch-resume.txt")" = "$(( $(jq -s length "$MISHU_VERIFY_EVID/branch-pre.jsonl") - MID ))"
say "$B" "$ASK"
sevents "$B" branch-2
R4=$(last_reply branch-2)
echo "edited branch answer after restart: $R4" | tee -a "$OUT"
check "after the restart the branch's agent still remembers ALPHA-7 and CHARLIE-3 and not BRAVO-9" bash -c 'grep -qF ALPHA-7 <<<"$0" && grep -qF CHARLIE-3 <<<"$0" && ! grep -qF BRAVO-9 <<<"$0"' "$R4"
check "the restart added no duplicated user message to the branch" test "$(jq -rs '[.[] | select(.kind=="user")] | length' "$MISHU_VERIFY_EVID/branch-2.jsonl")" = "$(( $(jq -rs '[.[] | select(.kind=="user")] | length' "$MISHU_VERIFY_EVID/branch-post.jsonl") + 1 ))"

echo "== result: $FAILS failed"
echo "evidence: $MISHU_VERIFY_EVID"
[ "$FAILS" = 0 ]
