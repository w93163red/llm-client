# Run styles

A review runs inline (a follow-up prompt in the same session) or in the background, in a fork when the agent supports `session/fork`, else in a fresh session given a digest. Background reviews wait until every agent is idle, with a fallback.

## Sub-features

- `style-fork` uses `session/fork`, keeps the review out of the user's transcript, and logs style `fork`.
- `style-fresh` logs style `fresh` when the agent does not advertise fork.
- `style-wait` queues a fork review while another session runs and runs it after.
- `style-fallback` runs it anyway after the idle fallback.
- `style-cancel` cancels a running fork review when the user sends a message, with the line `Skill review: cancelled`, and reviews again at the next turn end.

## How to get to it (user POV)

- Set `style` to `fork` and `waitUntilIdle` in the settings; the review is invisible apart from the log row.

## Driving it with curl helpers

- Fresh: launch `$S/launch.sh`, set `{"style":"fork","waitUntilIdle":false}`, trigger a review: `.entries[-1].style` is `fresh`.
- Fork, wait, cancel: `$S/launch.sh --fork --delay-ms 2500`, then `$S/drive.sh fork`.
- Fallback: `$S/launch.sh --fork --idle-ms 1000`, then `$S/drive.sh fallback`. The review runs while the `slow` session still has status `running`.

## Gotchas

- The inline style ignores wait until idle of other sessions, but an inline review of a session waits until that session's own turn has ended.
- A user message that arrives before an inline review sends its turn cancels it: the log line is `Skill review: cancelled` and the review is owed again at the next turn end.
- The capability comes from the agent's cached `initialize` answer. A session on an agent that never started in this data dir counts as not forkable.
