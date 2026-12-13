# Resume on return

When the user switches back to a Mishu tab that was hidden for more than 10 seconds, the transcript, the tool terminals and the Terminal panel stay as they were, and only the events that arrived meanwhile are added. A hidden tab lets go of its event streams after 10 seconds (the browser allows six connections per host across tabs); on return the session stream reopens after the last event it delivered, with `?after=<epoch>.<seq>`, and keeps its state. Only a `reset` frame from the server (it restarted, so the cursor's epoch is stale) empties the transcript, and the replay that follows fills it again once.

## Sub-features

- `cursor` is the id of the last event the stream delivered (`MessageEvent.lastEventId`, the format of `formatCursor`). `SessionChat` (`apps/web/src/chat/session-chat.ts`) keeps it; a server `reset` clears it.
- `resume` is the reopen on `visibilitychange` after the grace period and on a persisted `pageshow`: `openEvents(id, handlers, after)` opens `/api/sessions/:id/events?after=<cursor>`. Nothing dispatches `reset` any more on return.
- `restart` is a server restart while the tab was hidden: the server answers a stale epoch with `reset` and replays the log, so the state is replaced, never doubled.
- `app-events` (the `/api/events` stream) reconnects on return by itself. It carries one current state per topic, not a log, so there is nothing to reload.
- `terminal-panel` is a WebSocket the hidden tab does not release; its own cursor already resumes it after a loss.

## How to get to it (user POV)

- Open a long session with a tool terminal, scroll up, switch to another tab for more than 10 seconds, let the agent write something, switch back.

## Driving it with drive.ts

Preconditions: a real or built run, and `bun run --cwd apps/web build` (the scenario starts its own server on `apps/web/dist`, so it can stop and start it).

- **Run.** `node scripts/drive.ts "$RUN" real-resume-on-return`. It wraps `EventSource` and `WebSocket` to record the streams, opens a Terminal panel, a `termout` tool terminal and five long turns, scrolls up, then emulates `document.visibilityState` and a `visibilitychange`. It waits for the session stream to close, posts a prompt through the HTTP API, returns, and asserts: the new stream URL carries `?after=`, no `reset` arrived, the first row, the tool terminal and the Terminal panel are the same DOM nodes, each new event shows once, and the scroll position held. Then it hides again, stops and starts the server, returns, and asserts one `reset`, the same row counts as before (replaced, not doubled) and the old rows gone.
- **WebKit.** `node scripts/webkit-resume.ts "$RUN"` runs the same two paths in a WKWebView through `webkit-menu.swift`. It checks DOM node identity, counts and scroll position; it does not read the tool terminal text, because xterm paints in a frame callback that an offscreen WKWebView does not run.
- Screenshots under `real-resume-on-return/`: `before-hide.png`, `after-return.png`, `after-restart.png`. Unit tests: `apps/web/test/chat-session.test.tsx`, `chat-visibility.test.tsx`, `client.test.ts`, `mock.test.ts`; the property check `verify-mishu-formal-web`.

## Gotchas

- Post the prompt only after the session stream is closed, or it arrives live and proves nothing.
- The own-server scenarios need Node 24 and a built `apps/web/dist`.
- `webkit-menu.swift` line-buffers its output (`setvbuf`), so a wrapper can act on a labelled line while the page waits; `webkit-resume.ts` restarts the server on the `released` line.
