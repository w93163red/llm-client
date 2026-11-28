# Skill review verification map

Maintained source for verifying what a client can do with the self-improving skills feature. Read this index, then use the matching feature file.

## Baseline preconditions

- A run started with `scripts/launch.sh` (mode in each feature file) and checked with `scripts/doctor.sh`.
- `S=.claude/skills/verify-mishu-skill-review/scripts` and `. .scratch/verify-skill-review/current.env`.
- Each recipe makes its own sessions with the fake agent and `cwd` `/tmp`.

## Driving conventions

- The fake agent reads the prompt: `tools N` makes N completed tool calls; `writeskill <path>` writes that file as an edit; `slow` streams for about 2 s; `pong` replies.
- A prompt containing `[skill-review]` is the review. The fake agent then runs the run's plan (`plan.sh`), and answers `Nothing worth saving.` when there is none.
- A review changes the settings threshold only for the tests: drive.sh sets it to 3.
- Use `wait-status.sh` and `wait-log.sh` instead of fixed sleeps. The negative checks (no review) sleep 1 s once.

## Proof and skip reporting

- Keep the request, status and body from `call.sh`, plus the library files and `events.jsonl` that show the side effect.
- Report a path you could not reach with the command and the unmet precondition.

## Feature entry contract

Each feature file starts with an H1 and one paragraph, then exactly four H2 sections: `Sub-features`, `How to get to it (user POV)`, `Driving it with curl helpers`, `Gotchas`.

## Features

- [Settings](./settings.md): the Self-improvement settings data, the slot and the update route (basic).
- [Agent folders](./agent-folders.md): the skills folders Claude Code and Codex read, linking library skills into them, and the occupied-name case (basic, `skill-folders.sh`).
- [Pi sessions](./pi-sessions.md): the loop for a Pi session, the Pi folders, a running Pi session picking up a new skill (offline `launch.sh --pi && drive.sh pi`).
- [Real agents](./real-agents.md): inline and fork reviews with real Claude and Codex, and a new session loading what the review wrote (gated by `MISHU_REAL_REVIEW=1`).
- [Trigger](./trigger.md): counting, threshold, reset on a skill write, one review per turn (basic).
- [Run styles](./run-styles.md): inline, fork, the fresh-session fallback, wait until idle, idle fallback, cancel by a new message (basic, fork, fallback).
- [Ownership and limits](./ownership-and-limits.md): agent-owned versus user-owned skills, auto-update, size limits (basic).
- [Adopted skills](./adopted-skills.md): an external skill folder linked into the library and every agent home, the user's ownership registry, a copy kept before an edit and its restore, the writing-session prompt (basic offline `drive.sh adopt`, `drive.sh lists`).
- [Skill sources](./sources.md): skills pulled from a git repository into the library, fast-forward only, never pushed, read-only for the review, and the one real clone (offline `drive.sh sources`, `drive.sh sources-lists`, gated `real-source.sh`).
- [Double review](./double-review.md): whether the user's own Stop hook also runs under the Claude adapter, measured with a probe hook (`hook-probe.ts`, gated by `MISHU_REAL_REVIEW=1`).
