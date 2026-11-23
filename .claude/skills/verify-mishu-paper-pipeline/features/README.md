# Mishu paper-pipeline verification map

This directory is the maintained source for verifying the paper-pipeline plugin's server side. Read this index, then the feature file that matches the change.

## Baseline preconditions

- A run started with `scripts/launch.sh` and checked with `scripts/doctor.sh`, all lines `ok`.
- Each flow starts its own run from its own upload. Never reuse a run from another flow.
- Never drive an instance that this verification run did not start.

## Driving conventions

- `S=.claude/skills/verify-mishu-paper-pipeline/scripts`, and `. .scratch/verify-paper-pipeline/current.env` gives `$MISHU_VERIFY_URL`, `$MISHU_VERIFY_EVID` and `$MISHU_VERIFY_SCRATCH`.
- Write `$MISHU_VERIFY_SCRATCH/scenario.json` before you start a run; the prompt hook reads it at every role prompt. It holds `canned_run.py`'s options (`ideas`, `spec`, `ablation`, `review`, `meta`, `method`, `scores`) and the maps `skip`, `broken` and `hold`, keyed by session key, for example `p0/limitations/r0/limitation-extractor`.
- The sessions a run started: the first line of each child of the run session's `delegation.prompt`, `Paper run step <session key> (<side>)`.
- Wait by polling `GET /api/paper/runs/:id` for `status` or a gate, never with a fixed sleep.

## Feature entry contract

Each feature file starts with an H1 and one paragraph on the user-visible behavior, then exactly four H2 sections in order: `Sub-features`, `How to get to it (user POV)`, `Driving it with curl helpers`, `Gotchas`.

## Features

- [Start and finish a run](./run.md) covers the upload, the run that always starts at the pipeline start, one assigned role session per step, the run view and the run chat's result messages.
- [Run views](./views.md) covers the two routes the client draws a run from, the status trajectory and the run's files, and the slots it contributes.
- [Back edges and the canned scenarios](./back-edges.md) covers both back edges (a win starts a new pass, a loss goes on or ends the run), each at most once, every `canned_run.py` option, and the trajectory route.
- [Gates](./gates.md) covers new data, a spent budget and changed inputs: each stops the run until the user answers through the gate route.
- [Stalled and invalid steps](./retries.md) covers a step whose sessions end without the artifact, and an artifact that fails its check.
- [Restart and disable](./durability.md) covers a SIGKILL in the middle of a step and the plugin turned off and on in the middle of a step: no step starts twice.
