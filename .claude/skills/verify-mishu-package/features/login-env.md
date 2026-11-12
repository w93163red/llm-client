# Login shell environment

A Finder launch hands the app launchd's PATH (`/usr/bin:/bin:/usr/sbin:/sbin`). The server runs the user's login shell once at start, reads its environment, and gives that to agent spawns, terminals and the agent registry's CLI lookup.

## Sub-features

- `login-line` the server log has one line, `login shell environment: <shell> in <n> ms (<v> variables, <p> PATH folders)`.
- `agent-tool` an agent's shell tool finds a command in a folder that only the scratch HOME's `.zprofile` puts on PATH, and reads a variable that only its `.zshrc` exports.
- `owned-vars` the tool still has the scratch HOME and the app's own `MISHU_*` variables, which the login shell must not replace.
- `registry` `GET /api/agents` lists `opencode` as installed because a fake `opencode` sits in that folder.

## How to get to it (user POV)

- Start Mishu from the Dock or Finder. An agent that runs `node`, `brew` or a tool from nvm finds it, as in the user's own terminal.

## Driving it with the scripts

- `$S/drive.sh login-env` after `launch.sh`. `launch.sh` writes `fakebin/mishu-fake-tool`, `fakebin/opencode`, `.zprofile`, `.bash_profile`, `.zshrc` and `.bashrc` into the scratch HOME before it opens the app. The agent is the fake agent, whose `run-shell <command>` prompt runs the command in `/bin/sh` with the fake agent's own environment, as a real agent's shell tool does.
- `$S/package.sh break login-env` launches the app with `MISHU_LOGIN_ENV=0`, which turns the probe off. The scenario must go red.

## Gotchas

- The login PATH comes from `/etc/paths` and `/etc/paths.d` plus the scratch HOME's rc files. A Mac with Homebrew has `/opt/homebrew/bin` there, so this run is not a Mac without Homebrew any more, which is the point of the feature.
- The Go shell sets `MISHU_LOGIN_ENV=1` for the server unless the launcher already set it. A server started by hand (`npm run dev:server`) keeps the environment of the terminal it runs in.
