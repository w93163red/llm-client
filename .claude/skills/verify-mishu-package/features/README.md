# Mishu package verification map

The maintained source for what a recipient of the DMG gets. Read this index, then the feature file for the change.

## Baseline preconditions

- `bun run package` builds on this Mac (Go, Xcode tools, network for the Node and bun downloads on the first build).
- A run started with `$S/package.sh all`, or `build.sh`, `install.sh` and `launch.sh` by hand, then `doctor.sh` all `ok`.

## Driving conventions

- `S=.claude/skills/verify-mishu-package/scripts`. Run state is `.scratch/verify-package/current.env`.
- Scratch lives in `~/Library/Caches/mishu-verify-package/<timestamp>`, outside any checkout.
- The app is always launched with a scratch HOME and a PATH without node, bun, claude or codex.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior. It then uses exactly four H2 sections in this order: `Sub-features`, `How to get to it (user POV)`, `Driving it with the scripts`, `Gotchas`.

## Features

- [Bundle](./bundle.md) covers the self-contained app: Node, server and web inside, data in Application Support, relocation, no repo path.
- [Signing](./signing.md) covers ad-hoc signing inside out, the expected Gatekeeper rejection and the opt-in notarize path.
- [Agent install](./agent-install.md) covers first-use adapter install, progress and errors in the picker, and the fake agent for tests.
- [Terminal](./terminal.md) covers the native pty files, the login shell inside the packaged app and the kill on session delete.
- [Login environment](./login-env.md) covers the user's login-shell PATH and variables reaching agents, terminals and the registry.
- [Linux deb](./linux-deb.md) covers the Debian package: apt dependencies, the install layout, the native window, closing, the folder chooser and purge, in clean Debian 12 and Ubuntu 24.04 containers.
