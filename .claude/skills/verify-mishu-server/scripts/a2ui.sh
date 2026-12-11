#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq
load_state

S=$SKILL_DIR/scripts
init_checks "$MISHU_VERIFY_EVID/a2ui-summary.txt"

CATALOG=https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json
status_of() { curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq -r --arg id "$1" '.sessions[] | select(.id == $id) | .status'; }
unsent_of() { curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq -c --arg id "$1" '.sessions[] | select(.id == $id) | [.unsent[] | [.origin, (.text | startswith("The user acted on the interactive UI"))]]'; }
log_events() {
  "$S/sse.sh" "$1" "$2" 1 >/dev/null
  grep '^data: {"seq"' "$MISHU_VERIFY_EVID/sse-$2.txt" | sed 's/^data: //' >"$MISHU_VERIFY_EVID/events-$2.jsonl"
}
ui_kinds() { log_events "$1" "$2"; jq -c -s '[.[] | select(.kind == "ui") | [.surfaceId, (.messages[0] | del(.version) | keys[0])]]' <"$MISHU_VERIFY_EVID/events-$2.jsonl"; }
last_assistant() { log_events "$1" "$2"; jq -r -s '[.[] | select(.kind == "assistant")] | last | .text' <"$MISHU_VERIFY_EVID/events-$2.jsonl"; }
user_origins() { log_events "$1" "$2"; jq -c -s '[.[] | select(.kind == "user") | (.origin // "typed")]' <"$MISHU_VERIFY_EVID/events-$2.jsonl"; }
wait_origins() {
  for _ in $(seq 60); do
    [ "$(user_origins "$1" "$3")" = "$2" ] && return 0
    sleep 0.2
  done
  return 1
}
wait_ui() {
  for _ in $(seq 60); do
    [ "$(ui_kinds "$1" "$3")" = "$2" ] && return 0
    sleep 0.2
  done
  return 1
}
wait_running() {
  for _ in $(seq 100); do
    [ "$(status_of "$1")" = running ] && return 0
    sleep 0.1
  done
  return 1
}
post_raw() {
  local code
  code=$(curl -sS -X "$1" -o "$MISHU_VERIFY_EVID/$4.json" -w '%{http_code}' -H 'content-type: application/json' --data "$3" "$MISHU_VERIFY_URL$2")
  echo "$code" >"$MISHU_VERIFY_EVID/$4.status.txt"
  echo "$code"
}
directive() { jq -nc --arg t "call show_ui $1" '{text:$t}'; }
show() { send_prompt "$1" "$(directive "$2")"; "$S/wait-status.sh" "$1" idle 20 >/dev/null; }

FORM=$(jq -nc --arg c "$CATALOG" '{messages:[{version:"1.0",createSurface:{surfaceId:"form",catalogId:$c,components:[
  {id:"root",component:"Card",child:"col"},
  {id:"col",component:"Column",children:["pick","status","send"]},
  {id:"pick",component:"ChoicePicker",label:"Option",options:[{label:"A",value:"a"},{label:"B",value:"b"}],value:{"@path":"/choice"}},
  {id:"status",component:"Text",text:{"@path":"/status"}},
  {id:"sendLabel",component:"Text",text:"Send"},
  {id:"send",component:"Button",child:"sendLabel",action:{event:{name:"pick",context:{choice:{"@path":"/choice"}}}}}],
  dataModel:{choice:[],status:""}}}]}')
ACTION='{"name":"pick","surfaceId":"form","sourceComponentId":"send","context":{"choice":["b"]}}'

echo "a2ui.sh against $MISHU_VERIFY_URL" | tee "$SUMMARY"

ID=$(new_session fake /tmp a2ui-show)
show "$ID" "$FORM"
check "a: show_ui over MCP appends one ui event for the surface" wait_ui "$ID" '[["form","createSurface"]]' show
check "a: the tool answers at once with what the user sees" test "$(last_assistant "$ID" show-said | grep -c 'Shown to the user: form')" = 1
check "a: the event carries the whole createSurface message" jq -e -s '[.[] | select(.kind == "ui")][0].messages[0].createSurface.components | length == 6' "$MISHU_VERIFY_EVID/events-show.jsonl"

show "$ID" '{"messages":[{"version":"1.0","updateComponents":{"surfaceId":"form","components":[{"id":"root","component":"Text","text":5}]}}]}'
check "b: an invalid call answers a tool error that names the JSON pointer" test "$(last_assistant "$ID" bad | grep -c '/messages/0/updateComponents/components/0/text')" = 1
check "b: the invalid call appended nothing" test "$(ui_kinds "$ID" bad-events)" = '[["form","createSurface"]]'

show "$ID" "$FORM"
check "c: a second createSurface for the shown surface is a tool error" test "$(last_assistant "$ID" dup | grep -c 'already exists')" = 1
show "$ID" '{"messages":[{"version":"1.0","updateDataModel":{"surfaceId":"nowhere","path":"/x","value":1}}]}'
check "c: an update for a surface that is not shown is a tool error" test "$(last_assistant "$ID" unknown | grep -c UNKNOWN_SURFACE)" = 1
show "$ID" '{"messages":[{"version":"1.0","callRendererFunction":{"surfaceId":"form","functionCallId":"f","call":"@call"}}]}'
check "c: callRendererFunction is refused with INVALID_FUNCTION_CALL" test "$(last_assistant "$ID" fn | grep -c INVALID_FUNCTION_CALL)" = 1
check "c: none of the refused calls appended an event" test "$(ui_kinds "$ID" refused)" = '[["form","createSurface"]]'

SENT=$(post_raw POST "/api/a2ui/sessions/$ID/actions" "$ACTION" act-idle)
check "d: an action on an idle session answers 202 and starts a turn" test "$SENT" = 202
check "d: the action is the next user message, with the a2ui origin" wait_origins "$ID" '["typed","typed","typed","typed","typed","a2ui"]' act-origin
"$S/wait-status.sh" "$ID" idle 20 >/dev/null
check "d: the user message carries the fenced action with the resolved context" jq -e -s '[.[] | select(.kind == "user")] | last | (.text | startswith("The user acted on the interactive UI you showed with show_ui.")) and (.text | contains("\"choice\": [\n      \"b\"\n    ]"))' "$MISHU_VERIFY_EVID/events-act-origin.jsonl"
check "d: the agent answers by updating the surface in place (same surfaceId, same position)" wait_ui "$ID" '[["form","createSurface"],["form","updateDataModel"]]' act-update

ID2=$(new_session fake /tmp a2ui-busy)
show "$ID2" "$FORM"
send_prompt "$ID2" '{"text":"slow"}'
check "e: the session runs" wait_running "$ID2"
SENT=$(post_raw POST "/api/a2ui/sessions/$ID2/actions" "$ACTION" act-busy)
check "e: an action while the agent works answers 202 with the queued message" jq -e --arg c 202 '.ok == true and .queued.origin == "a2ui"' "$MISHU_VERIFY_EVID/act-busy.json"
check "e: it is listed as an unsent message with the a2ui origin" test "$(unsent_of "$ID2")" = '[["a2ui",true]]'
check "e: it is sent after the turn, with its origin" wait_origins "$ID2" '["typed","typed","a2ui"]' busy-after
"$S/wait-status.sh" "$ID2" idle 30 >/dev/null
check "e: the queue is empty afterwards" test "$(unsent_of "$ID2")" = '[]'

show "$ID2" '{"messages":[{"version":"1.0","deleteSurface":{"surfaceId":"form"}}]}'
check "f: deleteSurface is recorded as a ui event on the same surface" wait_ui "$ID2" '[["form","createSurface"],["form","updateDataModel"],["form","deleteSurface"]]' deleted
check "f: an action for the deleted surface answers 409 with the reason" test "$(post_raw POST "/api/a2ui/sessions/$ID2/actions" "$ACTION" act-gone)" = 409
check "f: the reason names the surface" jq -e '.error.message | test("surface \"form\"")' "$MISHU_VERIFY_EVID/act-gone.json"
check "f: an action for an unknown session answers 404" test "$(post_raw POST /api/a2ui/sessions/nobody/actions "$ACTION" act-nobody)" = 404
check "f: an action with no name answers 400" test "$(post_raw POST "/api/a2ui/sessions/$ID/actions" '{"surfaceId":"form","sourceComponentId":"send","context":{}}' act-bad)" = 400

ID3=$(new_session fake /tmp a2ui-placement)
DOC=$(jq -c '. + {placement:"panel"}' <<<"$FORM")
placements() { log_events "$1" "$2"; jq -c -s '[.[] | select(.kind == "ui") | [.surfaceId, (.placement // "none")]]' <"$MISHU_VERIFY_EVID/events-$2.jsonl"; }
wait_placements() {
  for _ in $(seq 60); do
    [ "$(placements "$1" "$3")" = "$2" ] && return 0
    sleep 0.2
  done
  return 1
}
show "$ID3" "$DOC"
check "h: a createSurface with placement panel stores the placement on the ui event" wait_placements "$ID3" '[["form","panel"]]' placement-panel
show "$ID3" '{"placement":"panel","messages":[{"version":"1.0","updateDataModel":{"surfaceId":"form","path":"/status","value":"more"}}]}'
check "h: an update event does not carry a placement" wait_placements "$ID3" '[["form","panel"],["form","none"]]' placement-update
show "$ID3" '{"placement":"sidebar","messages":[{"version":"1.0","createSurface":{"surfaceId":"other","catalogId":"'"$CATALOG"'"}}]}'
check "h: a placement that is neither inline nor panel is a tool error that shows nothing" test "$(last_assistant "$ID3" placement-bad | grep -c 'tool show_ui failed')" = 1
check "h: the refused call appended no event" test "$(placements "$ID3" placement-refused)" = '[["form","panel"],["form","none"]]'
show "$ID3" "$(jq -c '.messages[0].createSurface.surfaceId = "plain" | . + {placement:"inline"}' <<<"$FORM")"
check "h: an explicit inline placement is stored as inline" wait_placements "$ID3" '[["form","panel"],["form","none"],["plain","inline"]]' placement-inline

"$S/restart.sh" >/dev/null
check "g: after a restart the ui events replay in order" wait_ui "$ID" '[["form","createSurface"],["form","updateDataModel"]]' restart
check "g: an action on the replayed surface still answers 202" test "$(post_raw POST "/api/a2ui/sessions/$ID/actions" "$ACTION" act-restart)" = 202
"$S/wait-status.sh" "$ID" idle 20 >/dev/null
check "g: it is sent as the next user message" wait_origins "$ID" '["typed","typed","typed","typed","typed","a2ui","a2ui"]' restart-origin

check "h: after a restart the placement replays on the same events" wait_placements "$ID3" '[["form","panel"],["form","none"],["plain","inline"]]' placement-restart

echo "$FAILS failed" | tee -a "$SUMMARY"
[ "$FAILS" = 0 ]
