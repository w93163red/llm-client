---
name: verify-mishu-web
description: Drive the Mishu web UI (apps/web, Vite + React) in headless Chrome, against the in-browser mock or the real apps/server with the fake ACP agent, to prove shell layout, the Active list, streaming chat, the approval card, right-panel tabs, the theme toggle, the new-session screen, agent-to-agent delegation (Active children, child chip, Tasks and Messages tabs) and reload replay, the Settings dialog with the Skills page and the skill review rows in the transcript. Use after any change under apps/web, apps/server's HTTP or SSE routes, or the protocol API types, or when asked to show the web UI working, before claiming a UI change is done.
---

# Verify the Mishu web UI

The surface is a single-page app. A run has one of three modes, chosen at launch with `MISHU_VERIFY_MODE`:

- `mock` (default): Vite dev server, and every URL carries `?mock=1` so the in-browser mock backend answers. It scripts the mockup scenario: a running Claude Code session with subagents, one session waiting for approval, background shells.
- `real`: `npm run dev`, which starts `apps/server` with the fake ACP agent (`MISHU_PORT`, default 4317) and the Vite dev server (`MISHU_WEB_PORT`, default 5173) with `/api` proxied. No `?mock=1`.
- `built`: `npm run start`, where `apps/server` serves `apps/web/dist` and the API on one port (`MISHU_PORT`). The launcher builds the web app first.

Real runs use an empty data directory under the run directory and a `workspace` folder the scenarios type into the welcome screen.

All commands run from the repo root (or worktree root). Evidence goes to `<main checkout>/.work/verify-evidence/web/<timestamp>/`; override the root with `MISHU_VERIFY_EVIDENCE`.

## Launch

```bash
export MISHU_WEB_PORT=5199
RUN=$(.claude/skills/verify-mishu-web/scripts/launch.sh)

export MISHU_WEB_PORT=5199 MISHU_PORT=4399 MISHU_VERIFY_MODE=real
RUN=$(.claude/skills/verify-mishu-web/scripts/launch.sh)

export MISHU_PORT=4399 MISHU_VERIFY_MODE=built
RUN=$(.claude/skills/verify-mishu-web/scripts/launch.sh)
```

The first block is a mock run, the second a real run, the third a built run. Use one at a time.

`launch.sh` refuses to start when a port already has a listener it did not start. It runs the mode's npm script in its own process group, waits until `GET /` answers, writes `run.json` (pid, ports, mode, workspace, LAN address) into the run directory and prints that directory as the last line. It also prints the local and LAN URLs to stderr. Open the printed URL yourself to look at the app.

## Doctor

```bash
.claude/skills/verify-mishu-web/scripts/doctor.sh "$RUN"
```

Read-only. Checks that the launcher process is alive, that the listener on the port belongs to our process group, that `GET /` returns the page titled Mishu, that the entry module (mock, real) or the built bundle and the SPA fallback (built) is served, and that Chrome exists. In real and built runs it also checks that `GET /api/agents` lists the fake agent as installed and that the server's own port belongs to our process group. Run it first whenever a drive fails or anything looks off. Exit 0 means the instance is worth driving.

## Drive

```bash
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" shell-layout active-list streaming-chat approval-card panel-tabs theme settings-skills
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" real-welcome real-pong real-edit real-shells real-reload real-skill-review
MISHU_REAL_CODEX=1 node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" real-codex
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" real-handoff real-assign real-queue real-blocked
```

The first line is for a mock run. The `real-*` scenarios need a real or built run and throw at once in a mock run. The mock scenarios still work in a real run because `?mock=1` selects the mock, but they prove nothing about the server.

`drive.ts` starts its own headless Chrome (`--remote-debugging-port` on a free port, a throwaway profile), talks Chrome DevTools Protocol over Node's built-in `WebSocket`, and runs each named scenario from `scripts/scenarios/`. No Playwright. Real mouse events (`Input.dispatchMouseEvent`) and real text input are used for clicks and typing. Each scenario prints `PASS` or `FAIL` lines, saves screenshots under `$RUN/<scenario>/`, and `$RUN/result.json` holds every check. Exit 1 when any check failed.

Stable handles, in the order the app exposes them: `aria-label` on the rail (`App`), sidebar (`Sessions`), side panel and icon buttons (`New session`, `Show side panel`, `Close side panel`), and `data-testid` on `session-row`, `child-chip`, `active-row` (with `data-group`), `active-list`, `bridge-widget`, `session-title`, `agent-chip`, `new-session`, `agent-picker`, `agent-option-<id>`, `start-button`, `draft-row`, `transcript`, `user-bubble`, `assistant-text`, `tool-row`, `working-row`, `composer`, `context-meter`, `approval-card`, `permission-<kind>`, `side-panel`, `panel-tab-<id>`, `shell-row`, `shells-view`, `review-view`, `tasks-view`, `task-row` (with `data-state`), `messages-view`, `message-row` (with `data-state`), `message-state`, `child-link` (on a tool row), `parent-link` (in the header), `theme-toggle`, `rail-settings`, `settings`, `review-row`, `review-marker`, `review-entry`, `review-line`, `skill-row` (with `data-skill` and `data-focused`). A `tool-row` carries `data-status` (`pending`, `in_progress`, `completed`, `failed`). Prefer these over coordinates.

Deep links: `#/new` opens the welcome screen, `?mock=1#/sessions/<id>` opens a session. Mock ids: `s-fix-flaky` (running, 3 delegated children, a handoff and an assign row, one queued and one delivered message), `s-tracing` (needs approval), `s-review`, `s-timers`, `s-ci`. `?theme=light|dark` forces a theme for one page load.

One-off screenshot without a scenario:

```bash
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --screenshot=out.png --window-size=1440,900 --virtual-time-budget=6000 "http://127.0.0.1:$MISHU_WEB_PORT/?mock=1&theme=dark"
```

The feature map in `features/README.md` lists each user-facing feature and the scenario that covers it. A proof that drives one entry point is incomplete when the map lists others.

## Evidence

- Exercise the real user path: click the buttons, type in the composer. Do not call the mock API from the console to fake a state.
- Capture the action and the resulting state: the approval proof has `before-allow-once.png`, the click, then `after-allow-once.png`, plus checks that the card is gone and the agent's follow-up text arrived.
- Compare layout against the mockup shots in `.work/mockup/shots/` (`chat-light.png`, `chat-dark.png`, `chat-approval-light.png`) at 1440x900.
- In a mock run the mock backend stands in for the server. In a real run nothing is stubbed between the browser and the fake ACP agent: HTTP routes, SSE with `Last-Event-ID`, the session store and the ACP mapping are the shipped code. The reload scenario proves SSE replay, because the page is the only thing that restarts.

## Cleanup

```bash
.claude/skills/verify-mishu-web/scripts/cleanup.sh "$RUN"
```

Stops Chrome (by the pid in `chrome.pid`, only if a drive crashed) and the launched servers (by process group), then confirms the ports are free. It never kills by process name and never deletes the evidence directory. Run it after every attempt, including failed ones.

## Gotchas

- The mock stream timers run in the browser, so a screenshot taken 1 to 2 seconds after load shows the paragraph mid-stream. Scenarios wait for the text they assert on.
- Do not run two verifications on the same port. `launch.sh` exits 2 when it sees a foreign listener.
- `drive.ts` needs Node 24 or later (type stripping and global `WebSocket`).
- `real-skill-review` changes the threshold to 2 and writes the fake agent's plan file (`plan` in `run.json`); run it once per launch.
- Never pick Claude Code, Codex or OpenCode in a real run unless the scenario is meant to: the registry marks them installed when `npx` is on PATH, and they would start a real agent. Every scenario but `real-codex` picks `fake`. `real-codex` throws unless `MISHU_REAL_CODEX=1` (it spends the user's Codex quota) or `MISHU_CODEX_TARGET=fake` with `MISHU_DEV_FAKE_CODEX=1` at launch; read `features/real-codex.md`. Never run it in CI or the release gate.
- `launch.sh` exports `MISHU_FAKE_AGENT_SLOW_CHUNK_MS` (default 1200) so the fake agent's `slow` prompt lasts about 12 s; the comms scenarios need a child that stays busy.
- Do not reload the page many times in one drive: `inBothThemes` switches `data-theme` instead of loading `?theme=`, because repeated reloads in one headless Chrome left sockets open and later `fetch` calls hung.
- `built` mode needs `apps/web` to build; the launcher waits up to 60 seconds for the first answer.
- A run's server data lives in `$RUN/data`. It stays after cleanup with the rest of the evidence.
