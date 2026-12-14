---
name: verify-mishu-web
description: Drive the Mishu web UI (apps/web, Vite + React) in headless Chrome, against the in-browser mock or the real apps/server with the fake ACP agent, to prove shell layout, the Active list, streaming chat, the approval card, right-panel tabs, the theme toggle, the new-session screen, agent-to-agent delegation (Active children, child chip, Tasks and Messages tabs) and reload replay, the Settings dialog with the Skills page and its Skill sources section (add, Sync, Reset and Remove behind a confirm, requirements, in light and dark) and its Close button that no control scrolls under (every page, five window sizes, Chrome and WebKit at 1x), the skill review rows in the transcript, global search (rail button and Cmd+K) with a jump to the matched event, and the Terminal panel (a shell in the session folder, reload replay, resize, kill on close) with the display terminal of a tool call, the settings control in the composer and the new-session bar (model, effort, mode, fast mode, agent, ask first) with their restore after the agent restarts, the sign-in flow (the login page, sign out, the session-ended dialog) the screens a plugin ships in its own client export (`real-plugin-ui`: rail entry and badge, page, side panel tab, Settings page, a failing view, disable and enable; `real-plugin-ui-headless`: the chunk behind the password) and the screens of the paper-pipeline plugin (`real-paper-pipeline`: the run page with its nested tree, new-run form, decisions, Run tab, Settings page, a stopped run, a narrow window, in light and dark), the Stop button (`real-stop`: Send back within 500 ms, a transcript that stays still for 4 s, a shell killed, `pong` right after a Stop, reload replay, Stop after a message sent to the running agent (idle, no queue, nothing started), a message queued with Option+Enter paused at Stop with Resume queue, a message typed after Stop sent at once and a later one sent to the running agent while the older queued one stays paused; `real-stop-held`: a message to a stopped session shown as held in the Messages tab, and an agent message that waits behind a message the user sent to the running receiver, delivered after the turn or held at Stop, in light and dark), a message sent while the agent works (`real-send-queue`: with an agent that takes input mid-turn the composer says `Sends now`, Enter puts the message in the transcript at once and the agent answers it inside the same turn, Option+Enter queues it, a refused steer shows an error row, a second browser follows both; with an agent that cannot (the fake OpenCode, a run launched with `MISHU_DEV_FAKE_MODES=1`) the composer says `Queues for after this turn.` and keeps the queue: queued above the composer with Edit and Remove, the same queue in a second browser, kept through a reload, paused at Stop until Resume queue, sent after the turn in order, the server's reason when a send fails, in light and dark), the Plugins page (list, switches, the dependents dialog, adding and uninstalling a local folder, a failed plugin and Retry, choices kept across a server restart), the Markdown tab of the side panel (`real-markdown-preview`: the folder's .md files, rendering with math, table, code and image, live updates that keep the scroll position, links, .md paths in the transcript, the empty state, a narrow window, in light and dark), the context menus on session rows, sub-sessions, messages and tool rows (the browser menu replaced or kept, the keyboard, edge flipping, Ask another agent and Send message, in Chrome and with real right clicks in WebKit), the agent marks that replace the letters (every place, light and dark, legible at 16 and 13 px), the card outlines as WebKit paints them (`edges.ts`) and the send key (Enter or ⌘Enter) with its input-method guard, in Chrome and in WebKit with real marked text (`send-key`, `ime-webkit.ts`), the plain-words message, automatic GET retry and Retry banner when the server cannot be reached (`real-server-outage`) and the transcript following the end (`real-scroll-follow`: sending after scrolling up, a streamed reply with math and a late image, a wheel up that lets go, the Jump to latest button, a session that opens at the end, search jumps), the drag handles at every pane boundary (sidebar, side panel, Active list, terminal, source preview, Settings navigation, paper runs list: drag, reload, reset, keyboard, collapse, the main column's minimum with floating panes, the shell's top edge, 2x, light and dark) in Chrome and in WebKit with real mouse events (`resize-panes`, `real-resize-panes`, `resize-webkit.ts`) an agent's A2UI surface in the transcript (`real-a2ui`: a form with text, choice and button, typing kept across an update, the action as a compact line, the agent's in-place update, reload replay, 360 px, delete, in light and dark) and the composer's PDF attachment, `/` command menu and `@` file menu, in mock and real runs, light and dark, at 1440 and 360 px (`composer-pdf`, `composer-slash`, `composer-slash-none`, `composer-at`) and the model row of the new-session bar (`new-session-model`: the row after a first session, the value list, a pick, a switch of agent that drops it, a session that starts on it, light and dark) and the import of an earlier agent session (`real-import`: the dialog from the new-session screen and the folder menu, its list, search and folder filter, a failing import's sentence, the imported transcript and its marker, recall after a reload and a server restart, In Mishu and Open, the rewind of a message from before the import, 1100 and 360 px, light and dark, Chrome and WebKit). Use after any change under apps/web, apps/server's HTTP or SSE routes, or the protocol API types, or when asked to show the web UI working, before claiming a UI change is done.
---

# Verify the Mishu web UI

The surface is a single-page app. A run has one of three modes, chosen at launch with `MISHU_VERIFY_MODE`:

- `mock` (default): Vite dev server, and every URL carries `?mock=1` so the in-browser mock backend answers. It scripts the mockup scenario: a running Claude Code session with subagents, one session waiting for approval, background shells.
- `real`: `bun run dev`, which starts `apps/server` with the fake ACP agent (`MISHU_PORT`) and the Vite dev server (`MISHU_WEB_PORT`) with `/api` proxied. No `?mock=1`.
- `built`: `bun run start`, where `apps/server` serves `apps/web/dist` and the API on one port (`MISHU_PORT`). The launcher builds the web app first.

Real runs use an empty data directory under the run directory and a `workspace` folder the scenarios type into the welcome screen.

All commands run from the repo root (or worktree root). Evidence goes to `<main checkout>/.work/verify-evidence/web/<timestamp>/`; override the root with `MISHU_VERIFY_EVIDENCE_ROOT`.

## Isolation

A run never writes into the user's home. Every launch starts its server or app through the shared helper in `scripts/verify/common.sh` (`isolated_run`, `isolated_open_args`) or, in TypeScript, `scripts/verify/isolation.ts` (`isolationEnv`, `VerifyServer`). The helper points `HOME`, `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `ZDOTDIR` and the `XDG_*` folders at `<scratch>/home`, and writes `library` and `publishTo` for skill review into `<data>/skill-review/settings.json`, so the agent skill folders (`~/.claude/skills`, `~/.agents/skills`) are `<scratch>/home/...`. `doctor.sh` fails when the data dir, the skill library or a publish folder of a real or built run is outside the run folder (`scratch` in `run.json`). `real-skill-review` asserts the links land in the run's `home/`, and `real-codex` and `real-config` refuse a run that was not launched with `MISHU_VERIFY_REAL_AGENTS=1`. A repo test (`test/verify-isolation.test.ts`) fails when a verify launch starts a server without the helper. A run that drives real Claude or Codex needs their login, so it keeps the real `HOME` (`MISHU_VERIFY_REAL_AGENTS=1` at launch); the server still publishes into the scratch folders, and only the agents' own session stores (`~/.claude/projects`, `~/.codex/sessions`) are written.

## Launch

```bash
RUN=$(.claude/skills/verify-mishu-web/scripts/launch.sh)

RUN=$(MISHU_VERIFY_MODE=real .claude/skills/verify-mishu-web/scripts/launch.sh)

RUN=$(MISHU_VERIFY_MODE=built .claude/skills/verify-mishu-web/scripts/launch.sh)

RUN=$(MISHU_FAKE_COMMANDS=1 MISHU_VERIFY_MODE=real .claude/skills/verify-mishu-web/scripts/launch.sh)
```

The first block is a mock run, the second a real run, the third a built run. `launch.sh` picks free ports itself, so runs in other worktrees do not collide; read them from `$RUN/run.json` or the URLs it prints. Set `MISHU_WEB_PORT` or `MISHU_PORT` only to pin one on purpose. `launch.sh` refuses to start when a pinned port already has a listener it did not start. Picked ports are released before the servers bind them, so when another run takes one in between (a busy port before the start, or `EADDRINUSE` in `dev.log` after it) `launch.sh` picks a fresh pair and starts again, up to five times. A pinned port is never retried. To rehearse the retry, run `MISHU_VERIFY_MODE=real MISHU_VERIFY_PICKER_STATE=<scratch dir> MISHU_VERIFY_PORT_PICKER=$PWD/.claude/skills/verify-mishu-web/scripts/steal-port-picker.ts launch.sh`: its first pick is taken by a stranger 100 ms later, and stderr must show `a port was taken after it was picked` before the run comes up on a fresh pair (timing based, so repeat it once if it does not bite). It runs the mode's bun script in its own process group, waits until `GET /` answers, writes `run.json` (pid, ports, mode, workspace, LAN address) into the run directory and prints that directory as the last line. It also prints the local URL to stderr. Every launch binds 127.0.0.1: `launch.sh` sets `MISHU_WEB_HOST=127.0.0.1` for Vite (plain `bun run dev` still serves on all interfaces), then runs `scripts/verify/loopback.ts group <pgid>` over the launch's process group and kills the launch when any process listens beyond loopback. `MISHU_VERIFY_LAN=1` is the only way to allow that; it also adds the LAN URL. Open the printed URL yourself to look at the app.

## Doctor

```bash
.claude/skills/verify-mishu-web/scripts/doctor.sh "$RUN"
```

Read-only. Checks that the launcher process is alive, that the listener on the port belongs to our process group, that no process of the launch listens beyond loopback, that `GET /` returns the page titled Mishu, that the entry module (mock, real) or the built bundle and the SPA fallback (built) is served, and that Chrome exists. In real and built runs it also checks that `GET /api/agents` lists the fake agent as installed and that the server's own port belongs to our process group. Run it first whenever a drive fails or anything looks off. Exit 0 means the instance is worth driving.

## Drive

```bash
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" shell-layout flat-sidebar active-list streaming-chat approval-card panel-tabs theme settings-skills failed-turn titlebar
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" settings-sources
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" real-welcome real-pong real-edit real-shells real-reload real-bfcache real-skill-review
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" failed-turn stop-during-permission attachments
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" real-stop real-stop-held
MISHU_DEV_FAKE_MODES=1 MISHU_VERIFY_MODE=real .claude/skills/verify-mishu-web/scripts/launch.sh   # then: drive.ts "$RUN" real-send-queue
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" attach-gating composer-pdf composer-slash composer-at
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" composer-slash-none
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" welcome-attach delete-session
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" real-terminal
MISHU_VERIFY_REAL_AGENTS=1 MISHU_VERIFY_MODE=real .claude/skills/verify-mishu-web/scripts/launch.sh
MISHU_REAL_CODEX=1 node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" real-codex
MISHU_DEV_FAKE_CODEX=1 MISHU_VERIFY_MODE=real .claude/skills/verify-mishu-web/scripts/launch.sh   # then: drive.ts "$RUN" codex-rate-limit
MISHU_DEV_FAKE_CODEX=1 MISHU_VERIFY_MODE=real .claude/skills/verify-mishu-web/scripts/launch.sh   # then: drive.ts "$RUN" agent-config composer-settings
MISHU_DEV_FAKE_CODEX=1 MISHU_VERIFY_MODE=real .claude/skills/verify-mishu-web/scripts/launch.sh   # then: drive.ts "$RUN" new-session-model
MISHU_REAL_CODEX=1 MISHU_REAL_CLAUDE=1 node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" real-config
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" real-handoff real-assign real-queue real-blocked
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" real-search
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" real-a2ui
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" real-scroll-follow
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" plugins-page plugins-safe-mode plugins-restart
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" agent-marks
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" real-agent-marks
node .claude/skills/verify-mishu-web/scripts/edges.ts "$RUN"
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" settings-close real-settings-close
node .claude/skills/verify-mishu-web/scripts/settings-close-webkit.ts "$RUN"
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" send-key
node .claude/skills/verify-mishu-web/scripts/ime-webkit.ts "$RUN"
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" top-edge
node .claude/skills/verify-mishu-web/scripts/top-edge-webkit.ts "$RUN"
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" resize-panes
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" real-resize-panes
node .claude/skills/verify-mishu-web/scripts/resize-webkit.ts "$RUN"
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" folder-picker
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" session-ended
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" context-menu
node .claude/skills/verify-mishu-web/scripts/webkit-menu.ts "$RUN"
node .claude/skills/verify-mishu-web/scripts/webkit-dialogs.ts "$RUN"
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" real-context-menu
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" real-login
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" real-folder-picker
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" real-server-outage
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" real-plugins real-plugins-restart real-plugins-live real-plugins-safe-mode real-plugins-hung real-plugins-restart-server real-plugins-manual
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" real-plugin-ui real-plugin-ui-headless
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" real-paper-pipeline
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" real-markdown-preview
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" real-work-group real-keep-collapsed
MISHU_FAKE_FORK=1 MISHU_VERIFY_MODE=real .claude/skills/verify-mishu-web/scripts/launch.sh   # then: drive.ts "$RUN" real-branch; branch-webkit.ts "$RUN" on a mock run
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" real-import
MISHU_REAL_WORK_GROUPS=1 node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" real-agent-work-groups
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" real-agent-work
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" real-subagent-session
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" real-resume-on-return
node .claude/skills/verify-mishu-web/scripts/webkit-resume.ts "$RUN"
```

The first line is for a mock run, and so are `settings-sources`, `agent-marks`, `edges.ts` (it loads the page in WebKit and reads the pixels of the card edges; macOS only) and `plugins-page`, `folder-picker` and `session-ended`. `send-key` and `ime-webkit.ts` need a real or built run (they send through the fake agent); read `features/send-key.md`. `real-login` starts its own server with a password (loopback only) and needs a real or built run and `apps/web/dist`. `real-server-outage` starts its own server, stops and starts it on the same port and data dir, needs a real or built run and `apps/web/dist`, and takes about two minutes because it waits for the client to give up (read `features/server-outage.md`). `real-folder-picker` starts its own server behind a stand-in for the shell, with a fixture HOME, and needs a real or built run and `apps/web/dist`. `real-plugins` needs a real or built run, and `real-plugins-restart`, `real-plugins-live`, `real-plugins-safe-mode`, `real-plugins-hung`, `real-plugins-restart-server` and `real-plugins-manual` start their own server and need `apps/web/dist` (run `bun run --cwd apps/web build`). `context-menu` and `webkit-menu.ts` (macOS only, real right clicks in a WKWebView) run in a mock run, `real-context-menu` in a real or built run. `titlebar` runs in a mock run and registers its own stand-in for the shell bridge. `top-edge` and `top-edge-webkit.ts` (macOS only) run in a mock run, once with and once without that stand-in, and prove the band for the traffic lights is the shell's alone. `resize-panes` runs in a mock run, `real-resize-panes` and `resize-webkit.ts` (macOS only, real mouse events in a WKWebView at 1x and 2x) in a real run, and both scenarios shorten with `RESIZE_ONLY=<parts>`. `failed-turn` runs in a mock, real or built run. `stop-during-permission`, `real-stop`, `real-stop-held`, `real-send-queue` (it starts a second Chrome and needs a run launched with `MISHU_DEV_FAKE_MODES=1`, whose OpenCode is the fake agent without steering; read `features/send-queue.md`), `attachments` and `real-terminal` need a real or built run (`real-stop` and `real-stop-held` read `features/stop.md`; they need the fake agent's `ignore-stop <ms>` directive, and send to a running fake session, which the fake agent takes through `_session/steering`); `attach-gating` runs in a mock run. `composer-pdf`, `composer-slash` and `composer-at` run in a mock run and in a real or built run (each branches on the mode; read `features/composer-completion.md`); in a real run `composer-slash` needs the server launched with `MISHU_FAKE_COMMANDS=1` (it prints SKIP without) and `composer-slash-none` needs one launched without it (it prints SKIP with it). `launch.sh` records the flag as `fakeCommands` in `run.json`. `settings-close` selects the mock backend itself and runs in any run, and `settings-close-webkit.ts` (macOS only) reads the same boxes in a WKWebView at 1x. `real-import` needs a real or built run (only for the mode check) and `apps/web/dist`, starts its own server with `MISHU_FAKE_LIST=1 MISHU_FAKE_FORK=1`, seeds four sessions into the fake agent's store through `verify-mishu-server/scripts/seed-external.sh`, restarts that server once and compiles `webkit-snap.swift` (macOS only; read `features/import.md`). The `real-*` scenarios need a real or built run and throw at once in a mock run. The mock scenarios still work in a real run because `?mock=1` selects the mock, but they prove nothing about the server.

`drive.ts` starts its own headless Chrome (`--remote-debugging-port` on a free port, a throwaway profile), talks Chrome DevTools Protocol over Node's built-in `WebSocket`, and runs each named scenario from `scripts/scenarios/`. No Playwright. Real mouse events (`Input.dispatchMouseEvent`) and real text input are used for clicks and typing. Each scenario prints `PASS` or `FAIL` lines, or one `SKIP` line when its module says the run's mode cannot hold it (`real-bfcache` under Vite), saves screenshots under `$RUN/<scenario>/`, and `$RUN/result.json` holds every check. Exit 1 when any check failed.

Stable handles, in the order the app exposes them: `aria-label` on the rail (`App`), sidebar (`Sessions`), side panel and buttons (`New session in <folder>`, `Show side panel`, `Close side panel`), and `data-testid` on `session-row`, `child-chip`, `active-row` (with `data-group`), `active-list`, `session-title`, `agent-chip`, `new-session`, `folder-trigger`, `folder-popover`, `folder-path-input`, `folder-browse`, `recent-folder`, `folder-browser`, `folder-path`, `folder-entry`, `folder-up`, `folder-home`, `folder-hidden`, `folder-choose`, `folder-cancel`, `agent-picker`, `agent-option-<id>`, `start-button`, `transcript`, `user-bubble`, `assistant-text`, `tool-row`, `working-row`, `composer`, `context-meter` (a button; its hover card is `context-detail`), `approval-card`, `approval-stop`, `permission-<kind>`, `error-row`, `notice-row`, `error-pick-model`, `side-panel`, `panel-tab-<id>`, `shell-row`, `shells-view`, `review-view`, `tasks-view`, `task-row` (with `data-state`), `agent-work-view`, `task-list`, `task-item` (with `data-status`), `subagent-row` (with `data-state`, `data-background` and `data-subagent-id`), `subagent-state`, `delegated-row`, `work-strip`, `messages-view`, `message-row` (with `data-state`), `message-state`, `child-link` (on a tool row), `parent-link` (in the header), `theme-toggle`, `rail-settings`, `rail-terminal`, `terminal-panel`, `terminal-tab` (a `role=tab` in the dock, its close button is the next sibling), `terminal-new`, `terminal-close`, `terminal-view` (with `data-link`), `terminal-status`, `terminal-error`, `tool-terminal`, `preview-format` (a group of toggle buttons) with `preview-format-<pdf|latex|markdown|source>`, `artifact-switch-<surfaceId>` (a `role=tab`), `rail-search`, `search-palette`, `search-input`, `search-results`, `search-group` (with `data-session-id`), `search-result` (with `data-session-id` and `data-anchor`), `new-composer`, `session-settings`, `session-popover`, `agent-current`, `strict-toggle`, `settings-back`, `delete-session` (with `data-reason` while disabled; its wrapper takes the keyboard focus then and a tooltip says the reason), `context-menu` (with `data-flipped-x` and `data-flipped-y`; one per open panel), `menu-item-<id>` (`aria-disabled` while disabled), `rename-dialog`, `rename-input`, `ask-dialog`, `ask-agent`, `ask-prompt`, `message-dialog`, `message-to`, `message-text`, `dialog-confirm`, `dialog-cancel`, `dialog-error`, `delete-dialog`, `delete-confirm`, `delete-cancel`, `delete-error`, `attach-button`, `attach-input`, `attachment-tray`, `attachment` (with `data-state` ready, uploading or failed; the Attachment item sits inside it), `image-thumb` (the thumbnail button of an image in the tray), `markdown-panel`, `markdown-file`, `markdown-page`, `markdown-doc`, `markdown-empty`, `markdown-problem`, `attachment-remove`, `attachment-notice`, `image-thumb`, `user-images`, `image-viewer`, `settings`, `config-settings`, `config-popover`, `config-row-<id>` (with `data-category`), `config-current-<id>`, `config-menu-<id>`, `config-value-<value>`, `review-row`, `review-marker`, `review-entry`, `review-line`, `skill-row` (with `data-skill` and `data-focused`), `skill-source`, `skill-sources`, `source-form`, `source-card` (with `data-source` and `data-status`), `source-status`, `source-url`, `source-branch`, `source-commit`, `source-fetched`, `source-note`, `source-error`, `source-skill` (with `data-skill` and `data-state`), `source-skipped`, `source-requirement` (with `data-tool` and `data-found`), `source-confirm` (the popup of an alert dialog in a portal, outside `source-card`), `rail-plugins`, `plugins-page`, `plugin-row` (with `data-plugin` and `data-state`), `plugin-state`, `plugin-core`, `plugin-path`, `plugin-error`, `plugin-retry`, `plugin-uninstall`, `plugin-hung`, `plugins-stream-problem`, `safe-mode-banner`, `safe-mode-enter`, `safe-mode-leave`, `crash-loop-banner`, `hung-warning`, `restart-server`, `restart-manual`, `restarting`, `restart-gave-up`, `start-crashes`, `confirm-restart`, `confirm-<disable|remove|enable|retry>` (all `role=alertdialog` portal popups, so query them from `document`, not from `plugins-page`). The Settings dialog is a `role=dialog` named by its `Settings` heading (`aria-labelledby`), and `data-testid="settings"` is the grid inside it. A switch is a `button[role=switch]` with `aria-checked`, and a segmented choice is a `[role=radiogroup]` of `[role=radio]` buttons. The Plugins page root carries `data-server` (the id of the server that sent the frame). A `tool-row` carries `data-status` (`pending`, `in_progress`, `completed`, `failed`). Handles that replaced class-name selectors: `import-title`, `import-folder`, `header-crumbs`, `session-row-title`, `active-row-detail`, `recent-folder-name`, `recent-folder-path`, `folder-name` (carries `data-problem` when the path is invalid), `disclosure-summary`, `work-group` (a Trace collapsible; its header is the `button[aria-expanded]` inside it, which carries `aria-description="Running"` while a step runs, and its `data-status` is `running` or `done`), `reasoning-row`, `plan-row`, `subagent-step` (a button with `data-subagent-id` and `data-state`), `diff-card`, `tool-output`, `paper-row-name`, `paper-stop`, `paper-stop-confirm`, `mark-ring` (inside a glyph that carries `data-mark=<state>`), `data-arriving` on a lane node that is arriving, and `data-jumped` on a transcript row while the jump flash plays. Prefer these over coordinates and over class-name selectors. Dialogs are Base UI parts: `search-palette` sits on the Command root inside the dialog, a dialog's `data-testid` (`rename-dialog`, `ask-dialog`, `message-dialog`, `copy-failed-dialog`, `rewind-dialog`, `branch-error-dialog`, `delete-dialog`, `import-dialog`) sits on the popup, which has `role="dialog"` (`role="alertdialog"` for `delete-dialog` and `branch-error-dialog`), and the element a click outside must hit is `[data-slot="dialog-overlay"]` or `[data-slot="alert-dialog-overlay"]`. A dialog moves focus in after a frame (Base UI does it in `requestAnimationFrame`), so wait for `document.activeElement` before typing. `rewind-keep` and `rewind-restore` are `role="radio"` buttons: read `aria-checked` and `data-disabled`, not `checked` and `disabled`. A `search-result` is a `cmdk` option (`role="option"`, `aria-selected`), and the input carries `aria-activedescendant` once a key has moved the selection.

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

## Break each plugin UI check once

```bash
node .claude/skills/verify-mishu-web/scripts/breaks-plugin-ui.ts [word...]
```

Same runner as the Plugins breaks. Each break edits the slot reader, the rail, the side panel, the page area, the settings pages, the view wrapper, the client registry, the host API or the token list, and runs the four vitest files that guard it (`plugin-ui.test.tsx`, `plugin-host-api.test.tsx`, `plugin-clients.test.ts` and the token test). Needs no run directory. Expect `24 of 24 breaks caught`; run `git status` afterwards. The scenarios `real-plugin-ui` and `real-plugin-ui-headless` have no break script of their own: they build a real bundle and a real server, and the same lines are guarded by the unit tests above.

## Break each Plugins check once

```bash
RUN_MOCK=<mock run dir> RUN_REAL=<real run dir> node .claude/skills/verify-mishu-web/scripts/breaks-plugins.ts [word...]
```

It applies one hand break at a time to the page, the rail or the server's manager, runs the scenario that guards it, restores the file in `finally`, and prints `RED`, `GREEN` or `MISSING`. It holds `.scratch/breaks.lock` (shared with the plugin-host and formal break scripts) and refuses to start on a dirty diff of the files it breaks. Expect every break caught; run `git status` afterwards. A break in the web source that an own-server scenario guards rebuilds `apps/web/dist` before the scenario and once more at the end. The run is long, so launch both runs first and expect the tool timeout to move it to the background.

## Break each card edge check once

```bash
RUN_MOCK=<mock run dir> node .claude/skills/verify-mishu-web/scripts/breaks-edges.ts [word...]
```

Same runner as the Plugins breaks. One break turns the one pixel hairline off below 2x, the other puts the half pixel ring back on the plugin card. Expect `2 of 2 breaks caught`. The agent mark checks are broken by hand against `apps/web/test/agent-tile.test.tsx` (a colour instead of `currentColor`, one path for every agent, a size set in a class).

## Break each Settings Close check once

```bash
RUN_BUILT=<built run dir> node .claude/skills/verify-mishu-web/scripts/breaks-settings-close.ts [word...]
```

Same runner as the Plugins breaks. One break puts the Close button back over the scrolling page in the CSS (guarded by `settings-close`, `real-settings-close` and `settings-close-webkit.ts`, each after a rebuild of `apps/web/dist`), the other moves the button into the scrolling page in the component (guarded by `apps/web/test/settings.test.tsx`). Expect `2 of 2 breaks caught`; the run rebuilds the web app once more at the end.

## Break each folder picker check once

```bash
RUN_MOCK=<mock run dir> RUN_REAL=<real run dir> node .claude/skills/verify-mishu-web/scripts/breaks-folders.ts [word...]
```

Same runner as the Plugins breaks. Each break names the test that guards it: the server listing test, the web unit test, a Go test of the shell route, or a scenario (`folder-picker` on the mock run, `real-folder-picker` on the real run). Web breaks that a real scenario guards rebuild `apps/web/dist` first, and a break that stops the web build is reported as not tested. A word that equals a guard (`apps/web/test/folder-picker.test.tsx`, `real-folder-picker`) selects every break for it.

## Break each server outage check once

```bash
RUN_REAL=<real run dir> node .claude/skills/verify-mishu-web/scripts/breaks-outage.ts [word...]
```

Same runner as the folder picker breaks. Sixteen breaks change the retry loop, the connection store, the client and the banner, and run the two vitest files that guard them (`apps/web/test/reach.test.ts`, `apps/web/test/reach-ui.test.tsx`); two more (the banner not rendered in App, GETs not retried) run `real-server-outage` after a rebuild of `apps/web/dist`, and the script rebuilds it once more at the end. Expect `18 of 18 breaks caught`. Name a guard (`real-server-outage`) to run only its breaks.


## Break each stream release check once

```bash
node .claude/skills/verify-mishu-web/scripts/breaks-streams.ts [word...]
```

Nineteen breaks, each guarded by a vitest file: the keep-alive timeout of the server (`apps/server/test/keep-alive.test.ts`, about 7 s per break) and the hidden-tab release of the app event stream (`apps/web/test/app-events.test.tsx`) and the session stream, which is the Chat in `chat/session-chat.ts` (`apps/web/test/chat-visibility.test.tsx`, `apps/web/test/chat-session.test.tsx`), and the resume after a cursor: the Chat ignoring visibility, reopening with a reset or with no cursor, never recording the cursor or keeping it after a reset, a reset that drops the events sent right after it, publishing before its queue of events is empty or before the Chat has taken the chunks, the client dropping `?after=` or the event id, and the mock replaying everything or not resetting on an unknown cursor (`apps/web/test/client.test.ts`, `apps/web/test/mock.test.ts`). Expect `19 of 19 breaks caught`. Dropping the `removeEventListener` in `releaseWhileHidden` is not a break: the resume guard makes a leaked listener do nothing.

## Break each context menu check once

```bash
node .claude/skills/verify-mishu-web/scripts/breaks-context-menu.ts [word...]
```

Same runner as the Plugins breaks. Each break edits the suppression rule, the keyboard handling, the placement, the menu builders or, for the new routes, the allow policy, the depth cap, the framing of a user message or the stored origin, and runs the vitest files that guard it. Needs no run directory. Expect every break caught; run `git status` afterwards.

## Break each send key check once

```bash
node .claude/skills/verify-mishu-web/scripts/breaks-send-key.ts [word...]
```

Same runner as the Plugins breaks. Each break edits the key handler, the hook, the stored choice or a composer, and runs the two vitest files `send-key.test.ts` and `send-key-ui.test.tsx`. Needs no run directory. Expect `31 of 31 breaks caught`.

## Break each Codex failure check once

```bash
RUN_REAL=<real run dir launched with MISHU_DEV_FAKE_CODEX=1> node .claude/skills/verify-mishu-web/scripts/breaks-codex-errors.ts [word...]
```

Same shape as the Plugins breaks: one hand break at a time in the failure parser, the mapper, the items, the transcript or the model chip, the guarding test or the `codex-rate-limit` scenario, then the file is restored. Expect `8 of 8 breaks caught`.

## Cleanup

```bash
.claude/skills/verify-mishu-web/scripts/cleanup.sh "$RUN"
```

Stops Chrome (by the pid in `chrome.pid`, only if a drive crashed) and the launched servers (by process group), then confirms the ports are free. It never kills by process name and never deletes the evidence directory. Run it after every attempt, including failed ones.

## Gotchas

- `composer-*` scenarios open every page through `gotoFresh` (about:blank first): a hash-only `Page.navigate` keeps the React state, so text typed by an earlier scenario on the welcome screen would otherwise prefix the next first message. At 360 px they hide the sidebar and the side panel first (the shell has no narrow layout; at 360 px the page is about 410 to 450 px wide even with nothing typed), and their width check compares against that baseline, measured by `measureShell` before the feature's own content.
- Every step that a break would silence goes through `gate(step, label, expression, timeoutMs)` from `scenario.ts`: a bounded wait (4 s by default) that records the named check and, on failure, stops the scenario with that check as the only FAIL line. Add a `gate`, not a bare `page.waitFor`, for any step whose outcome is a user-visible behaviour.
- The composer popovers (`config-popover`, `session-popover`, `folder-popover`) are Base UI popovers in a portal, positioned after they open and animated for 100 ms. `Page.click` waits until the element's box has not moved for three frames (`waitStill` in `cdp.ts`); a click computed during the animation lands on a neighbour row. Escape is read in the capture phase of `document`, because Base UI stops the event for its own handler.
- The search box of a value list is a cmdk `combobox` named `Search <name>`. Focus stays in it; the highlighted value is `aria-selected` and named by `aria-activedescendant`. A list with no search box takes focus on its root (`[cmdk-root]`).
- The completion menu is a cmdk list: the listbox is `completion-menu` (with `data-kind` and `data-opens`), the textarea's `aria-controls` and `aria-activedescendant` are copied from the ids cmdk generated.
- `delete-session` deletes every session of the run first (through the API), so launch a run for it or run it last.

- The mock stream timers run in the browser, so a screenshot taken 1 to 2 seconds after load shows the paragraph mid-stream. Scenarios wait for the text they assert on.
- `drive.ts` needs Node 24 or later (type stripping and global `WebSocket`).
- `real-skill-review` changes the threshold to 2 and writes the fake agent's plan file (`plan` in `run.json`); run it once per launch.
- Never pick Claude Code, Codex, OpenCode or Pi in a real run unless the scenario is meant to: the registry marks them installed when `bunx` is on PATH (Pi always), and they would start a real agent. Every scenario but `real-codex` picks `fake`. `real-codex` throws unless `MISHU_REAL_CODEX=1` (it spends the user's Codex quota) or `MISHU_CODEX_TARGET=fake` with `MISHU_DEV_FAKE_CODEX=1` at launch; read `features/real-codex.md`. Never run it in CI or the release gate.
- `launch.sh` exports `MISHU_FAKE_AGENT_SLOW_CHUNK_MS` (default 1200) so the fake agent's `slow` prompt lasts about 12 s; the comms scenarios need a child that stays busy.
- `built` mode needs `apps/web` to build; the launcher waits up to 60 seconds for the first answer.
- `MISHU_VERIFY_SEED_DATA=<an earlier run's data dir>` copies it into the new run's data dir before the server starts, so a real-agent scenario can continue a session instead of spending another turn (`MISHU_REAL_CONFIG_REUSE=1` for `real-config`).
- The plugin views get their Tailwind classes from `@source "../../../../plugins/*/src/client/**/*.{ts,tsx}"` in `apps/web/src/styles/globals.css`. A class that is missing from a plugin screen (a utility with no effect, `getComputedStyle` giving the default) means a file outside that glob holds it, or the glob matched nothing. Check with `rg 'the-class' apps/web/dist/assets/index-*.css` after a build.
- `real-paper-*` scenarios build the web app once into `$RUN/paper-dist` and reuse it for the rest of the run, and `real-import` serves `apps/web/dist`. After a CSS or component change, rebuild `apps/web/dist` and delete `$RUN/paper-dist`, or the shots show the old styles.
- When the shell was started by a Mishu host, unset every `MISHU_*`, `INIT_CWD` and `npm_*` variable for `launch.sh`, `doctor.sh`, `drive.ts` and `cleanup.sh` (for example `env -u MISHU_PORT ...`), or the run fights the host for port 4317 and writes into the user's own data dir.
- A computed `background-color` now serializes as `oklch(...)` because the palette is written in oklch; compare against that, not an `rgb(...)` literal.
- A run's server data lives in `$RUN/data`. It stays after cleanup with the rest of the evidence.

## Pane boundaries

Every boundary between two panes has the same handle (`[data-resize-id]`, an ARIA separator), the same saved size (`<data dir>/layout.json`), a double click to reset and the keyboard. `features/resizable-panes.md` has the details.

| id | aria-label | boundary | default | min | max |
|---|---|---|---|---|---|
| `sidebar` | Resize sessions sidebar | sessions sidebar and main column | 280 wide | 200 | 480 |
| `panel` | Resize side panel | main column and side panel | 380 wide | 280 | no cap of its own, the main column keeps 360 |
| `active` | Resize Active list | session list and Active list, in the sidebar | auto, up to 300 high | 72 | 600, and the sidebar height minus 180 |
| `terminal` | Resize terminal | conversation and terminal dock | 300 high | 120 | 900, and 70% of the main column |
| `peek` | Resize source preview | PDF and its source lines | auto, up to 160 high | 48 | 600, and 60% of its column |
| `settingsNav` | Resize settings navigation | Settings navigation and page | 188 wide | 140 | 320 |
| `paperRuns` | Resize runs list | runs list and run, in the paper-pipeline page | 240 wide | 160 | 480 |

Not resizable, on purpose: the rail (a fixed icon strip), the title rows and tab strips (fixed chrome), the composer (it grows with its text), the widgets in the sidebar footer (they take their content's height).

## Break each resize check once

```bash
RUN_MOCK=<mock run dir> RUN_REAL=<real run dir> node .claude/skills/verify-mishu-web/scripts/breaks-resize.ts [word...]
```

Same runner as the Plugins breaks. Eleven breaks: the server stops writing the file, the provider ignores the saved sizes, a double click does not reset, a reset keeps the saved size, the handle loses `role=separator`, Home and End are swapped, the main column minimum is dropped, the collapse threshold is dropped, the handle loses `--wails-draggable: no-drag`, the panel never floats over the main column, the panel handle grows the wrong way. Each runs the part of `resize-panes` or `real-resize-panes` that guards it (the server break starts a fresh real run and also runs `apps/server/test/layout.test.ts`). Expect `11 of 11 breaks caught`; run `git status` afterwards.

## Long-session performance

`scripts/long-session-perf.ts <run-dir> <out.json> <cpu-rate> <session-id>...` measures, against a real or built run whose data dir holds long sessions (copy them in with `MISHU_VERIFY_SEED_DATA`): keystroke to paint, main-thread task per keystroke, DOM nodes, JS heap, idle work and the time from clicking a session row to a settled scroll position, first visit and revisit. `COUNTS=1` (dev build only) also counts React components rendered per keystroke and while idle. Each keystroke row also has `syncPerKeyMs`, the time from the key to a forced style and layout pass (the mean of all keys, so it resolves below the 1 ms timer of WebKit). `scripts/long-session-perf-webkit.ts` runs the same page script in a WKWebView (macOS, `WEBKIT_VISIBLE=1`; the window stays occluded, so its timings are main-thread only).

`PAGE_QUERY` (for example `PAGE_QUERY='?flag=1'`) puts a query string on the URL the script opens, so a branch can be measured with a dev-only switch on and off from the same build. Measure the baseline at least twice before reading a difference: the first-visit open time moves by about 15 ms at 1x and 50 ms at 4x between two runs of the same build.

`scripts/animation-composite.ts <run-dir> <path-and-hash> [ignored-name...]` traces 2.5 s of a loaded page and lists every running CSS animation with how many of them the compositor does not run. It exits 1 when one stays on the main thread (a running row that animates `background-position`, `mask-position` or a registered property repaints text on every frame; `transform`, `opacity` and `clip-path` do not). Against a mock run: `animation-composite.ts <mock run dir> '?mock=1#/sessions/s-fix-flaky' visibility`; the `visibility` ones are Tailwind's `content-visibility` transitions and are ignored by name.

## Chat bridge (AI SDK `Chat` per session)

`apps/web/src/chat/` turns a session's event log into AI SDK UI messages (`useSessionChat(sessionId)`). Since slice S3a the conversation column reads only that path: `Conversation` calls `useChatConversation(session.id)` (`conversation/use-chat-conversation.ts`), which reads one snapshot of the Chat and its meta (`SessionChat.getSnapshot`, published once the queue of events is empty and the Chat has taken every chunk, so a rejected prompt or a finished turn is never seen half applied) and draws the messages as the timeline items the rows take (`conversation/items.ts`, cached per part so a reply that grows renders only itself; a tool, thinking or plan item carries its part, and a tool item reads it through `toolFacts`). The subagent view reads the same path (it derives its own items from the parent tool's child message, and from `viewOfEvents` for a Codex thread). The shell (`App`, side panel) reads the same snapshot, so an open session holds one session event stream next to the page's app stream. `real-bfcache` and `real-resume-on-return` count them (`READERS`, and `real-bfcache` also counts all open EventSources: two).

Its checks are unit tests that call it the way the transcript does:

- `apps/web/test/chat-parity.test.ts`: the messages built from each recorded or mock log carry the content the retired reducer drew (`fixtures/reducer-golden.json`). `items.test.ts`: the items drawn from the messages give the same segments and turn ends, keep the object of every item whose part did not change, and draw a thinking item as running while its reply is in flight.
- `chat-live.test.tsx`: the same log played event by event through a `SessionChat` (and cut in the middle, as a reload would) builds the same messages as a replay.
- `chat-stream.test.tsx`, `chat-session.test.tsx`: Chat status, send, steer, queue and permission routes, cursor resume, reset. `chat-visibility.test.tsx`: the Chat's stream closes after the grace period of a hidden tab and reopens after the last cursor.
- `chat-render-isolation.test.tsx` and `render-isolation.test.tsx` (through `Conversation`): no row renders on a keystroke or a clock tick, and only the reply that grew renders on a delta. `transcript-window.test.tsx`: the window and the jumps through `Conversation`, . `use-chat-conversation.test.tsx`: the user message, the run state and the error of a failed turn arrive together, and a switch of session never shows the old messages. `segment-keys.test.tsx`: two replies of one agent message with a tool between them get two keys.
- `chat-translate.test.ts`, `chat-state.test.ts`: one case per kind of event, the structural sharing of parts.
- `apps/server/test/client-message-id.test.ts`: the prompt route keeps the id the client chose.

Scenarios on this path: `streaming-chat`, `failed-turn`, `approval-card` (mock); `real-welcome`, `real-pong`, `real-edit`, `real-reload`, `real-bfcache` (built), `real-scroll-follow`, `real-skill-review`, `attachments`, `real-import`, `real-branch` (a run launched with `MISHU_FAKE_FORK=1`), `real-codex` (`MISHU_CODEX_TARGET=fake` and `MISHU_DEV_FAKE_CODEX=1` at launch and at drive time).

Handles of the transcript after S3a, besides the `data-testid` list above: `data-slot="transcript"` on the column (`role="log"`, the `data-testid="transcript"` scroller is `role="region"` named Messages), `data-slot="markdown"` (with `data-variant="chat"` in replies) and `data-slot="markdown-block"` on rendered Markdown, `version-switch` and `version-count`, `user-time`, `user-files`, `pdf-chip`, `mention-chip`, `a2ui-action-line`, `a2ui-pending`, `branch-marker`, `imported-marker`, `load-earlier` and `jump-to-latest`. The message footer buttons keep `msg-copy`, `msg-edit`, `msg-rewind` and `msg-retry` (an `aria-label` names each, and `title` carries the reason while one is disabled). The jump flash is `[data-jumped]`, drawn by `globals.css`.
