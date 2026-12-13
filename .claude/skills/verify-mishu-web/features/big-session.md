# Big session

A session whose event log is larger than the server's SSE backlog limit (16 MiB) opens like any other: the server replays the history with backpressure, compresses it with gzip when the browser accepts it, and folds the events a later event supersedes when the replay is long. The transcript shows the end of the conversation within the first second at 1x CPU.

## Sub-features

- `open` shows the last message of a 20 MB log, at its end, and keeps one session stream open: no reconnect loop (the failure this guards was a stream closed by the server before `synced`, reopened every 3 s, with an empty transcript).
- `narrow` shows the same session at 390x844.
- `first-open-perf` times a first open from a click on the session row to a settled transcript, at a chosen CPU throttle and network speed.

## How to get to it (user POV)

- Open a session that has run for a long time (hundreds of tool calls) from the sidebar.

## Driving it with drive.ts

Preconditions: a real or built run whose data dir holds the generated session.

- **Seed.** `node scripts/make-big-session.ts <dir>` writes `<dir>/sessions/<id>.json` and `.events.jsonl` (about 20 MB, 1500 tool calls with terminal output). Launch with `MISHU_VERIFY_SEED_DATA=<dir> MISHU_VERIFY_MODE=built scripts/launch.sh`. Without that session the scenario prints `SKIP`.
- **Run.** `node scripts/drive.ts "$RUN" real-big-session`.
- **Checks.** The last message is in `[data-testid="assistant-text"]`, the open took under 3 s, the transcript has `[data-anchor]` rows and sits at its end, the page holds one `/api/sessions/` EventSource and it is open 3.5 s later, and the last message is still shown at 390 px. Screenshots `real-big-session/desktop-1440x900.png` and `narrow-390x844.png`.
- **Timing.** `node scripts/first-open-perf.ts "$RUN" out.json <cpu-rate> <mbps or 0> <session-id>...` loads `#/new` fresh, clicks the session row and reports first rows, settled time, bytes received and the worst frame gap. `VIEWPORT=390x844` and `SHOT_DIR=<dir>` are optional. Use real long sessions copied into `MISHU_VERIFY_SEED_DATA` for the numbers in `docs/decisions.md`.

## Gotchas

- Chrome 1x on this Mac settles the generated session in about 0.3 s, so the 3 s budget only catches a regression to a stalled or looping stream, not a small slowdown. Use `first-open-perf.ts` with a 4x throttle for that.
- A run launched on a build from before the fix fails the first check after 15 s, with an empty transcript.
