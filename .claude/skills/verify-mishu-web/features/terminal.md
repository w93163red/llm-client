# Terminal

The rail's Terminal button opens a panel under the conversation with a real shell for the open session, running in the session's folder. The shell belongs to the server, so a reload finds it again and replays what it printed. Closing a tab kills its shell. A tool call that carries a display terminal (a command an agent ran) draws its colored output in the tool card, read-only.

## Sub-features

- `terminal-open` opens the panel with one live shell in the session folder, and a second one from the plus button.
- `terminal-io` runs what the user types and shows the output.
- `terminal-resize` follows the window size, so `stty size` agrees with the panel and the server.
- `terminal-reload` keeps the shell across a page reload and replays its output. The panel's open state is remembered per session in `localStorage` (`mishu.terminal.open`), so a reload reopens a panel that was open and keeps closed one that was hidden.
- `terminal-tab` is a `role=tab` of a Tabs list in the dock header; its close button `terminal-close` is the next sibling element.
- `terminal-close` kills a shell and the command running in it when its tab is closed, and kills the shells of a session that is deleted.
- `tool-terminal` draws the display terminal of a tool call with its ANSI colors, no keyboard input and the exit code in the row.

## How to get to it (user POV)

- Open a session, press the Terminal button (the last button of the first group on the rail), type in the panel.
- Send `termout` to the fake agent to get a tool call with a display terminal.

## Driving it with drive.ts

Preconditions: a real or built run (the mock API has no shell). The doctor spawns a pty to prove the native module works.

- **Run.** `node scripts/drive.ts "$RUN" real-terminal`.
- **Tool call.** The scenario starts a fake-agent session, sends `termout`, and waits for `[data-testid="tool-terminal"]`. Its rows contain `TERMINAL-MARKER first` and `red line`, an `.xterm-fg-2` span holds `TERMINAL-MARKER` (green), the tool row reads `exit 0`, and typing into it changes nothing. Screenshot `real-terminal/tool-terminal.png`.
- **Open.** `[data-testid="rail-terminal"]` is clicked. `[data-testid="terminal-view"][data-link="live"]` appears, and `GET /api/sessions/<id>/terminals` lists one terminal whose `cwd` is the session folder.
- **Type.** The scenario clicks the screen and inserts `echo "MARK-$((20+22)) CWD=$PWD"`, then Enter. The rows (`.xterm-rows`) must contain `MARK-42 CWD=<folder>`. Screenshot `panel-marker.png`.
- **Resize.** `Emulation.setDeviceMetricsOverride` shrinks the window. The server's `cols` changes, and `stty size` printed in the panel equals the server's size. Screenshot `resized.png`.
- **Reload.** After `Page.reload` the panel opens again by itself, the shell pid is still alive, and it replays `MARK-42 CWD=<folder>` on the same terminal (one tab, no new terminal). Typing `echo "AFTER-$((1+2))"` prints `AFTER-3`. Screenshot `after-reload.png`.
- **Close.** The plus button adds a second terminal, a `sleep 4545` runs in it, and the tab's close button removes it. The shell pid and the sleep are gone.
- **Session delete.** The scenario creates a second session and terminal through the API, writes its pid to `$RUN/terminal-pids.txt`, then deletes the first session with `DELETE /api/sessions/<id>`. Its shell pid is gone and the other session's shell is alive. `cleanup.sh` later checks that the server stop killed the recorded shell.

## Gotchas

- Rows wrap at the panel width. The scenario removes the line breaks before it matches text, and it uses `(?!\d)` instead of `\b`, because the next row starts right after the digit.
- `launch.sh` sets `MISHU_TERMINAL_SHELL=/bin/sh` for the run. Without it the panel starts the user's login shell, with the user's prompt.
- The terminal is off when the server listens beyond loopback (`MISHU_HOST=0.0.0.0`). The panel then shows the server's refusal.
- The xterm.js code is a separate chunk that loads when the panel or a tool card terminal first renders.
- `real-terminal` creates its own sessions and leaves one terminal running on purpose, for the shutdown check in `cleanup.sh`.
