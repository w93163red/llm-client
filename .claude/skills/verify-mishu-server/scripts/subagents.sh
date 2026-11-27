#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq
load_state

S=$SKILL_DIR/scripts
SUMMARY=$MISHU_VERIFY_EVID/subagents-summary.txt
init_checks "$SUMMARY"

wait_idle() { "$S/wait-status.sh" "$1" idle 20 >/dev/null; }
jsonl() { events "$1" "$2" >"$MISHU_VERIFY_EVID/$2.jsonl"; echo "$MISHU_VERIFY_EVID/$2.jsonl"; }

ID=$(new_session fake /tmp subagents)
check "the session was created" test -n "$ID" -a "$ID" != null
send_prompt "$ID" '{"text":"run-subagents"}'
check "the turn with two subagents reaches idle" wait_idle "$ID"
LOG=$(jsonl "$ID" subagents-before)

TASKS=$(jq -rs '[.[] | select(.kind=="tool.start" and .title=="Task") | .toolCallId] | length' "$LOG")
check "two Task tool calls start with no parent" test "$TASKS" = 2
check "no Task tool call carries a parent" test "$(jq -rs '[.[] | select(.kind=="tool.start" and .title=="Task" and .parentToolCallId!=null)] | length' "$LOG")" = 0
check "every step of a subagent names one of the two Task tool calls as its parent" jq -es '
  [.[] | select(.kind=="tool.start" and .title=="Task") | .toolCallId] as $tasks
  | [.[] | select(.parentToolCallId != null)] as $kids
  | ($kids | length) > 0 and all($kids[]; .parentToolCallId as $p | $tasks | index($p) != null)' "$LOG"
check "the subagents sent a tool call, a thought and a text, each with its parent" jq -es '
  [.[] | select(.parentToolCallId != null) | .kind] | unique | contains(["assistant","reasoning.delta","tool.start"])' "$LOG"
check "each subagent has its own message, never joined with the other" jq -es '
  [.[] | select(.kind=="assistant" and .parentToolCallId != null)] | (map(.parentToolCallId) | unique | length) == 2 and all(.[]; (.text | test("^(Explore|Plan) found what it needed\\.$")))' "$LOG"
check "the parent text carries no parent" jq -es '[.[] | select(.kind=="assistant" and .parentToolCallId == null) | .text] | contains(["Starting two subagents.","Both subagents finished."])' "$LOG"
check "the Task tool calls learn their type and description from a later update" jq -es '
  [.[] | select(.kind=="tool.update" and .rawInput.subagent_type != null) | .rawInput.subagent_type] | sort == ["Explore","Plan"]' "$LOG"
check "the turn ends with end_turn" jq -es '[.[] | select(.kind=="status" and .status.state=="idle")] | last | .status.stopReason == "end_turn"' "$LOG"

"$S/restart.sh" >/dev/null 2>&1
load_state
check "the session is still listed after a restart" jq -e --arg id "$ID" 'any(.sessions[]; .id == $id)' < <(curl -fsS "$MISHU_VERIFY_URL/api/sessions")
AFTER=$(jsonl "$ID" subagents-after)
check "the log after a restart has the same events, parents included" test "$(jq -cs 'map(del(.ts))' "$LOG" | shasum | cut -d' ' -f1)" = "$(jq -cs 'map(del(.ts))' "$AFTER" | shasum | cut -d' ' -f1)"

ID=$(new_session fake /tmp work)
send_prompt "$ID" '{"text":"run-work fail"}'
check "a work turn with a failing tool reaches idle" wait_idle "$ID"
WORK=$(jsonl "$ID" work)
check "a plain work turn carries no parent on any event" test "$(jq -rs '[.[] | select(.parentToolCallId != null)] | length' "$WORK")" = 0
check "the failing tool ended with ok false" jq -es 'any(.[]; .kind=="tool.end" and .ok==false)' "$WORK"

ID=$(new_session fake /tmp agent-work)
send_prompt "$ID" '{"text":"run-agent-work late"}'
check "an agent-work turn with a late background report reaches idle" wait_idle "$ID"
sleep 1
LATE=$(jsonl "$ID" agent-work)
check "the foreground subagent's result facts are in the log: status, tokens, duration and report" jq -es '
  [.[] | select(.kind=="tool.update" and .subagent.status == "completed")] | length == 1 and (.[0].subagent | .tokens == 12400 and .durationMs == 1800 and (.report | test("found the routes")))' "$LATE"
check "the background launch carries background true" jq -es '[.[] | select(.kind=="tool.update" and .subagent.background == true)] | length == 1' "$LATE"
check "the plan arrives as three updates of one list before the late report" jq -es '[.[] | select(.kind=="plan" and .parentToolCallId == null)] | length == 3' "$LATE"
check "text after the turn's idle event is closed by an assistant event with the same message id (GWF2)" jq -es '
  ([.[] | .kind == "status" and .status.state == "idle"] | index(true)) as $idle
  | [.[$idle + 1:][] | select(.kind == "assistant.delta") | .messageId] as $open
  | [.[$idle + 1:][] | select(.kind == "assistant") | .messageId] as $closed
  | ($open | length) > 0 and ($open | unique | sort) == ($closed | unique | sort)' "$LATE"

echo "== result: $FAILS failed"
echo "evidence: $MISHU_VERIFY_EVID"
[ "$FAILS" = 0 ]
