---
name: verify-mishu-package
description: Use to prove the packaged Mishu.app and its DMG work on a Mac that has no repo, no Node, no npm and no claude or codex on PATH. Builds the DMG with `npm run package`, mounts it, copies the app to a scratch folder, launches it through LaunchServices with a scratch HOME, and proves the bundled server and web UI answer, data lands in the scratch Application Support, a fake ACP agent completes a turn, the app survives a move, signing verifies (and Gatekeeper rejects ad hoc as expected), no file in the bundle names the checkout, and the terminal works inside the app (the pty files are executable and signed, a login shell starts and echoes a marker, its child dies with the session), the user's login-shell PATH reaches an agent's tool, and the first-use codex-acp install works against the real npm registry (the adapter answers initialize; a login is out of scope). Reach for it after any change under scripts/package, apps/shell config or build code, the server's agent install code (plugins/acp-runtime installer.ts, agents.ts), apps/server/src/login-env.ts, plugins/terminal, or when someone asks whether a DMG is shippable.
---

# Verify the Mishu package

`npm run package` turns the repo into `dist/Mishu-<version>-<arch>.dmg`. The app inside carries its own Node (the pinned official binary), the bundled server (one rolldown file), the web build and npm. This skill is the proof that the DMG works on another Mac. It runs the real DMG, not the dev `.app` that points at the checkout.

Prerequisites: macOS with a GUI session, `go`, Xcode command line tools, `node` 24 or newer and `npm` (to build only), `curl`, `jq`, `lsof`, `hdiutil`, `codesign`, `spctl`, `osascript`. The build needs the network the first time (it downloads Node, sha256-checked, into `.scratch/package-cache`).

```bash
S=.claude/skills/verify-mishu-package/scripts
```

## Isolation

Each run has a scratch folder outside any git checkout, `~/Library/Caches/mishu-verify-package/<timestamp>` (override with `MISHU_VERIFY_SCRATCH_ROOT`). It holds the mounted DMG, the app copy, the scratch HOME (`home/`) and the fake agent bundle. The app is launched with `HOME` set to that scratch HOME and `PATH=/usr/bin:/bin:/usr/sbin:/sbin`. `launch.sh` first writes a fake `mishu-fake-tool` and `opencode` into `home/fakebin` and `.zprofile`, `.zshrc` (and the bash twins) that put it on PATH and export a variable, which the `login-env` and `terminal` scenarios read. `launch.sh` refuses to run if that PATH finds `node`, `npm`, `npx`, `claude` or `codex`. Your real `~/Library/Application Support` and `~/.mishu` are never touched. The run record is `.scratch/verify-package/current.env`; scripts drive only the app recorded there.

A run never writes into the user's home. Every launch starts its server or app through the shared helper in `scripts/verify/common.sh` (`isolated_run`, `isolated_open_args`) or, in TypeScript, `scripts/verify/isolation.ts` (`isolationEnv`, `VerifyServer`). The helper points `HOME`, `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `ZDOTDIR` and the `XDG_*` folders at `<scratch>/home`, and writes `library` and `publishTo` for skill review into `<data>/skill-review/settings.json`, so the agent skill folders (`~/.claude/skills`, `~/.agents/skills`) are `<scratch>/home/...`. `doctor.sh` fails when the data dir, the skill library or a publish folder is outside `$VERIFY_SCRATCH`. The scratch `HOME` does not move Foundation's own folders: the app still writes `~/Library/Caches/app.mishu.shell`, `~/Library/WebKit/app.mishu.shell` and `~/Library/Preferences/app.mishu.shell.plist`. A repo test (`test/verify-isolation.test.ts`) fails when a verify launch starts a server without the helper. A run that drives real Claude or Codex needs their login, so it keeps the real `HOME` (`MISHU_VERIFY_REAL_AGENTS=1` at launch); the server still publishes into the scratch folders, and only the agents' own session stores (`~/.claude/projects`, `~/.codex/sessions`) are written.

## One command

```bash
$S/package.sh all                                   # build, install, launch, doctor, every scenario, evidence, cleanup
SKIP_BUILD=1 $S/package.sh all                      # reuse the dmg in dist/
MISHU_PACKAGE_REAL_INSTALL=1 $S/package.sh all      # also run the real npm install of codex-acp (about 150 MB)
ARCH=x64 $S/package.sh all                          # needs Rosetta to launch an x64 app on Apple silicon
$S/package.sh break relocate|datadir|repo-path|native-exec|native-sign|login-env|terminal-login|terminal-kill   # one check with a deliberate fault; it must go red
```

Exit 0 means every check passed. `package.sh break <name>` exits 0 only when the check went red.

## Launch, Doctor, Drive

The steps `package.sh` runs, each usable alone: `$S/build.sh [arch]` (runs `npm run package`, records the dmg), `$S/install.sh` (attach the DMG read-only, `ditto` the app out, detach), `$S/launch.sh` (open the copy; waits for `shell-state.json` in the scratch Application Support folder), `$S/doctor.sh` (read-only: the pid is the copy, the server is the bundled node, the front door answers 403 without the cookie), `$S/drive.sh <scenario>`:

| scenario | proves |
|---|---|
| `serve` | the bundled server and web UI answer; the window loaded |
| `data` | all data is under the scratch HOME's `Library/Application Support/app.mishu.shell` |
| `agent` | the fake ACP agent finishes a turn (`pong`) on the bundled node |
| `native` | `pty.node` and `spawn-helper` are in the bundle, are Mach-O files of the app's arch, `spawn-helper` is executable, both pass `codesign --verify --strict` |
| `login-env` | the server logged one `login shell environment` line with its time; an agent's shell tool (the fake agent's `run-shell`) finds a command from the scratch HOME's `.zprofile` PATH, reads a `.zshrc` variable, and still has the scratch HOME and `MISHU_DATA_DIR`; the registry lists a fake `opencode` from that folder as installed |
| `terminal` | a terminal created through the front door starts the login shell (it ran `.zprofile`) as a child of the bundled server, echoes a marker from the session folder, and after `DELETE /api/sessions/<id>` the shell and a command started in it are gone |
| `signing` | `codesign --verify --deep --strict` passes, the signature is ad hoc, `spctl -a -vv` rejects (expected), every Mach-O verifies |
| `repo-paths` | no file in the bundle contains the worktree or main checkout path; the copy is outside any git checkout |
| `adapter` | first-use install of codex-acp 2.6.0 from the real npm registry, then a codex session starts. Needs `MISHU_PACKAGE_REAL_INSTALL=1`; otherwise prints `SKIP` |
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
