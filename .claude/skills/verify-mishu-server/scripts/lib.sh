#!/usr/bin/env bash
. "$(dirname "${BASH_SOURCE[0]}")/../../../../scripts/verify/common.sh"
SKILL_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
REPO=$(cd "$SKILL_DIR/../../.." && pwd)
STATE_DIR=$REPO/.scratch/verify-server
EVIDENCE_ROOT=$(evidence_root "$REPO" server)
export EVIDENCE_ROOT

init_checks() {
  SUMMARY=$1
  FAILS=0
}
ok() { echo "PASS $*" | tee -a "$SUMMARY"; }
bad() { echo "FAIL $*" | tee -a "$SUMMARY"; FAILS=$((FAILS + 1)); }
check() { local what=$1; shift; if "$@" >/dev/null 2>&1; then ok "$what"; else bad "$what"; fi; }
api() { "$SKILL_DIR/scripts/call.sh" "$@" 2>/dev/null; }
events() { "$SKILL_DIR/scripts/sse.sh" "$1" "$2" 2 >/dev/null; grep '^data: {"seq"' "$MISHU_VERIFY_EVID/sse-$2.txt" | sed 's/^data: //'; }
sha() { shasum -a 256 "$1" | cut -d' ' -f1; }
stored() { find "$MISHU_VERIFY_DATA/attachments" -name "$1.*" 2>/dev/null | wc -l | tr -d ' '; }
new_session() { api POST /api/sessions "$(jq -nc --arg a "$1" --arg c "$2" --arg t "$3" '{agent:$a,cwd:$c,title:$t}')" | jq -r .id; }
send_prompt() { api POST "/api/sessions/$1/prompt" "$2" >/dev/null; }
user_events() { jq -c 'select(.kind=="user")'; }

make_secret_pdf() { node "$SKILL_DIR/scripts/make-pdf.ts" "$1" 'Mishu composer test PDF' 'The secret word of this PDF is MARIGOLD-4417.'; }
make_mention_repo() {
  rm -rf "$1"
  mkdir -p "$1/src" "$1/build" "$1/docs"
  printf 'ignored.txt\nbuild/\n' >"$1/.gitignore"
  echo a >"$1/src/a.txt"
  echo n >"$1/notes.txt"
  echo i >"$1/ignored.txt"
  echo b >"$1/build/x.txt"
  echo e >"$1/docs/environment-notes.md"
  printf 'Mishu mention fixture\nThe mention word is ZINNIA-9083.\n' >"$1/mention.txt"
  git -C "$1" init -q
  git -C "$1" add .gitignore src/a.txt
  git -C "$1" -c user.name=verify -c user.email=verify@example.invalid commit -qm initial
}
