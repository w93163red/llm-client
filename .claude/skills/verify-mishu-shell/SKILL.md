---
name: verify-mishu-shell
description: Use to prove the Mishu macOS shell (apps/shell, Go + Wails v3) works (the Linux build of the same shell is driven in containers by the Debian part of verify-mishu-package). Launches the built Mishu.app binary headless or as the real app, checks the process, ports and flock, then drives the front door (no cookie refused, cookie URL gives 302 plus HttpOnly cookie), SSE flushing, the single-instance lock, kill -9 of Node (restart on a new port), quit and shell-killed cleanup, the real window, the tray item, the quit confirmation and hide on close. Reach for it after any change under apps/shell, apps/server/src/main.ts startup code, or the build:shell script.
---

# Verify the Mishu shell

The shell (`apps/shell`) is a Go program. It starts the Node server in its own process group on a free 127.0.0.1 port, puts a reverse proxy in front of it that demands a per-launch secret cookie, and shows the proxy URL in a WKWebView window. This skill runs the real built binary and proves each of those behaviors from outside, with `curl`, `lsof` and `ps`. The agent behind the server is the fake ACP agent (`MISHU_DEV_FAKE_AGENT=1`), so a run needs no login and no network.

Prerequisites: macOS, `go`, `node` 24 or newer, `npm`, `curl`, `jq`, `lsof`, `perl`, and `swiftc` for the window check. Run commands from any directory in the repo. `S` means the scripts directory:

```bash
S=.claude/skills/verify-mishu-shell/scripts
```

## Linux

The shell also builds for Linux (GTK 3 and WebKitGTK 4.1, `-tags gtk3`). Everything below is macOS. The Linux scenarios (window, close, quit dialog, folder chooser, single instance, killed shell) run in `verify-mishu-package`'s Debian part. The Go tests run in a container: `docker run --rm --init -v "$PWD":/src:ro -w /src/apps/shell mishu-linux-deb-builder:arm64 go test -tags gtk3 ./...` (`--init` so orphaned grandchildren are reaped). On Linux the verify hooks quit on SIGHUP, not SIGUSR1, which WebKit owns.

## Isolation

Each run gets its own data dir under `.scratch/verify-shell/<timestamp>/data` (gitignored), so the shell's `~/.mishu` is never touched and the flock is the run's own. The shell picks its own free ports. `launch.sh` refuses to start while a run is recorded as alive. Every other script drives only the shell recorded in `.scratch/verify-shell/current.env`. Never point these scripts at a Mishu you did not start with `launch.sh`.

A run never writes into the user's home. Every launch starts its server or app through the shared helper in `scripts/verify/common.sh` (`isolated_run`, `isolated_open_args`) or, in TypeScript, `scripts/verify/isolation.ts` (`isolationEnv`, `VerifyServer`). The helper points `HOME`, `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `ZDOTDIR` and the `XDG_*` folders at `<scratch>/home`, and writes `library` and `publishTo` for skill review into `<data>/skill-review/settings.json`, so the agent skill folders (`~/.claude/skills`, `~/.agents/skills`) are `<scratch>/home/...`. `doctor.sh` fails when the data dir, the skill library or a publish folder is outside `$VERIFY_SCRATCH`. The scratch `HOME` does not move Foundation's own folders: the app still writes `~/Library/Caches/app.mishu.shell`, `~/Library/WebKit/app.mishu.shell` and `~/Library/Preferences/app.mishu.shell.plist`. A repo test (`test/verify-isolation.test.ts`) fails when a verify launch starts a server without the helper. A run that drives real Claude or Codex needs their login, so it keeps the real `HOME` (`MISHU_VERIFY_REAL_AGENTS=1` at launch); the server still publishes into the scratch folders, and only the agents' own session stores (`~/.claude/projects`, `~/.codex/sessions`) are written.

## Launch

```bash
$S/launch.sh            # headless: the binary with MISHU_SHELL_HEADLESS=1, no window
$S/launch.sh app        # the real .app through `open -n`, with a window and tray item
```

Both build `apps/shell/build/Mishu.app` first when it is missing or when a file under `apps/shell`, `apps/server/src` or `apps/web/src` is newer than its binary (`npm run build:shell`). Launch waits up to 30 s for `shell-state.json` in the data dir to show a server port, then prints the shell pid, proxy port, server port, the evidence dir and the data dir. Headless mode prints `MISHU_LAUNCH_URL=...` on stdout (into `shell.stdout` in the evidence dir). The shell writes the same URL to `shell-state.json` (mode 0600); the scripts read it from there.

## Doctor

```bash
$S/doctor.sh
```

Read-only. Run it first and whenever a result looks odd. It checks that the recorded pid is our Mishu binary, that the state file names it, that `shell.lock` is held by that pid (lsof), that the proxy port is listened on by the shell on 127.0.0.1, that the server is a child of the shell leading its own process group and listening on 127.0.0.1 on a port it owns, that a request without the cookie gets 403, and that a request with the cookie reaches the server (registry lists `fake`). In `app` mode it also checks LaunchServices reports a Foreground app. Exit 0 means worth driving; any `FAIL` line means stop.

## Drive

Read `features/README.md`, then the feature file for the change. Scenarios:

```bash
$S/drive.sh gate      # front door
$S/drive.sh sse       # SSE reaches the client as it is written
$S/drive.sh lock      # second instance refused
$S/drive.sh restart   # kill -9 Node, new port, same proxy and cookie
$S/drive.sh restart-api   # the page's Restart server route: refusals, a frozen server replaced, no crash counted, safe mode on request
$S/drive.sh start-crash   # a server that crashes while it starts: the fourth start is in safe mode with the reason; needs no launch.sh run
$S/drive.sh quit      # SIGTERM the shell: nothing left behind
$S/drive.sh pick-api  # the page's folder chooser route: refusals, 501 in a headless shell, the folder listing behind the cookie
$S/drive.sh all       # gate, sse, lock, restart, restart-api, pick-api, quit
$S/drive.sh orphan    # SIGKILL the shell: the server must still die (needs its own run)
$S/drive.sh window    # app mode only: Foreground app, WKWebView loaded the page, an on-screen window
$S/drive.sh dialog    # the "Mishu could not start" dialog (same as $S/dialog.sh); needs no launch.sh run
$S/drive.sh titlebar  # no title bar strip: the window frame is as tall as the configured content (same as $S/titlebar.sh); needs no launch.sh run
$S/drive.sh tray           # the menu-bar item and the app icon; needs no launch.sh run
$S/drive.sh quit-dialog    # SIGUSR1 quits at once when idle and shows the confirmation when busy; needs no launch.sh run
$S/drive.sh hide-on-close  # SIGUSR2 hides the window, Node lives, reopen shows the same window, a page load never shows a closed window; needs no launch.sh run
$S/drive.sh folder-dialog  # Browse in the real page opens the native open panel: a new window for the shell pid; needs no launch.sh run
$S/drive.sh bridge         # the real WKWebView bridge, a drag reaching Wails, full screen reaching the page; needs no launch.sh run
$S/drive.sh zoom           # a double click zooms, the next restores the exact frame, the System Settings choice is followed; needs no launch.sh run
```

`dialog` runs alone and cleans up after itself. It holds a scratch data dir with `scripts/hold-data-dir.ts` (the server's own `acquireDataDirLock`), opens the real `Mishu.app` on it with a scratch `HOME`, and lists the app's windows with `scripts/winlist.jxa` (JXA, CoreGraphics) before and after the shell's 60 s lock-wait bound. A new window of 200 to 700 points each way for the shell pid must appear, after `gave up waiting for the data dir` in `shell.log`. Then it sends SIGTERM (SIGKILL if the app stays up) and checks that nothing holds the locks. It takes about 70 s with the dialog and up to 100 s when the dialog is missing (red). Its evidence is `dialog-<timestamp>/` next to the other runs: `windows-before.txt`, `windows-after.txt`, `windows-new.txt` (window number, layer, width, height), `shell-log-lines.txt`, `drive.log`.

`tray`, `quit-dialog` and `hide-on-close` are self-contained like `dialog`: each opens the real `Mishu.app` through `open -n` with a scratch `HOME` and data dir, and quits it. The shell has two same-user triggers for them, because Cmd+Q and the red button need an Accessibility grant: SIGUSR1 asks the shell to quit through the same `ShouldQuit` gate as Cmd+Q, and SIGUSR2 emits the `WindowClosing` event the red button emits. Both exist only in window mode.

- `tray` lists the menu bar with `scripts/statusbar.jxa` (layer 25, y 0, every owner) before launch and after. On macOS 26 Control Center owns third-party status items, so the pid filter used for windows finds nothing; the proof is a new item that is as high as the other items and as wide as it is high (up to 1.5 times; the old text label was wider). It also checks `CFBundleIconFile`, unpacks `Mishu.icns` and reads its largest image, and that the item leaves the bar when the app quits.
- `quit-dialog` runs twice: idle (SIGUSR1, the app exits, no dialog) and busy (a fake-agent session held in `running` by `MISHU_FAKE_AGENT_SLOW_CHUNK_MS=20000`, SIGUSR1, a new 200 to 700 point window for the shell pid, the app and session still alive).
- `hide-on-close` records the main window number, sends SIGUSR2, and checks the window leaves the on-screen list while the shell, its lock, Node and the tray item stay. It then runs `open` on the bundle (the reopen event a Dock click sends) and requires the same window number back and no second Mishu process. A window that was destroyed and rebuilt would have a new number. It waits for the frame to be the same in two samples before it closes. A second run starts Node through `scripts/slow-node.sh` (a `MISHU_NODE` that sleeps 4 s before it starts the real Node, and answers `--version` at once), closes the window while the first page is still the self-refreshing "Starting Mishu" page, and requires that page loads finishing with the window closed (`page loaded shown=false` in `shell.log`) leave it off screen, including the load of the real app page after Node answers. Wails itself shows the window on every finished navigation, so this run fails on a shell that does not guard against that.

`folder-dialog` is self-contained like `quit-dialog`: it opens the real `Mishu.app` with the verify hooks, waits for the page to report through the bridge, lists the app's windows with `scripts/winlist.jxa`, sends the hook command `browse` (the page clicks its own Browse button, so the request goes through the page's `fetch` to `/__mishu/pick-folder`, the front door and the Wails open panel), and requires a new window of 200 to 1100 points wide and 100 to 900 high for the shell pid, the main window still listed, the app alive, `folder chooser opened` in `shell.log` and no `folder chooser closed` (nobody chose). It quits the app with the panel open. The panel's title and button text, the start folder and the cancel and failure answers are pinned by Go tests with a faked dialog. About 40 s.

`bridge` needs the hooks the shell has only when `MISHU_VERIFY_HOOKS=1` is in its environment. They are one more same-user signal, SIGWINCH, which runs the command named in `<data dir>/verify-command` (`fullscreen`; `browse`, which makes the page click its Browse button; `report`, which makes the page report its state through the bridge; `gesture`, which makes the page act as a pointer would: a double click on the title row, or in full screen a press and move; `resize`, which presses and drags the sidebar's resize handle 6 px from the top edge of the window and reports the handle's width before and after, the element under that point, and the handle's `--wails-draggable`; `reload`) and Wails' debug log on stderr, which lists every `wails:` message it handles. The page's report arrives in `shell.log` as `page report`, so a report at all proves `window.webkit.messageHandlers.external` exists on the page the proxy serves. It checks the report (bridge, `data-shell`, origin, 22px sidebar padding), full screen reaching the page (padding 10px, `data-fullscreen`) and leaving it, the `wails:drag` message in full screen (a synthetic press has no native mouse event, so the drag is sent where Wails ignores it), and a second run with a slow Node where full screen starts while the page is still the Starting page. About 60 s.

`zoom` runs alone too: three runs of the real app with the hooks. In the first, two rounds of a double click (the page posts `mishu:titlebar:doubleclick`, the shell zooms) and a second double click, each round proved by CoreGraphics bounds: larger than the user's frame, then equal to it to the point. In the next two the command line carries `-AppleActionOnDoubleClick None` (frame unchanged) and `Minimize` (the window leaves the on-screen list). The waits are on the shell's `title bar double click outcome=` log line. About 45 s.

`titlebar` runs alone too. It runs the Go test that reads the configured Wails options (`TestMainWindowHasNoTitleBarStrip`), opens the real `Mishu.app` on a scratch data dir and lists its windows with `scripts/winlist.jxa`. A native title bar makes the frame 31 points taller than the configured content (1279 x 851 for 1280 x 820, measured on main); with the hidden full-size title bar it is 1279 x 819. About 15 s.

`quit` and `orphan` end the run, so they come last and each needs a fresh `launch.sh`. Each check prints `PASS <what>` or `FAIL <what>` and is appended to `drive.log` in the evidence dir. The script exits 1 when any check fails.

## Evidence

```bash
$S/evidence.sh
```

Run it before cleanup. It copies `shell.log`, `server.log` and a secret-redacted `shell-state.json` into the evidence dir and writes `SUMMARY.md` and `checksums.txt`. Evidence goes to `<main checkout>/.work/verify-evidence/shell/<timestamp>/` (override the root with `MISHU_VERIFY_EVIDENCE_ROOT`). A run leaves the raw header and body files of every request (`gate-*.headers.txt`, `enter.headers.txt`), `sse-timed.txt` (each SSE line with its arrival time), `drive.log`, and the logs.

Proof standards:

- Use only what a user's machine exposes: the URL in the state file, HTTP, pids, ports and the lock file. Do not edit the data dir or call into Go.
- A refusal is proved by the status code and by the request not reaching the server. An action is proved by its result: after `kill -9`, the new port answers and the old one is closed; after quit, no pid, no process-group member, no listener and no lock holder remain.
- No check here needs a TCC grant. `CGWindowListCopyWindowInfo` targets no other app, so it needs neither Automation nor Screen Recording. It returns each window's owner pid, owner name, layer, bounds, number and on-screen flag. It hides only `kCGWindowName` (the title) and the pixels. Reading a title or clicking a button needs Accessibility or Screen Recording, so this skill never does either; a dialog is dismissed by quitting the app.
- The window check cannot read the page or click the tray or the quit dialog. It proves the app is Foreground, that WKWebView fetched `/__mishu/enter` then `/` (the proxy logs each page load as `page request path=... webkit=...` into `shell.log`; `internal/proxy` tests that line), and that CoreGraphics lists an on-screen window. Text, labels, clicks and the tray icon's template flag are not visible to it, so Go tests with fakes pin them: `shellui_test.go` asserts the exact tray menu rows, the template icon call, the tray click, the quit dialog's title, message and buttons, and what each button does; `TestTrayIconIsABlackOnTransparentTemplateImage` asserts the embedded PNG is 44 pixels square and black on transparent. The "Mishu could not start" dialog is pinned by `TestStartFailureShowsTheDialogOnceAfterTheRefusalBoundThenQuits`. The commands prove the real window or item appears; the tests prove what it says.
- Report a scenario you could not reach with the command you tried and the unmet precondition.

## Cleanup

```bash
$S/cleanup.sh
```

It sends SIGTERM to the recorded shell pid (only if that pid is still a Mishu binary), SIGKILLs a leftover server group by its recorded pid, removes the scratch dir and the state file, and keeps the evidence. It prints the evidence path and file count. Run it after every attempt, including failed ones. Nothing is ever killed by name.

## Helpers

Every script in `scripts/` is executable and invoked above: `launch.sh`, `doctor.sh`, `drive.sh`, `evidence.sh`, `cleanup.sh`. `lib.sh` is sourced by the others. `dialog.sh`, `titlebar.sh`, `tray.sh`, `quit-dialog.sh`, `folder-dialog.sh`, `hide-on-close.sh` and `bridge.sh` are the self-contained commands. `slow-node.sh` is the delayed Node of `hide-on-close` and `bridge`. `windows.swift` is compiled by `drive.sh window`. `winlist.jxa` lists a pid's windows and `statusbar.jxa` the menu bar; `hold-data-dir.ts` serves `dialog.sh`. The icons are rendered by `apps/shell/scripts/render-icons.sh`.
