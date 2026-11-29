# Real server end to end

The web app talks to `apps/server` over HTTP and SSE, with the fake ACP agent behind it. These scenarios create sessions through the welcome screen and check what a user sees: streamed text, the approval card, background shells, and a transcript that survives a reload.

## Sub-features

- `pong` sends `pong` and shows the streamed assistant text `pong`.
- `edit` sends an edit prompt, answers the approval card with Allow once, and sees the tool row reach `completed`.
- `shells` sends a background prompt. The fake agent emits an `execute` tool call with `rawInput.run_in_background`, and the Work tab lists it under Shells.
- `reload` reloads the page and sees the transcript again, replayed over SSE from the server.
- `bfcache` runs in a built run only. It navigates away from an open session and back with Chrome's history, in a Chrome that has the back/forward cache on, and sees the page restored with its JavaScript state, its stream closed on the way out and reopened with a replay that shows the transcript once.

## How to get to it (user POV)

- `npm run dev` and open the Vite URL it prints, or `npm run start` and open the server URL it prints.
- Choose `Fake agent` on the welcome screen. Prompt keywords: `pong`, `edit`, `background`, `slow`, `big`, `fail`.

## Driving it with drive.ts

Preconditions: `MISHU_VERIFY_MODE=real` (Vite and server) or `built` (server serves `apps/web/dist` on one port) at launch, and a doctor run that exits 0. `bfcache` needs `built`.

- **Run.** `node scripts/drive.ts "$RUN" real-welcome real-pong real-edit real-shells real-reload real-bfcache`.
- **pong.** `[data-testid="assistant-text"]` equals `pong`, `[data-testid="agent-chip"]` reads Fake agent, and `GET /api/sessions` shows the typed folder as `cwd`.
- **cjk-emphasis.** `node scripts/drive.ts "$RUN" real-cjk-emphasis`, in light and dark. The prompt is a Chinese sentence with `**"协调"**` between two CJK characters, which the fake agent echoes in two chunks. `[data-testid="assistant-text"] strong` reads `"协调"`, the reply holds no `*`, and the strong text is heavier than its parent. Proof: `real-cjk-emphasis/light.png`, `real-cjk-emphasis/dark.png`.
- **edit.** Prompt `edit notes.txt please`. `[data-testid="approval-card"]` appears, `[data-testid="permission-allow_once"]` is clicked, then `[data-testid="tool-row"]` has `data-status="completed"` and the text `Edited notes.txt` follows. The Review tab reads `1 file changed`.
- **shells.** Prompt `start the watcher in the background`. `[data-testid="panel-tab-agents"]` has the accessible name `Work, 1` and shows the badge `1` and one `[data-testid="shell-row"]` contains `npm run watch`.
- **reload.** `Page.reload`, then the same hash is open with one user bubble `pong` and one assistant text `pong`.
- **bfcache.** Built mode only. In a `real` run the scenario prints `SKIP real-bfcache: ...` and records `skipped` in `result.json`; it never fails there. `drive.ts` starts a second Chrome for this scenario with the back/forward cache on (the shared Chrome has it off, see Gotchas). The page navigates to `/api/agents`, then `Page.navigateToHistoryEntry` goes back. Passing means no `Page.backForwardCacheNotUsed` event, a marker set before leaving still on `window`, the `pageshow` events `[false, true]`, `window.__streams` holding two `EventSource`s of which the first is closed, and one user bubble and one assistant text after the replay. A browser that never restores fails the first three.
- **Proof.** `real-pong/pong.png`, `real-edit/before-allow-once.png`, `real-edit/after-allow-once.png`, `real-shells/shells.png`, `real-reload/before-reload.png`, `real-reload/after-reload.png`, `real-bfcache/after-restore.png`.

## Gotchas

- Scenarios refuse to run in a mock run: they throw before touching the page.
- `real-bfcache` needs the built app. Under Vite, React StrictMode mounts the hub twice and opens a second app stream, so the check that one app stream is open can never hold. A scenario module can export `skip(info)`; `drive.ts` then prints `SKIP`, stores the reason and runs nothing. A skip is not a pass: report it as not run.
- The fake agent finishes a background shell at once, so the Shells row reads `done`, not running. The server forces `tool.end` when a turn ends.
- The shared Chrome starts with `--disable-features=BackForwardCache`: pages kept in the cache leave their `EventSource` sockets open and starve the dev server's connections. Only `real-bfcache` gets a Chrome with the cache on, through the `chrome` option its module exports, and `cleanup.sh` stops it like the shared one.
- Every launch uses its own data directory (`$RUN/data`), so sessions never leak between runs or into `~/.mishu`.

Agent-to-agent flows against the real server are in [Agent comms](./agent-comms.md).
