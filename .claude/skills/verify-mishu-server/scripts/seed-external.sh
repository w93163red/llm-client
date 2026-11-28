#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/lib.sh"
need jq
[ -n "${MISHU_VERIFY_DATA:-}" ] || load_state

if [ "$#" -lt 5 ] || [ $(( ($# - 3) % 2 )) -ne 0 ]; then
  echo "usage: seed-external.sh <id> <cwd> <updatedAt-iso> <user 1> <assistant 1> [<user 2> <assistant 2> ...]" >&2
  echo "env: SEED_TITLE=<title>  SEED_TOOL_TURN=<n> (a finished tool call in turn n)  SEED_UNLOADABLE=<reason> (the agent fails to load it)" >&2
  exit 2
fi
id=$1 cwd=$2 updated=$3
shift 3

dir=$MISHU_VERIFY_DATA/fake-agent
mkdir -p "$dir"
jq -n --arg id "$id" --arg cwd "$cwd" --arg updated "$updated" --arg title "${SEED_TITLE:-}" --arg tool "${SEED_TOOL_TURN:-0}" --arg unloadable "${SEED_UNLOADABLE:-}" '
  ($ARGS.positional | [range(0; length; 2) as $i | {user: .[$i], assistant: .[$i + 1]}]) as $turns
  | {
      cwd: $cwd, model: "fake-fast", mode: "default", updatedAt: $updated,
      updates: [
        $turns | to_entries[] | (.key + 1) as $n | .value as $t
        | {sessionUpdate: "user_message_chunk", messageId: "\($id)-u\($n)", content: {type: "text", text: $t.user}},
          (if ($tool | tonumber) == $n then
            {sessionUpdate: "tool_call", toolCallId: "\($id)-t\($n)", title: "Run ls", kind: "execute", status: "in_progress", rawInput: {command: "ls"}},
            {sessionUpdate: "tool_call_update", toolCallId: "\($id)-t\($n)", status: "completed", rawOutput: "seed-listing.txt"}
          else empty end),
          {sessionUpdate: "agent_message_chunk", messageId: "\($id)-a\($n)", content: {type: "text", text: $t.assistant}}
      ]
    }
  + (if $title == "" then {} else {title: $title} end)
  + (if $unloadable == "" then {} else {unloadable: $unloadable} end)
' --args "$@" >"$dir/$id.json"
echo "$dir/$id.json"
