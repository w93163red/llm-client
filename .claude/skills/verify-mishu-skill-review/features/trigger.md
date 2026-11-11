# Trigger

The app counts tool calls per session. When a turn ends with the count at or above the threshold, one review starts. A skill write resets the count and a review never starts another review.

## Sub-features

- `trigger-threshold` starts no review below the threshold and one at it.
- `trigger-reset` restarts the count after the agent writes into the library.
- `trigger-once` ends the review turn and the next turn without a second review.
- `trigger-state` shows the review row in the transcript for inline runs and a log line `Skill review: ...`.

## How to get to it (user POV)

- Work in a session until the threshold. `GET /api/skill-review/log?session=<id>` lists reviews; `GET /api/skill-review/state` shows the queue.

## Driving it with curl helpers

Launch: `$S/launch.sh`; threshold 3 (set by `$S/call.sh POST /api/skill-review/settings '{"threshold":3}'`).

- Create a session, then `tools 2` and wait idle: the log has no entry after 1 s. `tools 1`: `wait-log.sh 1`; entry has `toolCalls` 3, `style` `inline`, `line` `Skill review: nothing saved`.
- `jq -s '[.[] | select(.kind=="user" and .text=="Skill review (automatic)")] | length' $MISHU_VERIFY_DATA/sessions/$ID.events.jsonl` is 1.
- Reset: `tools 2`, `writeskill $MISHU_VERIFY_DATA/skills/probe/SKILL.md`, `tools 2`: no review (4 calls would fire without the reset).
- `$S/drive.sh basic` covers all of it.

## Gotchas

- A cancelled turn never starts a review.
- Counts are rebuilt from the stored transcript after a restart.
- Only writes whose path is under the library reset the count.
