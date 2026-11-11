---
name: verify-mishu-web
description: Drive the Mishu web UI (apps/web, Vite + React) in headless Chrome to prove shell layout, the Active list, streaming chat, the approval card, right-panel tabs and the theme toggle. Use after any change under apps/web, or when asked to show the web UI working, before claiming a UI change is done.
---

# Verify the Mishu web UI

The surface is a single-page app served by Vite. Until the real server is integrated, every run uses the in-browser mock backend (`?mock=1`), which scripts the mockup scenario: a running Claude Code session with subagents, one session waiting for approval, background shells. Real-server runs are not covered yet (see Gotchas).

All commands run from the repo root (or worktree root). Evidence goes to `<main checkout>/.work/verify-evidence/web/<timestamp>/`; override the root with `MISHU_VERIFY_EVIDENCE`.

## Launch

```bash
export MISHU_WEB_PORT=5199            # optional; default 5173. Pick a free port when another dev server runs.
RUN=$(.claude/skills/verify-mishu-web/scripts/launch.sh)
```

`launch.sh` refuses to start when the port already has a listener it did not start. It runs `npm run dev:web` in its own process group, waits until `GET /` answers, writes `run.json` (pid, port, LAN address) into the run directory and prints that directory as the last line. It also prints the local and LAN URLs to stderr. Open `http://<lan>:<port>/?mock=1` yourself to look at the app.

## Doctor

```bash
.claude/skills/verify-mishu-web/scripts/doctor.sh "$RUN"
```

Read-only. Checks that the launcher process is alive, that the listener on the port belongs to our process group, that `GET /` returns the page titled Mishu, that the entry module is served and that Chrome exists. Run it first whenever a drive fails or anything looks off. Exit 0 means the instance is worth driving.

## Drive

```bash
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" shell-layout active-list streaming-chat approval-card panel-tabs theme
```

`drive.ts` starts its own headless Chrome (`--remote-debugging-port` on a free port, a throwaway profile), talks Chrome DevTools Protocol over Node's built-in `WebSocket`, and runs each named scenario from `scripts/scenarios/`. No Playwright. Real mouse events (`Input.dispatchMouseEvent`) and real text input are used for clicks and typing. Each scenario prints `PASS` or `FAIL` lines, saves screenshots under `$RUN/<scenario>/`, and `$RUN/result.json` holds every check. Exit 1 when any check failed.

Stable handles, in the order the app exposes them: `aria-label` on the rail (`App`), sidebar (`Sessions`), side panel and icon buttons (`New session`, `Show side panel`, `Close side panel`), and `data-testid` on `session-row`, `child-chip`, `active-row` (with `data-group`), `active-list`, `bridge-widget`, `session-title`, `agent-chip`, `transcript`, `user-bubble`, `assistant-text`, `tool-row`, `working-row`, `composer`, `context-meter`, `approval-card`, `permission-<kind>`, `side-panel`, `panel-tab-<id>`, `shell-row`, `theme-toggle`. Prefer these over coordinates.

Deep links: `?mock=1#/sessions/<id>` opens a session. Mock ids: `s-fix-flaky` (running, 3 subagents), `s-tracing` (needs approval), `s-review`, `s-timers`, `s-ci`. `?theme=light|dark` forces a theme for one page load.

One-off screenshot without a scenario:

```bash
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --screenshot=out.png --window-size=1440,900 --virtual-time-budget=6000 "http://127.0.0.1:$MISHU_WEB_PORT/?mock=1&theme=dark"
```

The feature map in `features/README.md` lists each user-facing feature and the scenario that covers it. A proof that drives one entry point is incomplete when the map lists others.

## Evidence

- Exercise the real user path: click the buttons, type in the composer. Do not call the mock API from the console to fake a state.
- Capture the action and the resulting state: the approval proof has `before-allow-once.png`, the click, then `after-allow-once.png`, plus checks that the card is gone and the agent's follow-up text arrived.
- Compare layout against the mockup shots in `.work/mockup/shots/` (`chat-light.png`, `chat-dark.png`, `chat-approval-light.png`) at 1440x900.
- The mock backend stands in for the server only. Everything between the browser and the mock (reducer, rendering, theme persistence) is the real code.

## Cleanup

```bash
.claude/skills/verify-mishu-web/scripts/cleanup.sh "$RUN"
```

Stops Chrome (by the pid in `chrome.pid`, only if a drive crashed) and the dev server (by process group), then confirms the port is free. It never kills by process name and never deletes the evidence directory. Run it after every attempt, including failed ones.

## Gotchas

- The mock stream timers run in the browser, so a screenshot taken 1 to 2 seconds after load shows the paragraph mid-stream. Scenarios wait for the text they assert on.
- Do not run two verifications on the same port. `launch.sh` exits 2 when it sees a foreign listener.
- `drive.ts` needs Node 24 or later (type stripping and global `WebSocket`).
- Once `apps/server` is integrated, add a real-server launch (server on 4317 plus `npm run dev:web` without `?mock=1`) and re-run the same scenarios. Until then nothing here proves the HTTP and SSE paths against a server.
