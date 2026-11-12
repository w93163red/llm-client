# Real agents

The skill review runs against the real Claude Code and Codex adapters. It proves four things per agent: an inline review writes a skill, a fork review writes another, both skills are linked into the folders the agent reads, and an agent in a new session finds and loads the first one. It spends the user's quota, so it never runs unless `MISHU_REAL_REVIEW=1` is set.

## Sub-features

- `real-inline` makes a session work (one shell command), lets the inline review run in the same session, and checks the log entry (`inline`, `saved`), the library file, the review row in the session and the links.
- `real-fork` starts a new session that must answer with the codeword stored in the inline skill, then lets the fork review run, and checks the log entry (`fork`, `saved`), that the review row is absent from the session, the library file and the links.
- `real-pickup` checks that a new session lists the skill (no turn) and that the agent's answer holds the random codeword that only the skill file contains.
- `rehearsal` runs the same script for the `fake` agent, with the review plan standing in for the model, so the script can be tried without quota.

## How to get to it (user POV)

- Settings > Skills: switch the review on, choose Inline or Background fork. The agent loads the written skills from `~/.claude/skills` or `~/.agents/skills` in its next session.

## Driving it with curl helpers

- Rehearsal: `$S/launch.sh --fork && $S/real-review.sh fake && $S/cleanup.sh`. Expect `0 failed`.
- Real: `export MISHU_REAL_REVIEW=1; $S/launch.sh --real --fork` (add `--real-folders` with `MISHU_VERIFY_REAL_FOLDERS=1` to let the agents see the skills), then `$S/real-review.sh claude` and, after `$S/cleanup.sh`, a fresh launch and `$S/real-review.sh codex`. One agent is four turns: work, inline review, use, fork review. `launch.sh --real` sets `CODEX_CONFIG` to `gpt-6-luna` with low effort unless it is already set. `MISHU_REVIEW_TURN_SECONDS` bounds one wait (300).
- Evidence: `real-review-<agent>-summary.txt` (PASS and FAIL lines), `-log-1.json` and `-log-2.json`, the two session transcripts, the library copy, `-seen.jsonl` and `-folders.txt`.

## Gotchas

- A real run publishes into scratch folders, so a real agent cannot list the written skills, and `real-review.sh` skips the checks that need it. `MISHU_VERIFY_REAL_FOLDERS=1 launch.sh --real --real-folders` links the skills into the user's real agent folders on purpose. `real-review.sh` removes its links when it ends, before `cleanup.sh` deletes the scratch library. After a killed run, remove `mishu-rr-*` links from `~/.claude/skills` and `~/.agents/skills` by hand.
- The run replaces the review prompt with one that names the skill and its content, because a default review may rightly decide nothing is worth saving. The path from threshold to the written, linked and loaded skill is the real one.
- Permission requests of the work turns and of the inline review are answered Allow once by the script. The fork review is decided by the plugin (library writes only).
