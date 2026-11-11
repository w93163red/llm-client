# Real server end to end

The web app talks to `apps/server` over HTTP and SSE, with the fake ACP agent behind it. These scenarios create sessions through the welcome screen and check what a user sees: streamed text, the approval card, background shells, and a transcript that survives a reload.

## Sub-features

- `pong` sends `pong` and shows the streamed assistant text `pong`.
- `edit` sends an edit prompt, answers the approval card with Allow once, and sees the tool row reach `completed`.
- `shells` sends a background prompt. The fake agent emits an `execute` tool call with `rawInput.run_in_background`, and the Shells tab lists it.
- `reload` reloads the page and sees the transcript again, replayed over SSE from the server.
- `bfcache` wraps `EventSource` to track streams, fires `pagehide` and `pageshow` with `persisted: true`, and sees the stream close, then reopen with a replay that shows the transcript once.

## How to get to it (user POV)

- `npm run dev` and open the Vite URL it prints, or `npm run start` and open the server URL it prints.
- Choose `Fake agent` on the welcome screen. Prompt keywords: `pong`, `edit`, `background`, `slow`, `big`, `fail`.

## Driving it with drive.ts

Preconditions: `MISHU_VERIFY_MODE=real` (Vite and server) or `built` (server serves `apps/web/dist` on one port) at launch, and a doctor run that exits 0.

- **Run.** `node scripts/drive.ts "$RUN" real-welcome real-pong real-edit real-shells real-reload real-bfcache`.
- **pong.** `[data-testid="assistant-text"]` equals `pong`, `[data-testid="agent-chip"]` reads Fake agent, and `GET /api/sessions` shows the typed folder as `cwd`.
- **edit.** Prompt `edit notes.txt please`. `[data-testid="approval-card"]` appears, `[data-testid="permission-allow_once"]` is clicked, then `[data-testid="tool-row"]` has `data-status="completed"` and the text `Edited notes.txt` follows. The Review tab reads `1 file changed`.
- **shells.** Prompt `start the watcher in the background`. `[data-testid="panel-tab-shells"]` reads `Shells1` and one `[data-testid="shell-row"]` contains `npm run watch`.
- **reload.** `Page.reload`, then the same hash is open with one user bubble `pong` and one assistant text `pong`.
- **bfcache.** `window.__streams` counts the open `EventSource`s: one while the session is open, zero after `pagehide`, one again after a persisted `pageshow`, with one user bubble and one assistant text. The events are dispatched, not a real back-forward navigation.
- **Proof.** `real-pong/pong.png`, `real-edit/before-allow-once.png`, `real-edit/after-allow-once.png`, `real-shells/shells.png`, `real-reload/before-reload.png`, `real-reload/after-reload.png`, `real-bfcache/after-pageshow.png`.

## Gotchas

- Scenarios refuse to run in a mock run: they throw before touching the page.
- The fake agent finishes a background shell at once, so the Shells row reads `done`, not running. The server forces `tool.end` when a turn ends.
- Every launch uses its own data directory (`$RUN/data`), so sessions never leak between runs or into `~/.mishu`.

Agent-to-agent flows against the real server are in [Agent comms](./agent-comms.md).
