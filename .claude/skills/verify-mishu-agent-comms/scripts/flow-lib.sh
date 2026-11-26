# shellcheck shell=bash
# Helpers shared by drive.sh and stop.sh: check/check_match count PASS and FAIL, the rest wrap the public API.
# Sourced, not run. The caller sets -uo pipefail.
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
need curl jq
load_state
S=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

pass=0
failed=0
check() {
  local label=$1 got=$2 want=$3
  if [ "$got" = "$want" ]; then echo "PASS  $label"; pass=$((pass + 1)); else echo "FAIL  $label: got '$got', want '$want'"; failed=$((failed + 1)); fi
}
check_match() {
  local label=$1 got=$2 pattern=$3
  if [[ $got =~ $pattern ]]; then echo "PASS  $label"; pass=$((pass + 1)); else echo "FAIL  $label: got '$got', want /$pattern/"; failed=$((failed + 1)); fi
}

api() { "$S/call.sh" "$@" 2>/dev/null; }

new_session() { api POST /api/sessions "$(jq -nc --arg t "$1" '{agent:"fake",cwd:"/tmp",title:$t}')" | jq -r .id; }

prompt() { api POST "/api/sessions/$1/prompt" "$(jq -nc --arg t "$2" '{text:$t}')" >/dev/null; }

directive() { printf 'call %s %s' "$1" "$2"; }

agent_args() { jq -nc --arg p "$1" '{agent:"fake",prompt:$p}'; }

status_of() { curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq -r --arg id "$1" '.sessions[] | select(.id==$id) | .status'; }

children_of() { curl -fsS "$MISHU_VERIFY_URL/api/sessions" | jq -r --arg id "$1" '[.sessions[] | select(.parent==$id)] | sort_by(.createdAt) | .[].id'; }

transcript() {
  "$S/sse.sh" "$1" "$2" 1 >/dev/null
  grep '^data: ' "$MISHU_VERIFY_EVID/sse-$2.txt" | sed 's/^data: //' | jq -s .
}

last_assistant() { transcript "$1" "$2" | jq -r '[.[] | select(.kind=="assistant")] | last | .text'; }

until_true() {
  local label=$1 seconds=$2 end
  shift 2
  end=$(( $(date +%s) + seconds ))
  while [ "$(date +%s)" -le "$end" ]; do "$@" && return 0; sleep 0.2; done
  echo "FAIL  timed out waiting for $label"; failed=$((failed + 1)); return 1
}

messages_of() { curl -fsS "$MISHU_VERIFY_URL/api/comms/messages?session=$1"; }
delivered_count() { messages_of "$1" | jq "[.messages[] | select(.state==\"delivered\")] | length"; }
all_delivered() { [ "$(messages_of "$1" | jq '[.messages[] | select(.state!="delivered")] | length')" = 0 ] && [ "$(delivered_count "$1")" -ge "$2" ]; }
is_status() { [ "$(status_of "$1")" = "$2" ]; }

user_assign() { api POST "/api/comms/sessions/$1/assign" "$(agent_args "$2")" | jq -r .session.id; }
restart_server() {
  "$S/crash.sh" >/dev/null && "$S/relaunch.sh" >/dev/null
}
is_true_delivered() { [ "$(delivered_count "$1")" -ge "$2" ]; }
