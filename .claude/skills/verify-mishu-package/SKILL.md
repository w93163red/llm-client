---
name: verify-mishu-package
description: Use to prove the packaged Mishu.app and its DMG work on a Mac that has no repo, no Node, no bun and no claude or codex on PATH. Builds the DMG with `bun run package`, mounts it, copies the app to a scratch folder, launches it through LaunchServices with a scratch HOME, and proves the bundled server and web UI answer, data lands in the scratch Application Support, a fake ACP agent completes a turn, the app survives a move, signing verifies (and Gatekeeper rejects ad hoc as expected), no file in the bundle names the checkout, and the terminal works inside the app (the pty files are executable and signed, a login shell starts and echoes a marker, its child dies with the session), the user's login-shell PATH reaches an agent's tool, and the first-use codex-acp install works through the bundled bun against the real registry (the adapter answers initialize; a login is out of scope). Reach for it after any change under scripts/package, apps/shell config or build code, the server's agent install code (plugins/acp-runtime installer.ts, agents.ts), apps/server/src/login-env.ts, plugins/terminal, or when someone asks whether a DMG is shippable. The Debian package (`bun run package --target deb`) has its own part below: it installs the .deb in clean debian:bookworm and ubuntu:24.04 containers with `apt`, runs Mishu under Xvfb, and proves the install, the front door, a fake-agent turn, the window and its screenshots in light and dark, the folder chooser, the quit dialog, closing the window, a killed shell, the first-use adapter installs, and `apt purge`.
---

# Verify the Mishu package

`bun run package` turns the repo into `dist/Mishu-<version>-<arch>.dmg`. The app inside carries its own Node (the pinned official binary), the bundled server (one rolldown file), the web build and its own bun (the pinned official binary, sha256-checked, signed with the app) that installs the agent adapters. This skill is the proof that the DMG works on another Mac. It runs the real DMG, not the dev `.app` that points at the checkout.

Prerequisites: macOS with a GUI session, `go`, Xcode command line tools, `node` 24 or newer, `bun` (to build only), `unzip`, `curl`, `jq`, `lsof`, `hdiutil`, `codesign`, `spctl`, `osascript`. The build needs the network the first time (it downloads Node and bun, sha256-checked, into `.scratch/package-cache`).

```bash
S=.claude/skills/verify-mishu-package/scripts
```

## Isolation

Each run has a scratch folder outside any git checkout, `~/Library/Caches/mishu-verify-package/<timestamp>` (override with `MISHU_VERIFY_SCRATCH_ROOT`). It holds the mounted DMG, the app copy, the scratch HOME (`home/`) and the fake agent bundle. The app is launched with `HOME` set to that scratch HOME and `PATH=/usr/bin:/bin:/usr/sbin:/sbin`. `launch.sh` first writes a fake `mishu-fake-tool` and `opencode` into `home/fakebin` and `.zprofile`, `.zshrc` (and the bash twins) that put it on PATH and export a variable, which the `login-env` and `terminal` scenarios read. `launch.sh` refuses to run if that PATH finds `node`, `bun`, `bunx`, `claude` or `codex`. Your real `~/Library/Application Support` and `~/.mishu` are never touched. The run record is `.scratch/verify-package/current.env`; scripts drive only the app recorded there.

A run never writes into the user's home. Every launch starts its server or app through the shared helper in `scripts/verify/common.sh` (`isolated_run`, `isolated_open_args`) or, in TypeScript, `scripts/verify/isolation.ts` (`isolationEnv`, `VerifyServer`). The helper points `HOME`, `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `ZDOTDIR` and the `XDG_*` folders at `<scratch>/home`, and writes `library` and `publishTo` for skill review into `<data>/skill-review/settings.json`, so the agent skill folders (`~/.claude/skills`, `~/.agents/skills`) are `<scratch>/home/...`. `doctor.sh` fails when the data dir, the skill library or a publish folder is outside `$VERIFY_SCRATCH`. The scratch `HOME` does not move Foundation's own folders: the app still writes `~/Library/Caches/app.mishu.shell`, `~/Library/WebKit/app.mishu.shell` and `~/Library/Preferences/app.mishu.shell.plist`. A repo test (`test/verify-isolation.test.ts`) fails when a verify launch starts a server without the helper. A run that drives real Claude or Codex needs their login, so it keeps the real `HOME` (`MISHU_VERIFY_REAL_AGENTS=1` at launch); the server still publishes into the scratch folders, and only the agents' own session stores (`~/.claude/projects`, `~/.codex/sessions`) are written.

## One command

```bash
$S/package.sh all                                   # build, install, launch, doctor, every scenario, evidence, cleanup
SKIP_BUILD=1 $S/package.sh all                      # reuse the dmg in dist/
MISHU_PACKAGE_REAL_INSTALL=1 $S/package.sh all      # also run the real first-use install of codex-acp through the bundled bun (about 150 MB)
ARCH=x64 $S/package.sh all                          # needs Rosetta to launch an x64 app on Apple silicon
$S/package.sh break relocate|datadir|repo-path|native-exec|native-sign|login-env|terminal-login|terminal-kill   # one check with a deliberate fault; it must go red
```

Exit 0 means every check passed. `package.sh break <name>` exits 0 only when the check went red.

## Launch, Doctor, Drive

The steps `package.sh` runs, each usable alone: `$S/build.sh [arch]` (runs `bun run package`, records the dmg), `$S/install.sh` (attach the DMG read-only, `ditto` the app out, detach), `$S/launch.sh` (open the copy; waits for `shell-state.json` in the scratch Application Support folder), `$S/doctor.sh` (read-only: the pid is the copy, the server is the bundled node, the front door answers 403 without the cookie), `$S/drive.sh <scenario>`:

| scenario | proves |
|---|---|
| `serve` | the bundled server and web UI answer; the window loaded |
| `data` | all data is under the scratch HOME's `Library/Application Support/app.mishu.shell` |
| `agent` | the fake ACP agent finishes a turn (`pong`) on the bundled node |
| `native` | `pty.node` and `spawn-helper` are in the bundle, are Mach-O files of the app's arch, `spawn-helper` is executable, both pass `codesign --verify --strict` |
| `runtime` | the bundle holds the pinned bun at `runtime/bun/bin/bun` (a Mach-O file of the app's arch that runs as 1.4.2 and passes `codesign --verify --strict`), `shell.json` names it, and the runtime folder holds only `bun` and `node`, node with only its binary and licence |
| `login-env` | the server logged one `login shell environment` line with its time; an agent's shell tool (the fake agent's `run-shell`) finds a command from the scratch HOME's `.zprofile` PATH, reads a `.zshrc` variable, and still has the scratch HOME and `MISHU_DATA_DIR`; the registry lists a fake `opencode` from that folder as installed |
| `terminal` | a terminal created through the front door starts the login shell (it ran `.zprofile`) as a child of the bundled server, echoes a marker from the session folder, and after `DELETE /api/sessions/<id>` the shell and a command started in it are gone |
| `signing` | `codesign --verify --deep --strict` passes, the signature is ad hoc, `spctl -a -vv` rejects (expected), every Mach-O verifies |
| `repo-paths` | no file in the bundle contains the worktree or main checkout path; the copy is outside any git checkout |
| `adapter` | first-use install of codex-acp 2.6.0 from the real registry (registry.npmjs.org) through the bundled bun, then a codex session starts. Needs `MISHU_PACKAGE_REAL_INSTALL=1`; otherwise prints `SKIP` |
| `relocate` | stops the app, moves it to `moved folder/Mishu.app`, launches again, repeats `serve` and `agent` |

The fake agent is not in the release bundle (decision PK5 in docs/decisions.md). `launch.sh` bundles it with `node scripts/package/bundle.ts` into the scratch folder and the app reaches it through `MISHU_DEV_FAKE_AGENT=1` and `MISHU_FAKE_AGENT_ENTRY`.

## Evidence

`$S/evidence.sh` copies the app's `shell.log`, `server.log` and a redacted state file, then writes `SUMMARY.md` and `checksums.txt`. Evidence goes to `<main checkout>/.work/verify-evidence/package/<timestamp>/`: `drive.log` (PASS, FAIL, SKIP lines), `package.log`, `dmg.txt`, `spctl.txt`, `signing-*.txt`, `repo-paths.txt`, `serve-*`, `agent-events.txt`, `adapter-progress.log`, `relocate-launch.txt`.

Proof standards:

- Every check reads what a recipient's Mac exposes: HTTP through the front door, process command lines, files, `codesign`, `spctl`. None needs a TCC grant (`verify-launched-macos-app`). Window checks use LaunchServices and CoreGraphics window metadata only.
- A check proves the packaged copy and not a development fallback: the server's command line must name `Contents/Resources/runtime/node/bin/node` inside the copy.
- The `spctl` rejection is recorded as expected. It changes only when the app is notarized (see docs/install.md and the notarize path in `scripts/package`).
- Not verified here: a Finder double click on a quarantined download (Gatekeeper and App Translocation), the tray and quit dialog (see verify-mishu-shell), and notarization (see signing.md).

## Cleanup

```bash
$S/cleanup.sh
```

SIGTERMs the recorded shell pid only while it is still this copy's binary, SIGKILLs a leftover server group by recorded pid, detaches the DMG mount if one is left, removes the scratch folder (and with it the scratch HOME and any downloaded adapter), and keeps the evidence. Nothing is killed by name.

## Debian package (Linux)

`bun run package --target deb --arch arm64|x64` writes `dist/mishu_<version>_<arm64|amd64>.deb`. The target defaults to the host's native one, so on a Mac the old command still writes the DMG. The shell is built with cgo in a `debian:bookworm` container (`scripts/package/linux/Dockerfile`, image `mishu-linux-deb-builder:<arch>`), the Node runtime and the server's native packages are the linux ones (`bun add --os=linux --cpu=<arch>`, then a filter that removes every package whose `libc` field does not allow glibc, because bun 1.4.2 has no `--libc` flag), the bundled bun is the baseline x64 build or the aarch64 one,, and `dpkg-shlibdeps` writes the `Depends` line from the binaries it links. Go and the Xcode tools are not needed for it; Docker is.

The package is never installed on the host. Each distro gets a clean image (`scripts/linux/Dockerfile`): one `apt-get install` of the .deb with nothing else installed, then the test tools (Xvfb, openbox, xdotool, wmctrl, ImageMagick). The drive script runs as root in the container and starts Mishu as the user `tester`, with the `HOME`, `XDG_*`, `CLAUDE_CONFIG_DIR`, `CODEX_HOME` and `ZDOTDIR` that `scripts/verify/isolation.ts` defines for `/scratch/run`, so nothing reaches a real home folder. No Claude or Codex login exists in the containers and no real agent runs (except the opt-in adapter install below, which only downloads packages).

```bash
D=.claude/skills/verify-mishu-package/scripts/linux
$D/deb.sh all                                        # build for the host arch, then both distros, evidence, cleanup
ARCH=x64 $D/deb.sh all                               # amd64 through emulation on Apple silicon (slow, see the timings)
SKIP_BUILD=1 DISTROS=debian:bookworm $D/deb.sh all   # reuse dist/*.deb, one distro
SCENARIOS="install window" $D/deb.sh all             # a subset: install window quit-dialog dark close orphan adapter purge
MISHU_PACKAGE_REAL_INSTALL=1 $D/deb.sh all           # also install the claude and codex adapters from the real registry (registry.npmjs.org)
$D/natives-libc.sh arm64|x64                          # no Docker: stage the Linux resources like `package --target deb` does and read every ELF file's libc (`elf-needed.py`); exits 1 when one links musl
$D/headless.sh                                       # the headless server from the deb, in a clean debian:bookworm container, on a loopback-only published port, with the paper pipeline scenario
$D/deb.sh break datadir|deps|purge-leftover          # one check with a deliberate fault; it must go red
$D/deb.sh cleanup                                    # remove the test containers (mishu-linux-deb-run-*) and images
```

Exit 0 means every check passed. Scenarios:

| scenario | proves |
|---|---|
| `install` | dpkg says installed and the architecture matches; `libwebkit2gtk-4.1-0` came in through `Depends`; `ldd` finds nothing missing for the shell, node and `pty.node`; `/usr/bin/mishu` links to `/opt/mishu/mishu`; the desktop entry passes `desktop-file-validate`; every icon size exists; `/opt/mishu` is not writable by a user; the bundled node is v24.22.3; the bundled bun runs as an ordinary user and is 1.4.2; the runtime folder holds only bun and node; every ELF `.node` module and runtime links glibc and none links musl (`readelf`, listed in `native-libc.txt`); node-pty runs a command on a pseudo terminal |
| `window` | Xvfb plus openbox: the shell is `/opt/mishu/mishu`, the server is the bundled node on the bundled `main.mjs`; 403 without the cookie, 302 plus an HttpOnly cookie, 200 with it; `/api/agents`, the web app and a script load; the login-shell environment line is in `server.log`; data is in `$XDG_DATA_HOME/app.mishu.shell` and nothing at `~/.mishu`; the skill folders are in the scratch folder; a fake-agent session answers `pong` and a terminal is a child of the server; a window titled Mishu with a native title bar (non-zero `_NET_FRAME_EXTENTS`), `WM_CLASS` `app.mishu.shell` and an icon; the page reports `data-shell=linux`; a light screenshot; the folder chooser opens as a window titled "Choose a folder" and Escape answers `path: null`; a second `mishu` exits 3; SIGTERM leaves nothing |
| `quit-dialog` | with a session running, a quit request opens the window "Quit Mishu?", the shell and the session stay; closing the main window while the session runs asks the quit question and the window stays (a window closed first would leave a faceless process); SIGTERM still ends the shell with the dialog open (the 3 s watchdog) |
| `dark` | with `gtk-application-prefer-dark-theme=1` the web app paints dark |
| `close` | closing the window through the window manager (`wmctrl -c`) quits the app, the server and the lock go too |
| `orphan` | SIGKILL of the shell: the server notices and exits |
| `adapter` | opt-in. Both adapters install through the front door from the real registry (registry.npmjs.org), hold a Linux ELF for this architecture, bring no Mach-O, and answer `initialize` |
| `purge` | `/opt/mishu` holds exactly the files `dpkg -L` lists (the app wrote nothing there); `apt purge` removes every listed path and `/opt/mishu`; the user's data stays |

The screenshots are `window-light.png`, `window-dark.png`, `folder-chooser.png` and `quit-dialog.png` in the evidence folder. Read them: the checks prove the app is on screen (a sidebar strip that differs from the page strip) and its brightness, not that the layout is right.

Under `ARCH=x64` on an Apple silicon Mac the containers run through Docker's emulation. `docs/decisions.md` (Linux-deb workstream) records which scenarios ran and how long they took.

Evidence goes to `<main checkout>/.work/verify-evidence/package/<timestamp>-deb-<arch>/<distro>/`: `drive.log`, `image-build.log` (the apt output of the install), `apt-new-packages.txt`, `dpkg-status.txt`, `depends.txt`, `dpkg-L-before.txt`, `purge.log`, `purge-left.txt`, the logs, the screenshots, `SUMMARY.md`, `timings.txt` and `checksums.txt`. Secrets in the logs are redacted.

### Headless paper pipeline

`headless.sh` also runs the paper pipeline on the installed package (needs a paper-auto-research checkout with `skills/research-pipeline/scripts/canned_run.py`: the `mishu-stages` worktree `~/.worktrees/paper-auto-research-stages` by default, or `MISHU_PAPER_UPSTREAM`; with neither, `headless.sh` stops before the image build with the message of `scripts/verify/paper-upstream.ts`). The image installs python3 and git by name with `--no-install-recommends`, as docs/headless.md tells a user who skipped the Recommends. The fake agent plays every role through `canned-role.ts` of `verify-mishu-paper-pipeline`, mounted read-only into the container. The checks:

| check | proves |
|---|---|
| deb contents | `Recommends` names python3 (>= 3.11) and git; the web assets hold the paper client in exactly one chunk that is not the entry chunk, and `dpkg -L` lists it; the bundled server holds the paper routes |
| password | without a session `/api/paper/runs`, `/api/paper/settings`, `/api/paper/uploads` are 401 and the chunk is not served; with a session the plugin is active and the chunk is JavaScript |
| upstream access | a bare copy of the upstream repo is added as a skill source over `file://` by the server user's own git; with no folder set the plugin's upstream is `<dataDir>/skill-sources/paper-auto-research` |
| remote browser (`headless-paper-browser.ts`, headless Chrome through the published port) | sign in, upload a PDF in the new-run form, Start, the run leaves 3.1 and reaches the held Ablation critic at 3.4; `docker kill --signal KILL` and `docker start`; the old session gets 401, the page asks for the password, the same run opens after sign-in; the cut critic is one ended attempt and one fresh critic works; releasing the hold lets the run finish; the Paper output downloads as a PDF; no step ran twice except the cut critic |
| run on disk | the run directory is under the data dir, owned by the server user, with the uploaded file as target; the trajectory route works with the box's python3; the run's session keys equal `canned_run.py` alone plus the one cut critic; the export manifest names the paper |

Evidence for these is `paper-*` files and `paper-browser/` (screenshots in light and dark, `paper-browser.log`, `run-sessions.json`) in the headless evidence folder. The unit is still analysed, not run under systemd, so the restart is a SIGKILL of the container and a start, which the data directory survives.

Not verified here: a real GNOME or KDE session (Wayland, a client-side title bar, the portal's folder chooser theme), a GPU, a tray, a real `.desktop` launch from a menu, and a real Claude or Codex turn.
