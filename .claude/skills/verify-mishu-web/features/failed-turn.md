# Failed turn

When a prompt fails, the transcript ends with a red row that starts with `Turn failed.` and then the agent's message. The run goes idle with the outcome `failed`, so the working row and the Stop button are gone, the composer takes the next prompt, and the session row carries the `Failed` marker until a later turn succeeds.

## Sub-features

- `error-row` shows the error with the `Turn failed.` label only when the turn ended in failure. An error the turn survived has no label.
- `idle-after-failure` removes the working row and the Stop button and keeps the composer usable.
- `failed-marker` shows the `Failed` state dot on the session row, and clears it after the next successful turn.
- `replay` shows the same labelled row once after a reload (real server).
- `recovery` runs a new prompt after the failure as normal.

## How to get to it (user POV)

- Start a session and send `please fail`. The fake agent and the mock both fail that prompt.

## Driving it with drive.ts

Preconditions: a mock run, or a real or built run. Both modes run the same scenario.

- **Run.** `node scripts/drive.ts "$RUN" failed-turn`.
- **Failure.** The welcome screen sends `please fail`. `[data-testid="error-row"]` starts with `Turn failed. `. In a real run it reads `Turn failed. Internal error: scripted failure`. `working-row`, `stop-button` and `approval-card` are absent, `composer` is present, and the session row holds `[role="img"][aria-label="Failed"]`. Screenshot `failed-turn/failed.png`.
- **Reload (real).** After `Page.reload` one `error-row` with the same text is back and nothing is running.
- **Recovery.** The scenario types `pong` and presses Send. A second user bubble and the reply arrive, no second error row appears, and the `Failed` marker leaves the session row. Screenshot `failed-turn/recovered.png`.

## Gotchas

- Scope the `Failed` marker to the session's own row (`data-session-id`). A real run keeps earlier failed sessions in the same data directory.
- The mock text differs from the fake agent's (`The agent could not finish this turn: scripted failure.`), so the cause check only runs in real mode.
