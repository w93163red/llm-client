#!/usr/bin/env bash
# Drives the file-snapshot cleanup through the real server with the fake agent: nine sessions over three working folders, deletes, an archived and an aged session, then a restart with the cleanup running every second.
# Launches its own server, with a cleanup every second after the restart, and removes it at the end.
set -uo pipefail
. "$(dirname "$0")/lib.sh"
need curl jq node git
S=$SKILL_DIR/scripts
export MISHU_FAKE_FORK=1
export MISHU_DEV_CHECKPOINT_CLEANUP_MS=3600000
cd "$REPO" || exit 1
LAUNCH_OUT=$(mktemp)
"$S/launch.sh" >"$LAUNCH_OUT" 2>&1 || { cat "$LAUNCH_OUT"; rm -f "$LAUNCH_OUT"; exit 1; }
cat "$LAUNCH_OUT"
rm -f "$LAUNCH_OUT"
load_state
OUT=$MISHU_VERIFY_EVID/checkpoint-cleanup.txt
init_checks "$OUT"
WORK=$MISHU_VERIFY_SCRATCH/work
EXP=$MISHU_VERIFY_SCRATCH/expected
CK=$MISHU_VERIFY_DATA/checkpoints
mkdir -p "$WORK/w1" "$WORK/w2" "$WORK/w3" "$EXP"
W1=$(cd "$WORK/w1" && pwd -P); W2=$(cd "$WORK/w2" && pwd -P); W3=$(cd "$WORK/w3" && pwd -P)
shadow() { echo "$CK/$(printf '%s' "$1" | shasum -a 1 | cut -d' ' -f1).git"; }
kib() { du -sk "$1" 2>/dev/null | cut -f1; }
sevents() { events "$1" "$2" >"$MISHU_VERIFY_EVID/$2.jsonl"; }
user_ids() { jq -rs '[.[] | select(.kind=="user")] | .[].id' "$MISHU_VERIFY_EVID/$1.jsonl"; }
branch() { api POST "/api/sessions/$1/branch" "$2"; }
preview() { api GET "/api/sessions/$1/branch-preview?userId=$2"; }

turn() { # session folder label k
  local id=$1 dir=$2 label=$3 k=$4
  head -c 110000 /dev/urandom | base64 >"$dir/data.bin"
  echo "$label-v$k" >"$dir/notes.txt"
  echo "$label-v$k $(shasum -a 256 <"$dir/data.bin" | cut -d' ' -f1)" >"$EXP/$label-$k"
  send_prompt "$id" '{"text":"pong"}'
  "$S/wait-status.sh" "$id" idle 60 >/dev/null
}
state_is() { # label k: notes.txt and data.bin of W1 equal the recorded state
  local want; want=$(cat "$EXP/$1-$2")
  [ "$(cat "$W1/notes.txt") $(shasum -a 256 <"$W1/data.bin" | cut -d' ' -f1)" = "$want" ]
}

idof() { local v=ID_$1; echo "${!v}"; }
for name in A1 A2 A3 A4 A5 A6; do eval "ID_$name=$(new_session fake "$W1" "$name")"; done
for name in B1 B2; do eval "ID_$name=$(new_session fake "$W2" "$name")"; done
eval "ID_C1=$(new_session fake "$W3" C1)"
check "nine sessions were created" test "$(for n in A1 A2 A3 A4 A5 A6 B1 B2 C1; do idof $n; done | rg -vc '^null$')" = 9

N=10
for k in $(seq 1 $N); do for name in A1 A2 A3 A4 A5 A6; do turn "$(idof $name)" "$W1" "$name" "$k"; done; done
for k in 1 2 3 4; do for name in B1 B2; do turn "$(idof $name)" "$W2" "$name" "$k"; done; done
for k in 1 2 3; do turn "$(idof C1)" "$W3" C1 "$k"; done
echo "turns done" | tee -a "$OUT"
for name in A1 A2 A3 A4 A5 A6 B1 B2 C1; do sevents "$(idof $name)" "src-$name"; done
check "every turn of A4 has a snapshot" test "$(jq -rs '[.[] | select(.kind=="checkpoint" and .snapshot!=null)] | length' "$MISHU_VERIFY_EVID/src-A4.jsonl")" = $N
check "the shadow folders exist for the three working folders" test "$(ls "$CK" | rg -c '\.git$')" = 3

# an undo point: a rewind of A4 with files, made from a known folder state
echo "UNDO-ME" >"$W1/notes.txt"; head -c 1000 /dev/urandom | base64 >"$W1/data.bin"
UNDO_NOTES=$(cat "$W1/notes.txt"); UNDO_DATA=$(shasum -a 256 <"$W1/data.bin" | cut -d' ' -f1)
read -ra A4U <<<"$(user_ids src-A4 | tr '\n' ' ')"
R1=$(branch "$(idof A4)" "$(jq -nc --arg u "${A4U[2]}" '{userId:$u,action:"rewind",files:"restore"}')" | jq -r .session.id)
check "a rewind of A4 with files made a branch with an undo snapshot" test -n "$R1" -a "$R1" != null
check "the folder is at A4 message 3 after that rewind" state_is A4 3

# a branch of A3 that carries A3's checkpoints, then A3 goes away
read -ra A3U <<<"$(user_ids src-A3 | tr '\n' ' ')"
R3=$(branch "$(idof A3)" "$(jq -nc --arg u "${A3U[5]}" '{userId:$u,action:"rewind",files:"keep"}')" | jq -r .session.id)
check "a branch R3 of A3 was made before message 6" test -n "$R3" -a "$R3" != null

for name in A1 A2 A3 B1 B2; do api DELETE "/api/sessions/$(idof $name)" >/dev/null; done
LISTED=$(api GET /api/sessions | jq -r '.sessions[].id')
check "five sessions were deleted" test "$(for n in A1 A2 A3 B1 B2; do rg -c "^$(idof $n)$" <<<"$LISTED" || echo 0; done | paste -sd+ - | bc)" = 0
rm -rf "$W3"
SIZE_BEFORE=$(kib "$CK")
echo "checkpoint store before cleanup: ${SIZE_BEFORE} KiB, $(find "$CK" -type f | wc -l | tr -d ' ') files" | tee -a "$OUT"

# archive A5 and age A6 on disk while the server is stopped, then start with the cleanup running every second
cat >"$MISHU_VERIFY_SCRATCH/edit.sh" <<EDIT
d=$MISHU_VERIFY_DATA/sessions
jq '.archivedAt="2026-11-01T00:00:00.000Z"' "\$d/$(idof A5).json" >"\$d/x.json" && mv "\$d/x.json" "\$d/$(idof A5).json"
jq '.createdAt="2026-09-01T00:00:00.000Z" | .updatedAt="2026-09-02T00:00:00.000Z"' "\$d/$(idof A6).json" >"\$d/x.json" && mv "\$d/x.json" "\$d/$(idof A6).json"
jq -c '.ts="2026-09-02T00:00:00.000Z"' "\$d/$(idof A6).events.jsonl" >"\$d/x.jsonl" && mv "\$d/x.jsonl" "\$d/$(idof A6).events.jsonl"
EDIT
MISHU_DEV_CHECKPOINT_CLEANUP_MS=1000 "$S/restart.sh" bash "$MISHU_VERIFY_SCRATCH/edit.sh" >/dev/null
load_state
LOG=$(ls -t "$MISHU_VERIFY_EVID"/server*.log | head -1)
for _ in $(seq 1 60); do rg -q '^checkpoints: ' "$LOG" && break; sleep 1; done
sleep 2
rg '^checkpoints: ' "$LOG" | tee -a "$OUT"
check "the server logged the size line of a cleanup" rg -q '^checkpoints: [0-9.]+ MB in [0-9]+ folder.*\(was [0-9.]+ MB\)' "$LOG"
check "the last-cleanup marker was written" test -s "$CK/last-cleanup"
SIZE_AFTER=$(kib "$CK")
echo "checkpoint store after cleanup: ${SIZE_AFTER} KiB, $(find "$CK" -type f | wc -l | tr -d ' ') files" | tee -a "$OUT"
check "the store shrank" test "$SIZE_AFTER" -lt "$SIZE_BEFORE"
check "the shadow folder of the deleted sessions (W2) is gone" test ! -e "$(shadow "$W2")"
check "the shadow folder of the deleted working folder (W3) is gone" test ! -e "$(shadow "$W3")"
check "the shadow folder of W1 is still there and git finds no damage in it" bash -c "git --git-dir='$(shadow "$W1")' fsck --no-dangling 2>&1 | rg -v '^notice' | wc -l | rg -q '^ *0$'"
check "no loose snapshot garbage is left: the store is packed" test "$(git --git-dir="$(shadow "$W1")" count-objects -v | awk '/^count:/{print $2}')" -lt 20

# every remaining rewind point restores, while the cleanup keeps running every second
sevents "$(idof A4)" A4-now
read -ra A4U <<<"$(user_ids A4-now | tr '\n' ' ')"
check "A4 still lists its ten messages" test "${#A4U[@]}" = $N
for k in $(seq 1 $N); do
  u=${A4U[$((k-1))]}
  P=$(preview "$(idof A4)" "$u")
  jq -e '.files.state=="restorable" or .files.state=="unchanged"' <<<"$P" >/dev/null && ok "A4 message $k previews as restorable" || bad "A4 message $k preview: $P"
  api POST "/api/sessions/$(idof A4)/branch" "$(jq -nc --arg u "$u" '{userId:$u,action:"rewind",files:"restore"}')" >/dev/null
  check "A4 message $k restored the exact files" state_is A4 "$k"
done

# the undo point of R1 survived
api POST "/api/sessions/$R1/branch/undo-files" >/dev/null
check "the undo of R1 still works after the cleanup" bash -c "[ \"\$(cat '$W1/notes.txt')\" = '$UNDO_NOTES' ] && [ \"\$(shasum -a 256 <'$W1/data.bin' | cut -d' ' -f1)\" = '$UNDO_DATA' ]"

# the carried checkpoints of the deleted source A3 still restore through R3
sevents "$R3" R3-now
read -ra R3U <<<"$(jq -rs '[.[] | select(.kind=="user" and .carried==true)] | .[].id' "$MISHU_VERIFY_EVID/R3-now.jsonl" | tr '\n' ' ')"
check "R3 carries five messages of the deleted A3" test "${#R3U[@]}" = 5
for k in 1 3 5; do
  api POST "/api/sessions/$R3/branch" "$(jq -nc --arg u "${R3U[$((k-1))]}" '{userId:$u,action:"rewind",files:"restore"}')" >/dev/null
  check "R3 carried message $k restores A3's files" state_is A3 "$k"
done

# the archived and the aged sessions lose the file restore and say so; the conversation rewind works
for name in A5 A6; do
  sevents "$(idof $name)" "$name-now"
  u=$(user_ids "$name-now" | sed -n 2p)
  P=$(preview "$(idof $name)" "$u")
  echo "$name preview: $P" | tee -a "$OUT"
  check "$name preview is unavailable and says the files were cleaned up" jq -e '.files.state=="unavailable" and (.files.why|test("cleaned up to save disk space"))' <<<"$P"
  check "$name rewind with files is refused with a conflict" test "$(EXPECT=409 "$S/call.sh" POST "/api/sessions/$(idof $name)/branch" "$(jq -nc --arg u "$u" '{userId:$u,action:"rewind",files:"restore"}')" >/dev/null 2>&1; echo $?)" = 0
  check "$name rewind of the conversation only still works" test "$(jq -r .session.id <<<"$(branch "$(idof $name)" "$(jq -nc --arg u "$u" '{userId:$u,action:"rewind",files:"keep"}')")")" != null
done

# a restart in between, then a new turn and a new rewind point
MISHU_DEV_CHECKPOINT_CLEANUP_MS=1000 "$S/restart.sh" >/dev/null
load_state
for k in 1 6 10; do
  u=${A4U[$((k-1))]}
  api POST "/api/sessions/$(idof A4)/branch" "$(jq -nc --arg u "$u" '{userId:$u,action:"rewind",files:"restore"}')" >/dev/null
  check "after a restart A4 message $k still restores" state_is A4 "$k"
done
turn "$(idof A4)" "$W1" A4 11
sevents "$(idof A4)" A4-new
NEW=$(user_ids A4-new | tail -1)
sleep 3
echo "extra" >"$W1/notes.txt"
api POST "/api/sessions/$(idof A4)/branch" "$(jq -nc --arg u "$NEW" '{userId:$u,action:"rewind",files:"restore"}')" >/dev/null
check "a snapshot taken after the cleanup restores" state_is A4 11
check "git still finds no damage in W1's shadow folder after more cleanups" bash -c "git --git-dir='$(shadow "$W1")' fsck --no-dangling 2>&1 | rg -v '^notice' | wc -l | rg -q '^ *0$'"
rg '^checkpoints: ' "$MISHU_VERIFY_EVID"/server*.log | tail -3 | tee -a "$OUT"

echo "failures: $FAILS" | tee -a "$OUT"
"$S/cleanup.sh" >/dev/null 2>&1
exit "$FAILS"
