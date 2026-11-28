# Mishu web verification map

This directory is the maintained source for verifying the user-facing behavior of the Mishu web UI. Read this index before driving the app, then use the matching feature file.

## Baseline preconditions

- Launch with `scripts/launch.sh` and require `scripts/doctor.sh` to exit 0.
- Mock runs (the default): every URL carries `?mock=1`. The mock backend seeds the same sessions on each page load.
- Real-server runs (`MISHU_VERIFY_MODE=real` or `built`): no `?mock=1`. The server starts with the fake ACP agent and an empty, throwaway data directory.
- Never drive an instance this run did not start.

## Driving conventions

- Use `scripts/drive.ts <run-dir> <scenario>`. The scenario named in each feature file is the recipe.
- Prefer `aria-label` and `data-testid` handles over CSS selectors or coordinates.
- Treat quoted labels and ids as literal.

## Proof and skip reporting

- Capture the user action and the resulting state, not only the final screen.
- UI proof includes a full-window screenshot at 1440x900 with the Mishu brand visible.
- Record the feature file and scenario name with every artifact.
- Report an unreachable path with the attempted command. Do not report a skipped entry point as verified through a different path.

## Feature entry contract

Each feature file starts with an H1 and one paragraph. It then uses exactly four H2 sections: `Sub-features`, `How to get to it (user POV)`, `Driving it with drive.ts`, `Gotchas`.

## Features

- [Shell layout](./shell-layout.md) covers the rail, sessions sidebar, folder groups, child-count chip, the flat search field, the Agent bridge status row, header and composer chrome. Scenario `shell-layout`, and `flat-sidebar` for the flat look in light and dark.
- [Agent marks](./agent-marks.md) covers the agent logos that replace the letters, in every place they appear, in light and dark, and that each is legible at 16 and 13 px. Scenarios `agent-marks` (mock) and `real-agent-marks` (real).
- [Card edges in WebKit](./card-edges.md) covers the outline of the Plugins cards and of the Settings fields as WebKit paints it. Script `edges.ts`, not a drive.ts scenario.
- [Skill sources](./skill-sources.md) covers the Skill sources section of the Skills page: the add form, the source cards with status, skills, skipped folders and missing tools, Sync, Reset to remote and Remove behind a confirm, the sync interval and the source label in the skill table, in light and dark. Scenario `settings-sources` (mock), and the form fields in `edges.ts`.
- [Settings Close button](./settings-close.md) covers the Close button of the Settings dialog sitting in its own bar, so that no control (Sync all, Background fork, the Writing engine buttons) scrolls under it, on every Settings page and at five window sizes, in Chrome and in WebKit at 1x, light and dark. Scenarios `settings-close` (mock) and `real-settings-close` (real), script `settings-close-webkit.ts`, and `breaks-settings-close.ts`.
- [Send key](./send-key.md) covers the choice between Enter and ⌘Enter, the key named on the button and the placeholder, and the input-method guard (Chrome's event order and WebKit's, where the confirming Enter arrives after compositionend). Scenario `send-key` and script `ime-webkit.ts`.
- [Context menus](./context-menu.md) covers the Mishu right-click menus on session rows, sub-sessions, messages and tool rows, the browser menu kept in text fields and over selected text, the keyboard way in, the edge flip, Ask another agent and Send message, in Chrome and with real right clicks in WebKit. Scenarios `context-menu` (mock) and `real-context-menu` (real), script `webkit-menu.ts`, and `breaks-context-menu.ts`.
- [Resizable panes](./resizable-panes.md) covers the seven drag handles (the sessions sidebar, the side panel, the Active list, the terminal dock, the source preview, the Settings navigation, the paper runs list): pointer drag within the limits, the size kept on the server across a reload, double click and Enter to reset, the arrow, Home and End keys, closing by a far drag and reopening at the saved width, the main column's 360 px with the panel and sidebar floating over it in narrow windows, the press 6 px under the top edge in the shell, 2x, light and dark. Scenarios `resize-panes` (mock) and `real-resize-panes` (real), script `resize-webkit.ts`, and `breaks-resize.ts`.
- [Active list](./active-list.md) covers ordering, the second line and opening a session from a row.
- [Failed turn](./failed-turn.md) covers the `Turn failed.` row, the idle composer, the `Failed` marker, reload replay and recovery, in mock and real runs.
- [Stop during a permission request](./stop-during-permission.md) covers Stop on the approval card, a request that arrives after Stop and reload, against the real server.
- [Send while the agent works](./send-queue.md) covers a message sent during a turn: queued above the composer with Edit and Remove, the same queue in a second browser, kept through a reload, paused at Stop with a Resume queue button, sent after the turn in order, and the server's reason when a send fails. Scenario `real-send-queue`.
- [Stop](./stop.md) covers Stop in the composer ending the turn at once and completely: Send back within 500 ms, no late text or thought after it, a running tool row shown failed and its shell killed, a `pong` sent right after a Stop answered by exactly `pong`, the same transcript after a reload, and the Messages tab row `held` for a message to a stopped session. Scenarios `real-stop` and `real-stop-held`.
- [Streaming chat](./streaming-chat.md) covers streamed markdown, tool rows, the working row and sending a message.
- [Approval card](./approval-card.md) covers the permission card replacing the composer and answering it.
- [New session](./new-session.md) covers the welcome screen: folder, agent picker with not-installed agents disabled, first message.
- [Folder picker](./folder-picker.md) covers Browse next to the folder field: the native macOS chooser behind the shell, the in-page folder browser without it (home start, up, subfolders, hidden folders off by default, Cancel), recent folders from existing sessions, and typing a path by hand.
- [Server outage](./server-outage.md) covers the plain-words message and the automatic retry of GETs when the server cannot be reached, no retry of POST and DELETE, and the connection banner with its Retry button, in light and dark. Scenario `real-server-outage`.
- [Real server end to end](./real-server.md) covers pong, edit with approval, background shells and reload replay against `apps/server`. `real-bfcache` is built mode only and is skipped in a `real` (Vite) run.
- [Real Codex in the web UI](./real-codex.md) covers Codex chosen on the welcome screen: pong, the `Ask before edits` toggle, the approval card with Allow once and Reject. Gated by `MISHU_REAL_CODEX=1`.
- [Codex failure shown once](./codex-errors.md) covers one error row for a Codex tokens-per-minute failure, the transport warning as its own notice, the Choose another model button that opens the model picker, and reload replay, against the fake Codex profile.
- [Composer settings](./composer-settings.md) covers the one settings control in the composer and in the new-session bar: its summary, the popover, keyboard use and Escape, in light and dark.
- [Agent config settings](./agent-config.md) covers one popover row per advertised config option in the composer (model, effort found by category, switch for a boolean), the value the agent confirmed, restore in the agent's order after the agent restarts, inheritance by a new session and the effort carrying between agents. Real model change on Codex and Claude is gated by `MISHU_REAL_CODEX=1` and `MISHU_REAL_CLAUDE=1`.
- [Markdown preview](./markdown-preview.md) covers the side panel's Markdown tab: the folder's .md files listed newest first without the ignored ones, the Markdown, table, code, KaTeX and image rendering, raw HTML shown as text, live updates without a reload that keep the scroll position, relative and #anchor links, .md paths in the transcript and tool rows that open it, the empty state and a narrow window, in light and dark, against the real server. Scenario `real-markdown-preview`.
- [Right panel tabs](./panel-tabs.md) covers slot-fed tabs, the conditional Tasks and Messages tabs and closing the panel.
- [Agent comms](./agent-comms.md) covers delegated sessions: the Active list "from" line, the child chip, tool row and header links, the Tasks and Messages tabs, and live updates, against the real server.
- [Skills settings and skill review rows](./skills-settings.md) covers the Settings dialog, the Skills page, saving the threshold across a reload, the review log, ownership and the transcript row.
- [Search](./search.md) covers the rail Search button and Cmd+K, grouped results with marked snippets, English and Chinese queries (2 and 3 characters), and opening a result scrolled to the matched message, against the real server.
- [Scroll follow](./scroll-follow.md) covers the transcript scrolling to the end on a send, following a streamed reply with math and a late image, letting go on a wheel up, the Jump to latest button, landing at the end when a session opens, and search jumps, against the real server. Scenario `real-scroll-follow`.
- [Image attachments](./attachments.md) covers the attach control (enabled for a PDF whatever the agent reports, and why an image is refused), paste, drop and the picker, resize in the browser, thumbnails with remove and full size, reload, a rejected image that keeps the draft, the same attach control on the welcome screen, and deleting the session.
- [Composer completion and PDF attachment](./composer-completion.md) covers a PDF in the tray, the transcript and the PDF tab (and its reload replay), the `/` menu of the agent's commands (filter, wrap, Enter, Tab, Escape, ghost hint, refreshed commands, the welcome composer) and the `@` menu of files (git-ignored files never listed, mention chip, the text keeping `@path`, the agent reading the file, the welcome composer with and without a folder), in light and dark and at 360 px. Scenarios `composer-pdf`, `composer-slash`, `composer-slash-none` and `composer-at`.
- [Delete a session](./delete-session.md) covers the delete control on session rows and in the header, the confirm dialog, the disabled reason while a session runs, the server refusal, and where the UI goes afterwards.
- [Terminal](./terminal.md) covers the rail's Terminal button: a shell in the session folder, typing, resize, reload replay, closing a tab, and the display terminal drawn in a tool card, against the real server.
- [Theme](./theme.md) covers light, dark, system and persistence.
- [Plugin UI](./plugin-ui.md) covers a built-in plugin's own screens loaded through its client export: its rail entry and badge, its page, its side panel tab and its Settings page, a failing view shown as its own error, disable and enable of the plugin mounting and unmounting the views live, the chunk fetched on demand, and the chunk served behind the headless password. Scenarios `real-plugin-ui` and `real-plugin-ui-headless`, and `breaks-plugin-ui.ts`.
- [Plugin UI](./plugin-ui.md) covers a built-in plugin's own screens loaded through its client export: its rail entry and badge, its page, its side panel tab and its Settings page, a failing view shown as its own error, disable and enable of the plugin mounting and unmounting the views live, the chunk fetched on demand, and the chunk served behind the headless password. Scenarios `real-plugin-ui` and `real-plugin-ui-headless`, and `breaks-plugin-ui.ts`.
- [Paper pipeline screens](./paper-pipeline.md) covers the plugin's run page, new-run form, decisions, Run tab and Settings page, driven against a real server with a canned run.
- [Plugins page](./plugins.md) covers the rail Plugins button, the list with state, services and Core marks, the on and off switches, the dependents dialog, adding and uninstalling a local folder, a plugin that fails at start and Retry, choices kept across a server restart, state pushed over the event stream without polling and after a reconnect, safe mode with its banner and Restart normally, the crash-loop offer, and the warning before a retry while an earlier start still hangs.
- [Titlebar](./titlebar.md) covers the shell flag, the drag regions, the traffic light padding, drag and zoom messages, the band for the lights that only the shell has (a browser starts at the top edge), and that a plain browser has no drag regions.
- [Sign-in](./login.md) covers the server's login page in light and dark, a wrong and a right password, the HttpOnly cookie, the rail's sign out button (only when the server wants a sign-in), and the dialog that appears when the session ends while the page is open, in a mock run and against a real server with a password.
- [Work groups](./work-groups.md) covers the collapsed group of an agent's thinking and tool calls after a user message, its summary header, what stays visible (approval, failure, running step), the search jump into it and the subagent steps nested under their Task row. Scenarios `real-work-group` (fake agent) and `real-agent-work-groups` (real agents).
- [Agent work](./agent-work.md) covers the Work tab (the task list, the subagents with their state, and the sessions this one delegated to), the strip above the composer, the jump from a subagent row to its group in the transcript, Stop and reload, and what each agent sends: the `real-agent-work` scenario with the fake agent's `run-agent-work` directive.
- [Resume on return](./resume-on-return.md) covers a hidden tab coming back: the stream reopens after the last cursor, the transcript, tool terminals and Terminal panel stay, only new events arrive, and a server restart while hidden replaces the state once. `real-resume-on-return` and `webkit-resume.ts`.
- [Edit, rewind, retry and copy](./branch.md) covers the hover bar and context menu of a message, the inline editor, the rewind dialog with its limits note, the branch marker with Undo file restore, the version arrows and the sidebar mark. `real-branch` drives it; `branch-webkit.ts` paints it in WebKit.
- [Import an earlier agent session](./import.md) covers the new-session button and the folder menu entry, the dialog listing an agent's own sessions newest first (title, folder, time, the standing note naming the agent, the Read from caption, the Active recently warning), search and folder filter with No session matches, the server's sentence when an import fails, the imported transcript with its marker, a reply that still has the earlier context after a reload and a server restart, the In Mishu row with Open, the rewind of a message from before the import (conversation only, files unavailable) and the layout at 1100 and 360 px in light and dark, in Chrome and WebKit. Scenario `real-import`.
