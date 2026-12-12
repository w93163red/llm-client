# Installing Mishu

Mishu runs on macOS and on Debian and Ubuntu. For Linux jump to [Install on Debian and Ubuntu](#install-on-debian-and-ubuntu).

On a Mac, Mishu is an app. This build is signed ad hoc and not yet notarized, so macOS asks you to approve it once. It needs macOS 13 or newer. Pick the DMG that matches your Mac: `arm64` for Apple silicon (M1 and later), `x64` for Intel.

You do not need Node, bun or any other tool. Mishu carries its own.

## Install

1. Open `Mishu-<version>-<arch>.dmg`.
2. Drag Mishu onto Applications.
3. Eject the DMG.

## First launch: approve the app

Because the app is not notarized, the first double click shows a message that Apple cannot check it for malware, or that the app is damaged. Use one of the two ways below. You need either one only once.

### Option 1: Open Anyway (macOS Sequoia and later)

Since macOS Sequoia (15), Control-click and Open no longer bypasses Gatekeeper.

1. Double click Mishu in Applications. macOS refuses and shows a dialog. Click Done.
2. Open System Settings, then Privacy & Security.
3. Scroll to Security. Next to "Mishu was blocked to protect your Mac" click Open Anyway.
4. Enter your password or use Touch ID, then click Open.

macOS remembers the choice. Later launches open normally.

### Option 2: remove the quarantine flag in Terminal

Move Mishu to Applications first, then run:

```bash
xattr -dr com.apple.quarantine /Applications/Mishu.app
```

Then open Mishu as usual. Do this only for a DMG you got from someone you trust. The flag is what makes macOS check the app, and removing it skips that check.

## Install on Debian and Ubuntu

Mishu needs Debian 12 or newer, or Ubuntu 24.04 or newer, with a desktop session (X11 or Wayland). Pick the package that matches your machine: `mishu_<version>_amd64.deb` for Intel and AMD, `mishu_<version>_arm64.deb` for ARM.

```bash
sudo apt install ./mishu_<version>_amd64.deb
```

apt installs the GTK and WebKitGTK libraries Mishu needs. Mishu carries its own Node. Start it from the application menu, or run `mishu`. The window has the usual title bar of your desktop. Closing the window quits Mishu; if a session is still working, Mishu asks first.

Your files:

| What | Where |
|---|---|
| Sessions, settings, logs, locks | `~/.local/share/app.mishu.shell` (or `$XDG_DATA_HOME/app.mishu.shell`) |
| Downloaded agent adapters | `~/.local/share/app.mishu.shell/agents` |
| bun download cache | `~/.cache/app.mishu.shell` |

The package installs only under `/opt/mishu`, `/usr/bin/mishu`, `/usr/share/applications` and `/usr/share/icons/hicolor`. Update with `sudo apt install ./mishu_<new version>_<arch>.deb`. Remove with `sudo apt purge mishu`; that never deletes the folders above.

Build it yourself on a Mac or Linux machine with Docker: `bun run package --target deb --arch arm64` (or `x64`). The package lands in `dist/`. The version comes from the latest `v*` git tag, so a clone needs its tags (`git fetch --tags`); for a build from a tarball set `MISHU_VERSION=x.y.z`.

## Agents

Mishu drives coding agents. It does not ship them.

- Claude Code and Codex: pick one in the agent list when you start a session. Mishu downloads the matching adapter once, shows progress in the list, and shows the error there if the download fails. Click the agent again to retry. This needs an internet connection the first time. The download uses Mishu's own copy of bun and follows your `~/.npmrc` or `~/.bunfig.toml`: the registry, the scoped registries and the auth tokens. Put a proxy in the `HTTPS_PROXY` environment variable, or in the `proxy` or `https-proxy` line of `~/.npmrc`. An adapter that an earlier Mishu downloaded keeps working and is not downloaded again. If you already have the `claude` or `codex` command installed (in the PATH your login shell sets up, so nvm, fnm, asdf, Homebrew and `.zprofile` or `.zshrc` variables count; or in `~/.local/bin`, `~/.claude/local`, `~/.bun/bin`, `~/.npm-global/bin`, `/opt/homebrew/bin` or `/usr/local/bin`), Mishu uses it and skips the large download. Sign in to the agent the way you normally do, for example `claude` or `codex login` in Terminal. Mishu does not manage your logins.
- OpenCode and DeepSeek Harness: install their commands yourself. Mishu finds them in the folders above.
- Pi: nothing to install. Mishu carries the official Pi SDK (`@earendil-works/pi-coding-agent`) and runs Pi's coding agent itself, so no `pi` command is needed. A Pi session uses your own Pi setup: the models and endpoints in `~/.pi/agent/models.json`, the default model and thinking level in `~/.pi/agent/settings.json`, and the logins in `~/.pi/agent/auth.json` (the folder `PI_CODING_AGENT_DIR` names, when it is set). Mishu has no model settings of its own for Pi; set them up the way Pi documents (https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/models.md). To log in, run `pi` once (`bun add -g @earendil-works/pi-coding-agent`) and type `/login`, or set a provider's API key variable. With no model configured, starting a Pi session fails and says so. The model and thinking level are the ones the session settings list, taken from that setup. Pi sessions are saved in Pi's own session folder, so `pi --resume` opens them too. Pi can hand off and assign work to other agents, and "Ask before edits" works for it.

## Where your files live

| What | Where |
|---|---|
| Sessions, settings, logs, locks | `~/Library/Application Support/app.mishu.shell` |
| Downloaded agent adapters | `~/Library/Application Support/app.mishu.shell/agents` |
| bun download cache | `~/Library/Caches/app.mishu.shell` |

Mishu never writes inside Mishu.app. The logs are `shell.log` and `server.log` in the Application Support folder. The agents keep their own data where they always did, for example `~/.claude` and `~/.codex`.

## Update

Quit Mishu, then drag the new Mishu onto Applications and replace the old one. Your data stays in the folders above.

## Uninstall

1. Quit Mishu from its menu bar item or with Command-Q.
2. Delete `/Applications/Mishu.app`.
3. To remove your data too, delete the two folders in the table above:

```bash
rm -rf ~/Library/Application\ Support/app.mishu.shell ~/Library/Caches/app.mishu.shell
```

This deletes your session history. The macOS approval you gave in Privacy & Security disappears with the app.

## Build it yourself

From a checkout: `bun install --frozen-lockfile`, then `bun run package --arch arm64` (or `x64`). The DMG and the app land in `dist/`. The version comes from the latest `v*` git tag, so a clone needs its tags (`git fetch --tags`); for a build from a tarball set `MISHU_VERSION=x.y.z`. A build after a tag is named `Mishu-<next patch>-dev<n>-<arch>.dmg`. Set `SIGN_IDENTITY` to a Developer ID Application identity, and `KEYCHAIN_PROFILE` to a `notarytool store-credentials` profile, to sign with the hardened runtime, notarize and staple the DMG. Without them the build is ad hoc and nothing is uploaded.
