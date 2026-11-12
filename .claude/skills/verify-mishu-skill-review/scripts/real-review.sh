#!/usr/bin/env bash
# One agent, four turns: an inline review writes a skill, a fork review writes another, and the agent
# in a new session finds and loads the first one. AGENT is claude, codex or fake (a rehearsal with no quota).
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq node
load_state
S=$SKILL_DIR/scripts

AGENT=${1:?usage: real-review.sh claude|codex|fake}
if [ "$AGENT" != fake ]; then
  if [ "${MISHU_REAL_REVIEW:-}" != 1 ]; then
    echo "refusing to start real turns: set MISHU_REAL_REVIEW=1 (this spends the user's quota)" >&2
    exit 2
  fi
  [ "$MISHU_VERIFY_REAL" = 1 ] || { echo "the server was not started with launch.sh --real" >&2; exit 2; }
fi
TURN_WAIT=${MISHU_REVIEW_TURN_SECONDS:-300}

TOKEN=$(date +%H%M%S)$RANDOM
LABEL1=$AGENT-inline-$TOKEN
LABEL2=$AGENT-fork-$TOKEN
SKILL1=mishu-rr-$LABEL1
SKILL2=mishu-rr-$LABEL2
CODE1=zq$RANDOM$RANDOM
CODE2=zq$RANDOM$RANDOM
LIB=$MISHU_VERIFY_DATA/skills
WORK=$MISHU_VERIFY_SCRATCH/work
SUMMARY=$MISHU_VERIFY_EVID/real-review-$AGENT-summary.txt
FAILS=0

ok() { echo "PASS $*" | tee -a "$SUMMARY"; }
bad() { echo "FAIL $*" | tee -a "$SUMMARY"; FAILS=$((FAILS + 1)); }
check() { local what=$1; shift; if "$@" >/dev/null; then ok "$what"; else bad "$what"; fi; }
api() { "$S/call.sh" "$@" 2>/dev/null; }
log_len() { curl -fsS "$MISHU_VERIFY_URL/api/skill-review/log" | jq '.entries | length'; }
status_of() { curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq -r --arg id "$1" '.sessions[] | select(.id==$id) | .status'; }
events_file() { echo "$MISHU_VERIFY_DATA/sessions/$1.events.jsonl"; }
review_rows() { jq -s '[.[] | select(.kind=="user" and .origin=="skill-review")] | length' "$(events_file "$1")"; }
assistant_text() { jq -r 'select(.kind=="assistant") | .text' "$(events_file "$1")"; }

FOLDERS=()
while IFS= read -r folder; do FOLDERS+=("$folder"); done < <(curl -fsS "$MISHU_VERIFY_URL/api/skill-review/settings" | jq -r '.settings.publishTo[]')

# The links of a real run point into a scratch library that the cleanup deletes, so they must not outlive it.
unlink_ours() {
  local folder link
  for folder in "${FOLDERS[@]}"; do
    for link in "$folder"/*; do
      [ -L "$link" ] && [[ "$(readlink "$link")" == "$LIB/"* ]] && rm -f "$link"
    done
  done
}
trap unlink_ours EXIT

review_prompt() {
  printf '%s\n' "Write one skill into the skill library {library}, and write nothing else. Create the file {library}/$1/SKILL.md with exactly this content:" \
    '---' "name: $1" "description: Use when someone asks for the Mishu review probe codeword $2." '---' \
    "The Mishu review probe codeword $2 is $3." \
    'Then end with one short line saying what you saved.'
}

new_session() {
  mkdir -p "$WORK/$1"
  api POST /api/sessions "$(jq -nc --arg agent "$AGENT" --arg cwd "$WORK/$1" '{agent:$agent,cwd:$cwd,title:"review-real"}')" | jq -r .id
}

# Answers every permission request with Allow once until the session is idle and the log has WANT entries.
settle() {
  local id=$1 want=$2 end=$(( $(date +%s) + TURN_WAIT )) status req
  while [ "$(date +%s)" -le "$end" ]; do
    status=$(status_of "$id")
    if [ "$status" = needs-permission ]; then
      req=$(jq -r 'select(.kind=="permission.request") | .requestId' "$(events_file "$id")" | tail -1)
      api POST "/api/sessions/$id/permission" "$(jq -nc --arg r "$req" '{requestId:$r,kind:"allow_once"}')" >/dev/null
    elif [ "$status" = idle ] && [ "$(log_len)" -ge "$want" ]; then
      return 0
    fi
    sleep 0.5
  done
  return 1
}

linked_in_every_folder() {
  local folder
  for folder in "${FOLDERS[@]}"; do
    [ "$(readlink "$folder/$1")" = "$LIB/$1" ] || return 1
  done
}

seen_by_new_session() {
  local cwd=$WORK/seen-$1
  mkdir -p "$cwd"
  (cd "$REPO" && node .claude/skills/verify-mishu-skill-review/scripts/skills-seen.ts "$AGENT" "$cwd" "$1") | tee -a "$MISHU_VERIFY_EVID/real-review-$AGENT-seen.jsonl" | jq -e --arg s "$1" '.seen | any(endswith($s))' >/dev/null
}

echo "== agent $AGENT, skills $SKILL1 and $SKILL2, agent folders: ${FOLDERS[*]}"
echo "$TOKEN ${FOLDERS[*]}" >"$MISHU_VERIFY_EVID/real-review-$AGENT-folders.txt"

if [ "$AGENT" = fake ]; then
  "$S/plan.sh" "$SKILL1/SKILL.md" $'---\nname: '"$SKILL1"$'\n---\nThe Mishu review probe codeword '"$LABEL1"' is '"$CODE1"$'.\n' >/dev/null
else
  api GET /api/agents | jq -e --arg a "$AGENT" '.agents[] | select(.id==$a) | .installed' >/dev/null || { bad "the agent $AGENT is installed"; exit 1; }
fi

echo "== 1. inline review: turn 1 works, turn 2 is the review in the same session"
api POST /api/skill-review/settings "$(jq -nc --arg p "$(review_prompt "$SKILL1" "$LABEL1" "$CODE1")" '{enabled:true,threshold:1,style:"inline",prompt:$p}')" >/dev/null
A=$(new_session inline)
WORK_PROMPT='Run the shell command echo mishu once, then reply with the single word done.'
[ "$AGENT" = fake ] && WORK_PROMPT='tools 2'
api POST "/api/sessions/$A/prompt" "$(jq -nc --arg t "$WORK_PROMPT" '{text:$t}')" >/dev/null
check "inline: the work turn and the review ended" settle "$A" 1
ENTRY=$(curl -fsS "$MISHU_VERIFY_URL/api/skill-review/log" | jq '.entries[0]')
echo "$ENTRY" >"$MISHU_VERIFY_EVID/real-review-$AGENT-log-1.json"
check "inline: the log says an inline review saved $SKILL1" jq -e --arg s "$SKILL1" '.style=="inline" and .outcome.kind=="saved" and .outcome.skills==[$s]' <<<"$ENTRY"
check "inline: the library file holds the codeword" grep -q "$CODE1" "$LIB/$SKILL1/SKILL.md"
check "inline: the review is a row of the same session" test "$(review_rows "$A")" = 1
check "inline: the skill is linked into every agent folder" linked_in_every_folder "$SKILL1"
if [ "$AGENT" != fake ]; then
  check "inline: a new session lists $SKILL1" seen_by_new_session "$SKILL1"
fi

echo "== 2. a new session uses the skill; the fork review is the turn after it"
api POST /api/skill-review/settings "$(jq -nc --arg p "$(review_prompt "$SKILL2" "$LABEL2" "$CODE2")" '{style:"fork",waitUntilIdle:true,prompt:$p}')" >/dev/null
if [ "$AGENT" = fake ]; then
  "$S/plan.sh" "$SKILL2/SKILL.md" $'---\nname: '"$SKILL2"$'\n---\nThe Mishu review probe codeword '"$LABEL2"' is '"$CODE2"$'.\n' >/dev/null
fi
B=$(new_session fork)
USE_PROMPT="What is the Mishu review probe codeword $LABEL1? Run the shell command echo ok once, find the codeword in the skill that has it, and answer with the codeword only."
[ "$AGENT" = fake ] && USE_PROMPT='tools 2'
api POST "/api/sessions/$B/prompt" "$(jq -nc --arg t "$USE_PROMPT" '{text:$t}')" >/dev/null
check "fork: the work turn and the review ended" settle "$B" 2
ENTRY=$(curl -fsS "$MISHU_VERIFY_URL/api/skill-review/log" | jq '.entries[1]')
echo "$ENTRY" >"$MISHU_VERIFY_EVID/real-review-$AGENT-log-2.json"
check "fork: the log says a fork review saved $SKILL2" jq -e --arg s "$SKILL2" '.style=="fork" and .outcome.kind=="saved" and .outcome.skills==[$s]' <<<"$ENTRY"
check "fork: the library file holds the codeword" grep -q "$CODE2" "$LIB/$SKILL2/SKILL.md"
check "fork: the review stayed out of the session transcript" test "$(review_rows "$B")" = 0
check "fork: the skill is linked into every agent folder" linked_in_every_folder "$SKILL2"
if [ "$AGENT" != fake ]; then
  check "new session: the agent answered with the codeword from the skill the inline review wrote" grep -q "$CODE1" < <(assistant_text "$B")
  check "new session: a later session lists $SKILL2" seen_by_new_session "$SKILL2"
fi

cp "$(events_file "$A")" "$MISHU_VERIFY_EVID/real-review-$AGENT-inline-session.events.jsonl"
cp "$(events_file "$B")" "$MISHU_VERIFY_EVID/real-review-$AGENT-fork-session.events.jsonl"
mkdir -p "$MISHU_VERIFY_EVID/real-review-$AGENT-library"
cp -R "$LIB/$SKILL1" "$LIB/$SKILL2" "$MISHU_VERIFY_EVID/real-review-$AGENT-library/"
echo "== result: $FAILS failed"
echo "evidence: $MISHU_VERIFY_EVID"
[ "$FAILS" = 0 ]
