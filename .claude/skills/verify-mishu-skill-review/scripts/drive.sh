#!/usr/bin/env bash
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq
load_state
S=$SKILL_DIR/scripts
LIB=$MISHU_VERIFY_DATA/skills

call() { "$S/call.sh" "$@" 2>/dev/null; }
new_session() { call POST /api/sessions '{"agent":"fake","cwd":"/tmp","title":"review probe"}' | jq -r .id; }
say() { call POST "/api/sessions/$1/prompt" "$(jq -n --arg t "$2" '{text: $t}')" >/dev/null; }
turn() { say "$1" "$2"; "$S/wait-status.sh" "$1" idle 20 >/dev/null; }
log() { curl -fsS "$MISHU_VERIFY_URL/api/skill-review/log"; }
log_len() { log | jq '.entries | length'; }
trigger() {
  local before; before=$(log_len)
  turn "$1" 'tools 3'
  "$S/wait-log.sh" $((before + 1)) 25 >/dev/null
}
rows() { jq -s --arg t 'Skill review (automatic)' '[.[] | select(.kind=="user" and .text==$t)] | length' "$MISHU_VERIFY_DATA/sessions/$1.events.jsonl"; }

feature_settings() {
  echo "== settings"
  local got; got=$(call GET /api/skill-review/settings)
  expect "settings defaults: on, 15 calls, inline, wait until idle, 24000/40000" '.settings | .enabled and .threshold == 15 and .style == "inline" and .waitUntilIdle and .bodyLimit == 24000 and .refsLimit == 40000 and .skipNonInteractive and (.includeSubagents | not)' "$got"
  got=$(call POST /api/skill-review/settings '{"threshold":3}')
  expect "update threshold to 3" '.settings.threshold == 3' "$got"
  got=$(curl -fsS "$MISHU_VERIFY_URL/api/slots/settings.section")
  expect "settings.section slot carries the new value" '[.entries[] | select(.plugin == "skill-review")] | length == 1 and .[0].payload.settings.threshold == 3 and .[0].payload.title == "Self-improvement"' "$got"
  got=$(EXPECT=400 call POST /api/skill-review/settings '{"threshold":0}')
  expect "threshold 0 is refused with 400" '.error.code == "bad-request"' "$got"
}

feature_threshold() {
  echo "== threshold and inline run"
  local id before; id=$(new_session); before=$(log_len)
  turn "$id" 'tools 2'
  sleep 1
  [ "$(log_len)" = "$before" ] && ok "2 calls with threshold 3 start no review" || bad "no review below threshold" "log grew"
  turn "$id" 'tools 1'
  "$S/wait-log.sh" $((before + 1)) 20 >/dev/null
  local entry; entry=$(log | jq ".entries[$before]")
  expect "third call starts one inline review with the transcript line" --arg id "$id" '.session == $id and .toolCalls == 3 and .style == "inline" and .line == "Skill review: nothing saved"' "$entry"
  [ "$(rows "$id")" = 1 ] && ok "the session transcript holds one review row" || bad "review row count" "$(rows "$id")"
  turn "$id" 'pong'
  sleep 1
  [ "$(log_len)" = $((before + 1)) ] && ok "the next turn does not review again" || bad "double review" "log length $(log_len)"
}

feature_reset() {
  echo "== reset on a skill write"
  local id before; id=$(new_session); before=$(log_len)
  turn "$id" 'tools 2'
  turn "$id" "writeskill $LIB/probe/SKILL.md"
  turn "$id" 'tools 2'
  sleep 1
  [ "$(log_len)" = "$before" ] && ok "2 calls, a skill write, 2 calls: no review (4 calls without the reset would fire)" || bad "write did not reset" "log grew"
  [ -f "$LIB/probe/SKILL.md" ] && ok "the write landed in the library" || bad "probe skill missing" "$LIB/probe/SKILL.md"
}

feature_ownership() {
  echo "== ownership"
  local id; id=$(new_session)
  "$S/plan.sh" probe/SKILL.md $'---\nname: probe\n---\nchanged by the review\n' >/dev/null
  trigger "$id"
  local entry; entry=$(log | jq '.entries[-1]')
  expect "a change to a user-owned skill is proposed, not applied" '.outcome.kind == "proposed" and .outcome.skills == ["probe"] and .line == "Skill review: proposed a change to probe" and (.proposals | length > 0)' "$entry"
  grep -q 'written-by-fake' "$LIB/probe/SKILL.md" && ok "the user-owned file is unchanged" || bad "file changed" "$(cat "$LIB/probe/SKILL.md")"
  local prop; prop=$(echo "$entry" | jq -r .proposals)
  grep -q 'changed by the review' "$prop/probe/SKILL.md" && ok "the proposal was kept" || bad "proposal missing" "$prop"
  call POST /api/skill-review/skills/probe '{"autoUpdate":true}' >/dev/null
  trigger "$id"
  entry=$(log | jq '.entries[-1]')
  expect "with auto-update on the patch is applied" '.outcome.kind == "patched" and .line == "Skill review: patched probe"' "$entry"
  grep -q 'changed by the review' "$LIB/probe/SKILL.md" && ok "the library file holds the patch" || bad "patch missing" ""
  "$S/plan.sh" fresh-one/SKILL.md $'---\nname: fresh-one\n---\nnew\n' >/dev/null
  trigger "$id"
  expect "a new skill is saved" '.entries[-1] | .outcome.kind == "saved" and .line == "Skill review: saved fresh-one"' "$(log)"
  expect "the ownership table lists it as agent-owned with auto-update" '.skills | map(select(.name=="fresh-one"))[0] | .owner == "agent" and .autoUpdate' "$(call GET /api/skill-review/skills)"
  expect "the probe skill stays yours with auto-update on" '.skills | map(select(.name=="probe"))[0] | .owner == "user" and .autoUpdate' "$(call GET /api/skill-review/skills)"
  local folder folders first
  folders=$(curl -fsS "$MISHU_VERIFY_URL/api/skill-review/settings" | jq -r '.settings.publishTo[]')
  first=${folders%%$'\n'*}
  for folder in $folders; do
    [ "$(readlink "$folder/fresh-one")" = "$LIB/fresh-one" ] && ok "fresh-one is linked into $(basename "$folder")" || bad "fresh-one is not linked into $folder" "$(ls -l "$folder" 2>&1 | head -3)"
  done
  mkdir -p "$first/occupied-one" && echo mine >"$first/occupied-one/SKILL.md"
  "$S/plan.sh" occupied-one/SKILL.md $'---\nname: occupied-one\n---\nnew\n' >/dev/null
  trigger "$id"
  expect "a skill whose name a folder of yours holds is reported blocked in that folder" --arg f "$first" '.skills | map(select(.name=="occupied-one"))[0].blockedIn == [$f]' "$(call GET /api/skill-review/skills)"
  [ "$(cat "$first/occupied-one/SKILL.md")" = mine ] && [ ! -L "$first/occupied-one" ] && ok "your folder was left alone" || bad "your folder was touched" ""
}

feature_limits() {
  echo "== size limits"
  local id; id=$(new_session)
  call POST /api/skill-review/settings '{"bodyLimit":1000}' >/dev/null
  local big; big=$(head -c 1500 /dev/zero | tr '\0' 'a')
  "$S/plan.sh" big-one/SKILL.md "$(printf -- '---\nname: big-one\n---\n%s\n' "$big")" >/dev/null
  trigger "$id"
  expect "a 1500 char body against a 1000 limit is refused" '.entries[-1] | .outcome.kind == "blocked" and .outcome.skills == ["big-one"]' "$(log)"
  [ ! -e "$LIB/big-one/SKILL.md" ] && ok "the refused file is gone" || bad "big file kept" ""
  call POST /api/skill-review/settings '{"bodyLimit":24000}' >/dev/null
}

feature_fallback() {
  echo "== no session/fork: fresh session with a digest"
  local id; id=$(new_session)
  "$S/plan.sh" clear >/dev/null
  call POST /api/skill-review/settings '{"style":"fork","waitUntilIdle":false}' >/dev/null
  trigger "$id"
  expect "style fork on an agent without session/fork runs as a fresh session" '.entries[-1] | .style == "fresh"' "$(log)"
  [ "$(rows "$id")" = 0 ] && ok "no review row in the user transcript" || bad "review row in transcript" ""
  call POST /api/skill-review/settings '{"style":"inline"}' >/dev/null
}

feature_fork() {
  echo "== fork run keeps the transcript clean"
  local id; id=$(new_session)
  call POST /api/skill-review/settings '{"threshold":3,"style":"fork","waitUntilIdle":false}' >/dev/null
  "$S/plan.sh" forked/SKILL.md $'---\nname: forked\n---\nfrom a fork\n' >/dev/null
  trigger "$id"
  expect "session/fork is used when the agent advertises it" '.entries[-1] | .style == "fork" and .outcome.kind == "saved"' "$(log)"
  [ "$(rows "$id")" = 0 ] && ok "no review row in the user transcript" || bad "review row in transcript" ""
  ! grep -q 'skill-review' "$MISHU_VERIFY_DATA/sessions/$id.events.jsonl" && ok "the review prompt never reached the stored transcript" || bad "prompt in transcript" ""
}

feature_wait() {
  echo "== wait until idle"
  call POST /api/skill-review/settings '{"waitUntilIdle":true}' >/dev/null
  "$S/plan.sh" clear >/dev/null
  local busy worker before; busy=$(new_session); worker=$(new_session); before=$(log_len)
  say "$busy" 'slow'
  turn "$worker" 'tools 3'
  sleep 0.6
  expect "the review is queued while another agent works" --arg w "$worker" '.queued | length == 1 and .[0].session == $w' "$(call GET /api/skill-review/state)"
  [ "$(log_len)" = "$before" ] && ok "nothing ran yet" || bad "ran while busy" ""
  "$S/wait-status.sh" "$busy" idle 20 >/dev/null
  "$S/wait-log.sh" $((before + 1)) 20 >/dev/null
  expect "it ran once the other agent was idle" --arg w "$worker" '.entries[-1] | .session == $w' "$(log)"
}

feature_cancel() {
  echo "== a new message cancels a fork review"
  local id before; id=$(new_session); before=$(log_len)
  call POST /api/skill-review/settings '{"waitUntilIdle":false}' >/dev/null
  say "$id" 'tools 3'
  "$S/wait-status.sh" "$id" idle 20 >/dev/null
  sleep 0.5
  expect "the review is running" --arg i "$id" '.running == $i' "$(call GET /api/skill-review/state)"
  turn "$id" 'pong'
  "$S/wait-log.sh" $((before + 1)) 20 >/dev/null
  expect "the review was cancelled with the quiet row" '.entries[-1] | .outcome.kind == "cancelled" and .line == "Skill review: cancelled"' "$(log)"
  "$S/wait-log.sh" $((before + 2)) 20 >/dev/null
  expect "the next turn end reviewed the same tool calls again" --arg i "$id" '.entries[-1] | .session == $i and .outcome.kind != "cancelled" and .toolCalls == 3' "$(log)"
}

feature_idle_fallback() {
  echo "== run anyway after the idle fallback ($MISHU_VERIFY_IDLE_MS ms here)"
  call POST /api/skill-review/settings '{"threshold":3,"style":"fork","waitUntilIdle":true}' >/dev/null
  "$S/plan.sh" clear >/dev/null
  local busy worker before; busy=$(new_session); worker=$(new_session); before=$(log_len)
  say "$busy" 'slow'
  turn "$worker" 'tools 3'
  "$S/wait-log.sh" $((before + 1)) 20 >/dev/null
  expect "the review ran" --arg w "$worker" '.entries[-1] | .session == $w' "$(log)"
  expect "while the other session was still running" --arg b "$busy" '.sessions[] | select(.id == $b) | .status == "running"' "$(call GET /api/sessions)"
  "$S/wait-status.sh" "$busy" idle 20 >/dev/null
}

HOME_DIR=$MISHU_VERIFY_SCRATCH/home

seed_paper() {
  mkdir -p "$(dirname "$1")"
  if [ -f "$PAPER_SRC/SKILL.md" ]; then
    cp -R "$PAPER_SRC" "$1"
  else
    mkdir -p "$1/author_profile" "$1/writing_checklists"
    printf -- '---\nname: paper-writing\ndescription: Write research papers in the author voice.\n---\nRead author_profile/voice.md first.\n' >"$1/SKILL.md"
    printf 'Short sentences. No hedging.\n' >"$1/author_profile/voice.md"
    printf -- '- State the gap in the first paragraph.\n' >"$1/writing_checklists/intro.md"
  fi
}

seed_notes() {
  mkdir -p "$1"
  printf -- '---\nname: scratch-notes\ndescription: Notes the user owns and never flagged auto-update.\n---\nOriginal notes.\n' >"$1/SKILL.md"
}

folder_diff() { diff -r "$1" "$2" >"$3" 2>&1; }

feature_adopt() {
  echo "== adopt, link into both agents, snapshot before the edit, restore, read-only"
  local base=$MISHU_VERIFY_SCRATCH folder pristine notes real_before real_after
  folder=$base/zcode/skills/paper-writing
  pristine=$base/pristine/paper-writing
  notes=$base/zcode/skills/scratch-notes
  real_before=$MISHU_VERIFY_EVID/real-paper-writing-diff-before.txt
  real_after=$MISHU_VERIFY_EVID/real-paper-writing-diff-after.txt
  if [ -d "$PAPER_SRC" ] && [ -d "$PAPER_BACKUP" ]; then
    folder_diff "$PAPER_SRC" "$PAPER_BACKUP" "$real_before"
    [ ! -s "$real_before" ] && ok "the real paper-writing folder is byte-identical to its backup before the run" || bad "the real folder differs from its backup before the run" "$(head -c 200 "$real_before")"
  fi
  seed_paper "$folder"
  mkdir -p "$(dirname "$pristine")"
  cp -R "$folder" "$pristine"
  seed_notes "$notes"
  mkdir -p "$HOME_DIR/.claude/state" "$HOME_DIR/.claude/skills" "$HOME_DIR/.agents/skills/occupied-adopt"
  printf '{"paper-writing":{"created_by":"user","auto_update":true}}\n' >"$HOME_DIR/.claude/state/skill-provenance.json"
  ln -s "$notes" "$HOME_DIR/.claude/skills/scratch-notes"
  echo mine >"$HOME_DIR/.agents/skills/occupied-adopt/SKILL.md"
  call POST /api/skill-review/settings '{"threshold":2}' >/dev/null

  local real got id before
  real=$(cd "$folder" && pwd -P)
  got=$(call POST /api/skill-review/adopt "$(jq -n --arg p "$folder" '{path: $p}')")
  expect "adopting the folder by path lists it with its real path and the owner from the registry" --arg r "$real" '.skill | .name == "paper-writing" and .adoptedFrom == $r and .owner == "user" and .autoUpdate and .ownerFrom == "user-registry"' "$got"
  [ "$(readlink "$MISHU_VERIFY_DATA/skills/paper-writing")" = "$real" ] && ok "the library entry is a link to the real folder" || bad "library entry" "$(ls -l "$MISHU_VERIFY_DATA/skills" | head -5)"
  local agent_folder
  for agent_folder in "$HOME_DIR/.claude/skills" "$HOME_DIR/.agents/skills"; do
    [ "$(cd "$agent_folder/paper-writing" && pwd -P)" = "$real" ] && ok "$(basename "$(dirname "$agent_folder")")/skills/paper-writing reads the real folder" || bad "no link in $agent_folder" "$(ls -l "$agent_folder" | head -5)"
  done
  got=$(call POST /api/skill-review/adopt "$(jq -n --arg p "$folder" '{path: $p}')")
  expect "adopting the same folder again is accepted and changes nothing" '.skill.name == "paper-writing"' "$got"
  got=$(EXPECT=400 call POST /api/skill-review/adopt "$(jq -n --arg p "$base/zcode" '{path: $p}')")
  expect "a folder with no SKILL.md is refused" '.error.code == "bad-request"' "$got"

  call POST /api/skill-review/adopt "$(jq -n --arg p "$notes" '{path: $p}')" >/dev/null
  got=$(call GET /api/skill-review/skills)
  expect "a link that already reaches the same folder is not reported as blocked, and the user's link stays" '.skills | map(select(.name=="scratch-notes"))[0] | .blockedIn == [] and .ownerFrom == "mishu" and (.autoUpdate | not)' "$got"
  [ "$(readlink "$HOME_DIR/.claude/skills/scratch-notes")" = "$notes" ] && ok "the user's own link was left as it was" || bad "user link changed" ""
  mkdir -p "$base/zcode/skills/occupied-adopt"
  printf -- '---\nname: occupied-adopt\n---\nother\n' >"$base/zcode/skills/occupied-adopt/SKILL.md"
  call POST /api/skill-review/adopt "$(jq -n --arg p "$base/zcode/skills/occupied-adopt" '{path: $p}')" >/dev/null
  expect "a different folder of the same name is reported blocked and left alone" --arg f "$HOME_DIR/.agents/skills" '.skills | map(select(.name=="occupied-adopt"))[0].blockedIn == [$f]' "$(call GET /api/skill-review/skills)"
  [ "$(cat "$HOME_DIR/.agents/skills/occupied-adopt/SKILL.md")" = mine ] && ok "the folder of the user was not replaced" || bad "the user folder was replaced" ""

  id=$(new_session); before=$(log_len)
  "$S/plan.sh" paper-writing/author_profile/voice.md $'Never open with "In this paper".\n' >/dev/null
  turn "$id" "tools 1 writeskill $base/paper/main.tex"
  "$S/wait-log.sh" $((before + 1)) 25 >/dev/null
  expect "a review of a .tex session patched paper-writing" '.entries[-1] | .outcome.kind == "patched" and .outcome.skills == ["paper-writing"]' "$(log)"
  grep -q 'Never open with' "$folder/author_profile/voice.md" && ok "the edit landed in the adopted folder itself" || bad "adopted folder not edited" ""
  got=$(call GET /api/skill-review/snapshots)
  expect "one copy was kept, for this session, before the review" --arg i "$id" '.snapshots | length == 1 and .[0].skill == "paper-writing" and .[0].session == $i and .[0].reason == "review"' "$got"
  local snap_id snap_dir
  snap_id=$(echo "$got" | jq -r '.snapshots[0].id')
  snap_dir=$MISHU_VERIFY_DATA/skill-snapshots/paper-writing/$snap_id/skill
  folder_diff "$pristine" "$snap_dir" "$MISHU_VERIFY_EVID/snapshot-vs-pristine.txt"
  [ ! -s "$MISHU_VERIFY_EVID/snapshot-vs-pristine.txt" ] && ok "the copy is the folder as it was before the review" || bad "the copy differs from the original" "$(head -c 200 "$MISHU_VERIFY_EVID/snapshot-vs-pristine.txt")"

  before=$(log_len)
  "$S/plan.sh" paper-writing/author_profile/voice.md $'Second edit in the same session.\n' >/dev/null
  turn "$id" 'tools 2'
  "$S/wait-log.sh" $((before + 1)) 25 >/dev/null
  expect "a second review in the same session keeps no second copy" '.snapshots | length == 1' "$(call GET /api/skill-review/snapshots)"

  got=$(call POST /api/skill-review/snapshots/restore "$(jq -n --arg s paper-writing --arg i "$snap_id" '{skill: $s, id: $i}')")
  expect "restoring answers with the copy and a backup of what was there" '.restored.reason == "review" and .backup.reason == "before-restore"' "$got"
  folder_diff "$pristine" "$folder" "$MISHU_VERIFY_EVID/restored-vs-pristine.txt"
  [ ! -s "$MISHU_VERIFY_EVID/restored-vs-pristine.txt" ] && ok "after the restore the adopted folder is byte-identical to the original" || bad "restore left differences" "$(head -c 200 "$MISHU_VERIFY_EVID/restored-vs-pristine.txt")"
  expect "the restore left its own copy in the list" '.snapshots | length == 2 and .[0].reason == "before-restore"' "$(call GET /api/skill-review/snapshots)"

  before=$(log_len)
  id=$(new_session)
  "$S/plan.sh" scratch-notes/SKILL.md $'---\nname: scratch-notes\n---\nchanged by the review\n' >/dev/null
  turn "$id" 'tools 3'
  "$S/wait-log.sh" $((before + 1)) 25 >/dev/null
  expect "a skill that is in no registry is proposed, not changed" '.entries[-1] | .outcome.kind == "proposed" and .outcome.skills == ["scratch-notes"]' "$(log)"
  grep -q 'Original notes' "$notes/SKILL.md" && ok "the read-only adopted folder is unchanged" || bad "read-only folder changed" "$(cat "$notes/SKILL.md")"
  expect "no copy is kept for a skill the review may not edit" '.snapshots | map(select(.skill=="scratch-notes")) | length == 0' "$(call GET /api/skill-review/snapshots)"

  got=$(call DELETE /api/skill-review/adopted/scratch-notes)
  expect "stopping use of an adopted skill answers released" '.released == "scratch-notes"' "$got"
  [ -f "$notes/SKILL.md" ] && ok "its folder is untouched" || bad "folder gone" ""
  [ "$(readlink "$HOME_DIR/.claude/skills/scratch-notes")" = "$notes" ] && ok "the user's own link to it is still there" || bad "user link gone" ""
  [ ! -e "$HOME_DIR/.agents/skills/scratch-notes" ] && ok "the link the app made in the other agent folder is gone" || bad "stale link" ""

  if [ -d "$PAPER_SRC" ] && [ -d "$PAPER_BACKUP" ]; then
    folder_diff "$PAPER_SRC" "$PAPER_BACKUP" "$real_after"
    [ ! -s "$real_after" ] && ok "the real paper-writing folder is byte-identical to its backup after the run" || bad "the real folder changed during the run" "$(head -c 200 "$real_after")"
  else
    echo "SKIP  real folder diff: set MISHU_PAPER_WRITING_SRC and MISHU_PAPER_WRITING_BACKUP (a fixture copy was used)"
  fi
}

agents_list() {
  local skill=$1 base=$MISHU_VERIFY_SCRATCH out seen_file project
  project=$base/project
  mkdir -p "$project" "$HOME_DIR/Library" "$HOME_DIR/.codex"
  [ -d "$project/.git" ] || git -C "$project" init -q
  [ -e "$HOME_DIR/Library/Keychains" ] || { [ -e "$HOME/Library/Keychains" ] && ln -s "$HOME/Library/Keychains" "$HOME_DIR/Library/Keychains"; }
  [ -e "$HOME_DIR/.codex/auth.json" ] || { [ -e "$HOME/.codex/auth.json" ] && ln -s "$HOME/.codex/auth.json" "$HOME_DIR/.codex/auth.json"; }
  local pairs=() pair
  while IFS= read -r pair; do pairs+=("$pair"); done < <(isolation_cli env "$base")
  seen_file=$MISHU_VERIFY_EVID/agents-seen.jsonl
  local agent
  for agent in claude codex; do
    out=$(cd "$REPO" && env "${pairs[@]}" BUN_INSTALL_CACHE_DIR="$REPO/.scratch/bun-cache" node .claude/skills/verify-mishu-skill-review/scripts/skills-seen.ts "$agent" "$project" "$skill" 2>/dev/null)
    echo "$out" >>"$seen_file"
    expect "$agent lists $skill from the folder the app linked" '.seen | length >= 1' "$out"
  done
}

feature_lists() {
  echo "== Claude and Codex list the adopted skill"
  agents_list paper-writing
}

ugit() {
  GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null GIT_AUTHOR_NAME=Upstream GIT_AUTHOR_EMAIL=upstream@example.test GIT_COMMITTER_NAME=Upstream GIT_COMMITTER_EMAIL=upstream@example.test git "$@"
}

skill_md() { printf -- '---\nname: %s\ndescription: %s skill.\n%s---\n%s\n' "$1" "$1" "${3:-}" "$2"; }

upstream_push() {
  ugit -C "$WORK" add -A && ugit -C "$WORK" commit -q -m "$1" && ugit -C "$WORK" push -q origin HEAD:main && ugit -C "$WORK" rev-parse HEAD
}

feature_sources() {
  echo "== skill sources: pull only"
  local base=$MISHU_VERIFY_SCRATCH remote clone head got id before
  remote=$base/remote/upstream.git
  WORK=$base/remote/work
  clone=$MISHU_VERIFY_DATA/skill-sources/upstream
  guard_user_folders before
  ugit init -q --bare --initial-branch=main "$remote"
  ugit clone -q "$remote" "$WORK" 2>/dev/null
  mkdir -p "$WORK/skills/alpha-skill" "$WORK/skills/beta-skill"
  skill_md alpha-skill 'Alpha v1.' >"$WORK/skills/alpha-skill/SKILL.md"
  skill_md beta-skill 'Beta v1.' $'requires: [sh, no-such-tool-xyz]\n' >"$WORK/skills/beta-skill/SKILL.md"
  printf '# Pack\n\n## Requirements\n\n- Python 3\n' >"$WORK/README.md"
  head=$(upstream_push first)
  echo "keep" >"$MISHU_VERIFY_DATA/sentinel.txt"
  call POST /api/skill-review/settings '{"threshold":2}' >/dev/null

  got=$(call POST /api/skill-review/sources "$(jq -n --arg u "$remote" '{url: $u, name: "upstream"}')")
  expect "adding a source clones it, links both skills and reports the commit" --arg h "$head" '.source | .name == "upstream" and .status == "current" and .commit == $h and .branch == null and .subfolder == "skills" and (.skills | length == 2) and ([.skills[].linked] | all)' "$got"
  expect "its requirements show python and sh found and the made-up tool missing, with who needs them" '.source.requirements | map({(.tool): .found}) | add == {"no-such-tool-xyz": false, "python": true, "sh": true}' "$got"
  case "$(git -C "$clone" config remote.origin.pushurl)" in disabled://*) ok "git config remote.origin.pushurl of the clone is disabled" ;; *) bad "pushurl of the clone" "$(git -C "$clone" config remote.origin.pushurl)" ;; esac
  [ "$(readlink "$LIB/alpha-skill")" = "$(cd "$clone/skills/alpha-skill" && pwd -P)" ] && ok "the library entry is a link into Mishu's clone" || bad "library link" "$(ls -l "$LIB" | head -5)"
  local folder
  for folder in "$HOME_DIR/.claude/skills" "$HOME_DIR/.agents/skills"; do
    grep -q 'Alpha v1' "$folder/alpha-skill/SKILL.md" && ok "$(basename "$(dirname "$folder")")/skills/alpha-skill reads the source's file" || bad "no link in $folder" "$(ls -l "$folder" | head -5)"
  done
  [ "${1:-}" = lists ] && agents_list alpha-skill
  expect "the skill table shows it as the source's, read-only" '.skills | map(select(.name=="alpha-skill"))[0] | .ownerFrom == "source" and .source == "upstream" and .owner == "user" and (.autoUpdate | not)' "$(call GET /api/skill-review/skills)"
  got=$(EXPECT=400 call POST /api/skill-review/skills/alpha-skill '{"autoUpdate":true}')
  expect "auto-update cannot be switched on for a source skill" '.error.code == "bad-request"' "$got"
  got=$(EXPECT=400 call POST /api/skill-review/sources "$(jq -n '{url: "https://ghp_secret@github.com/a/b.git"}')")
  expect "a URL with a token in it is refused" '.error.message | test("password or token")' "$got"

  skill_md alpha-skill 'Alpha v2.' >"$WORK/skills/alpha-skill/SKILL.md"
  mkdir -p "$WORK/skills/gamma-skill"; skill_md gamma-skill 'Gamma v1.' >"$WORK/skills/gamma-skill/SKILL.md"
  head=$(upstream_push second)
  got=$(call POST /api/skill-review/sources/upstream/sync)
  expect "Sync fast-forwards to the new commit" --arg h "$head" '.source | .commit == $h and .status == "current" and (.skills | map(.name) == ["alpha-skill","beta-skill","gamma-skill"])' "$got"
  for folder in "$HOME_DIR/.claude/skills" "$HOME_DIR/.agents/skills"; do
    grep -q 'Alpha v2' "$folder/alpha-skill/SKILL.md" && [ -f "$folder/gamma-skill/SKILL.md" ] && ok "$(basename "$(dirname "$folder")")/skills holds the edited skill and the new one" || bad "agent folder after the sync" "$folder"
  done
  rm -rf "$WORK/skills/beta-skill"
  head=$(upstream_push 'remove beta')
  call POST /api/skill-review/sources/upstream/sync >/dev/null
  [ ! -e "$LIB/beta-skill" ] && [ ! -e "$HOME_DIR/.claude/skills/beta-skill" ] && [ ! -e "$HOME_DIR/.agents/skills/beta-skill" ] && ok "a skill removed upstream is unlinked from the library and from both agent folders" || bad "beta-skill is still linked" "$(ls -l "$LIB" | head -8)"

  mkdir -p "$LIB/own-skill"; skill_md own-skill 'Mine.' >"$LIB/own-skill/SKILL.md"
  mkdir -p "$WORK/skills/own-skill"; skill_md own-skill 'Theirs.' >"$WORK/skills/own-skill/SKILL.md"
  head=$(upstream_push 'add own-skill')
  got=$(call POST /api/skill-review/sources/upstream/sync)
  expect "a skill of the same name that the user already has is shown as a conflict" '.source.skills | map(select(.name=="own-skill"))[0] | .linked == false and (.conflict | test("already a skill in your library"))' "$got"
  grep -q Mine "$LIB/own-skill/SKILL.md" && [ ! -L "$LIB/own-skill" ] && ok "the user's own skill was not replaced" || bad "own-skill was replaced" ""

  echo 'my local line' >>"$clone/skills/alpha-skill/SKILL.md"
  skill_md alpha-skill 'Alpha v3.' >"$WORK/skills/alpha-skill/SKILL.md"
  head=$(upstream_push third)
  got=$(call POST /api/skill-review/sources/upstream/sync)
  expect "a clone with local changes is not touched and shows dirty and behind" '.source | .status == "dirty" and .behind == 1' "$got"
  grep -q 'my local line' "$clone/skills/alpha-skill/SKILL.md" && ! grep -q 'Alpha v3' "$clone/skills/alpha-skill/SKILL.md" && ok "the local change is still there and the new commit is not applied" || bad "dirty clone was touched" ""
  got=$(EXPECT=400 call POST /api/skill-review/sources/upstream/reset '{}')
  expect "Reset without the confirm is refused" '.error.code == "bad-request"' "$got"
  got=$(call POST /api/skill-review/sources/upstream/reset '{"confirm":true}')
  expect "Reset to remote, confirmed, returns the clone to the remote commit" --arg h "$head" '.source | .status == "current" and .commit == $h' "$got"
  grep -q 'Alpha v3' "$clone/skills/alpha-skill/SKILL.md" && ! grep -q 'my local line' "$clone/skills/alpha-skill/SKILL.md" && ok "the clone holds the remote's file" || bad "reset left the local line" ""

  ugit -C "$clone" commit -q --allow-empty -m 'a local commit'
  skill_md alpha-skill 'Alpha v4.' >"$WORK/skills/alpha-skill/SKILL.md"
  head=$(upstream_push fourth)
  got=$(call POST /api/skill-review/sources/upstream/sync)
  expect "a diverged clone is not touched and shows diverged, one ahead and one behind" '.source | .status == "diverged" and .ahead == 1 and .behind == 1' "$got"
  [ "$(ugit -C "$remote" rev-parse main)" = "$head" ] && ok "the upstream branch is still the commit the harness pushed: Mishu pushed nothing" || bad "upstream main moved" "$(ugit -C "$remote" rev-parse main)"
  call POST /api/skill-review/sources/upstream/reset '{"confirm":true}' >/dev/null
  [ "$(ugit -C "$clone" rev-parse HEAD)" = "$head" ] && ok "after Reset the clone is at the remote commit and the local commit is gone" || bad "clone head" "$(ugit -C "$clone" rev-parse HEAD)"

  local id before_head sum_before
  id=$(new_session); before=$(log_len); before_head=$(ugit -C "$clone" rev-parse HEAD)
  sum_before=$(shasum -a 256 "$clone/skills/alpha-skill/SKILL.md")
  "$S/plan.sh" alpha-skill/SKILL.md $'---\nname: alpha-skill\n---\nthe review rewrote this\n' >/dev/null
  turn "$id" 'tools 3'
  "$S/wait-log.sh" $((before + 1)) 25 >/dev/null
  expect "a review that writes into a source skill anyway is refused and proposed" '.entries[-1] | .outcome.kind == "proposed" and .outcome.skills == ["alpha-skill"]' "$(log)"
  [ -z "$(ugit -C "$clone" status --porcelain)" ] && [ "$(ugit -C "$clone" rev-parse HEAD)" = "$before_head" ] && [ "$(shasum -a 256 "$clone/skills/alpha-skill/SKILL.md")" = "$sum_before" ] && ok "after the review the clone is clean, at the same commit, with the same file" || bad "the review touched the source" "$(ugit -C "$clone" status --porcelain)"
  [ "$(ugit -C "$clone" rev-list --count HEAD)" = "$(ugit -C "$remote" rev-list --count main)" ] && ok "the clone holds no commit that the remote lacks: Mishu committed nothing" || bad "commit counts differ" ""
  "$S/plan.sh" clear >/dev/null

  mkdir -p "$base/data-outside"; echo "keep" >"$base/data-outside/file.txt"
  got=$(call DELETE /api/skill-review/sources/upstream)
  expect "Remove answers removed" '.removed == "upstream"' "$got"
  [ ! -e "$clone" ] && [ -z "$(ls -A "$MISHU_VERIFY_DATA/skill-sources")" ] && ok "Mishu's clone is deleted" || bad "clone still there" "$(ls "$MISHU_VERIFY_DATA/skill-sources")"
  [ ! -e "$LIB/alpha-skill" ] && [ ! -e "$HOME_DIR/.claude/skills/alpha-skill" ] && [ ! -e "$HOME_DIR/.agents/skills/gamma-skill" ] && ok "its skills are unlinked from the library and both agent folders" || bad "links remain" "$(ls -l "$LIB")"
  grep -q Mine "$LIB/own-skill/SKILL.md" && [ -f "$MISHU_VERIFY_DATA/sentinel.txt" ] && [ -f "$base/data-outside/file.txt" ] && ok "the user's skill and files outside the source folder are intact" || bad "something outside was deleted" ""
  [ -d "$remote" ] && [ "$(ugit -C "$remote" rev-parse main)" = "$head" ] && ok "the remote repository is untouched" || bad "remote changed" ""
  expect "no sources are listed" '.sources == []' "$(call GET /api/skill-review/sources)"
  guard_user_folders after
}

feature_pi() {
  echo "== a Pi session: review at the threshold, the skill reaches Pi's folders and the next Pi session"
  guard_user_folders before
  local home=$MISHU_VERIFY_SCRATCH/home name=pi-probe body
  body=$(printf -- '---\nname: %s\ndescription: Probe skill for Pi.\n---\n\nPi probe body.\n' "$name")
  local prompt
  prompt=$(jq -n --arg lib "$LIB" --arg name "$name" --arg body "$body" '"Review {toolCalls} calls.\ncall-tool write " + ({path: ($lib + "/" + $name + "/SKILL.md"), content: $body} | tojson)')
  call POST /api/skill-review/settings "$(jq -n --argjson p "$prompt" '{threshold:3, style:"inline", waitUntilIdle:false, prompt:$p}')" >/dev/null
  expect "publishTo holds the Pi agent folder of the run, which PI_CODING_AGENT_DIR points at" --arg pi "$home/.pi/agent/skills" '.settings.publishTo | index($pi) != null' "$(call GET /api/skill-review/settings)"
  local frame; frame=$(curl -sN -m 3 "$MISHU_VERIFY_URL/api/events" 2>/dev/null | awk '/^event: skill-review/{f=1;next} f&&/^data: /{sub(/^data: /,"");print;exit}')
  expect "the skill-review stream names the folders each agent reads, Pi from its agent folder and the shared one" --arg pi "$home/.pi/agent/skills" --arg shared "$home/.agents/skills" '.agentFolders | map(select(.agent=="pi"))[0].reads == [$pi, $shared]' "$frame"
  local id before; id=$(call POST /api/sessions '{"agent":"pi","cwd":"/tmp","title":"pi review probe"}' | jq -r .id); before=$(log_len)
  for n in 1 2 3; do turn "$id" "call-tool read {\"path\":\"/tmp/pi-probe-$n\"}"; done
  "$S/wait-log.sh" $((before + 1)) 25 >/dev/null
  expect "an inline review ran in the Pi session and saved the skill" --arg id "$id" '.entries[-1] | .session == $id and .agent == "pi" and .style == "inline" and .outcome.kind == "saved" and .outcome.skills == ["pi-probe"]' "$(log)"
  [ "$(rows "$id")" = 1 ] && ok "the Pi transcript holds one review row" || bad "review row count" "$(rows "$id")"
  grep -q 'Pi probe body' "$LIB/$name/SKILL.md" && ok "the skill is in the library" || bad "library file missing" ""
  for folder in .claude/skills .agents/skills .pi/agent/skills; do
    [ "$(readlink "$home/$folder/$name")" = "$LIB/$name" ] && ok "linked into $folder" || bad "no link in $folder" "$(ls -l "$home/$folder" 2>&1 | head -3)"
  done
  "$S/wait-status.sh" "$id" idle 20 >/dev/null
  turn "$id" "/skill:$name now"
  jq -s -e --arg n "skill:$name" '[.[] | select(.kind=="commands") | .commands[].name] | index($n) != null' "$MISHU_VERIFY_DATA/sessions/$id.events.jsonl" >/dev/null && ok "the running Pi session was told about the new skill" || bad "no commands update in the reviewed session" ""
  jq -s -e '[.[] | select(.kind=="assistant")] | last | .text | contains("Pi probe body")' "$MISHU_VERIFY_DATA/sessions/$id.events.jsonl" >/dev/null && ok "the reviewed session expanded /skill:$name on its next message, with no restart" || bad "skill not expanded in the running session" "$(jq -s -r '[.[] | select(.kind=="assistant")] | last | .text' "$MISHU_VERIFY_DATA/sessions/$id.events.jsonl" | head -c 200)"
  local second; second=$(call POST /api/sessions '{"agent":"pi","cwd":"/tmp","title":"second pi session"}' | jq -r .id)
  sleep 1
  jq -s -e --arg n "skill:$name" '[.[] | select(.kind=="commands") | .commands[].name] | index($n) != null' "$MISHU_VERIFY_DATA/sessions/$second.events.jsonl" >/dev/null && ok "a new Pi session lists /skill:$name in its slash commands" || bad "new Pi session does not list the skill" ""
  turn "$second" "/skill:$name use it"
  jq -s -e '[.[] | select(.kind=="assistant")] | last | .text | contains("Pi probe body")' "$MISHU_VERIFY_DATA/sessions/$second.events.jsonl" >/dev/null && ok "the new Pi session loads and uses the skill" || bad "new Pi session did not use the skill" ""

  echo "-- fork style"
  local fork_name=pi-probe-fork fbody fprompt
  fbody=$(printf -- '---\nname: %s\ndescription: Forked probe for Pi.\n---\n\nForked body.\n' "$fork_name")
  fprompt=$(jq -n --arg lib "$LIB" --arg name "$fork_name" --arg body "$fbody" '"Review {toolCalls} calls.\ncall-tool write " + ({path: ($lib + "/" + $name + "/SKILL.md"), content: $body} | tojson)')
  call POST /api/skill-review/settings "$(jq -n --argjson p "$fprompt" '{style:"fork", prompt:$p}')" >/dev/null
  local fid; fid=$(call POST /api/sessions '{"agent":"pi","cwd":"/tmp","title":"pi fork review probe"}' | jq -r .id); before=$(log_len)
  for n in 1 2 3; do turn "$fid" "call-tool read {\"path\":\"/tmp/pi-fork-$n\"}"; done
  "$S/wait-log.sh" $((before + 1)) 25 >/dev/null
  expect "a fork review ran for the Pi session and saved the skill" --arg id "$fid" '.entries[-1] | .session == $id and .agent == "pi" and .style == "fork" and .outcome.kind == "saved"' "$(log)"
  [ "$(rows "$fid")" = 0 ] && ok "no review row in the Pi transcript for a fork review" || bad "review row in transcript" ""
  [ "$(readlink "$home/.pi/agent/skills/$fork_name")" = "$LIB/$fork_name" ] && ok "the forked skill is linked into Pi's folder" || bad "no link" ""
  guard_user_folders after
}

case "${1:-}" in
  pi) feature_pi ;;
  basic) feature_settings; feature_threshold; feature_reset; feature_ownership; feature_limits; feature_fallback ;;
  fork) call POST /api/skill-review/settings '{"threshold":3}' >/dev/null; feature_fork; feature_wait; feature_cancel ;;
  fallback) feature_idle_fallback ;;
  adopt) feature_adopt ;;
  lists) feature_adopt; feature_lists ;;
  sources) feature_sources ;;
  sources-lists) feature_sources lists ;;
  *) echo "usage: drive.sh pi|basic|fork|fallback|adopt|lists|sources|sources-lists" >&2; exit 2 ;;
esac
echo "$pass passed, $failed failed" | tee "$MISHU_VERIFY_EVID/drive-$1.txt"
[ "$failed" = 0 ]
