# Mishu

Mishu runs coding agents such as Claude Code, Codex, OpenCode, and Pi through the Agent Client Protocol (ACP). A Node.js server starts the agents on your machine, and you work with them in a web app in your browser.

This page runs Mishu from source on Linux or macOS. For the macOS app and the Debian package, see [Installing Mishu](docs/install.md).

## Requirements

- Linux or macOS, on x64 or arm64.
- Node.js 24 or newer. Check with `node --version`. The [Node.js download page](https://nodejs.org/en/download) has install commands for each system.
- Bun 1.4.2 or newer, which installs the dependencies and runs the scripts below. Check with `bun --version`. The [Bun install page](https://bun.sh/docs/installation) has install commands. Bun is only the package manager and script runner: the server and the tools run on Node.
- git.
- An internet connection the first time you use each agent.

Run Mishu as your own user. It refuses to start as root, because the agents it starts would have root too. Inside a container, set `MISHU_ALLOW_ROOT=1`.

## Install

```bash
git clone git@github.com:w93163red/llm-client.git mishu
cd mishu
bun install --frozen-lockfile
```

## Start

### On this machine only

```bash
bun run start
```

The command builds the web app and starts the server on `http://127.0.0.1:4317`. Open that address in a browser. There is no sign-in, and only this machine can connect. Every user on this machine can connect, though, so on a shared machine set a password as the next section shows.

To use another port or data folder, set them in the environment:

```bash
MISHU_PORT=8080 MISHU_DATA_DIR="$HOME/mishu-data" bun run start
```

Run `node apps/server/src/main.ts --help` for every option.

### Update automatically after a local merge

Use `bun run start:watch` from a Git checkout to run the latest committed revision of its local `main` branch. The watcher builds each update in a separate directory under the Mishu data directory while the current release keeps serving. It waits for chat replies, approvals, queued turns, skill reviews, and active paper runs. A live terminal panel shell also holds the update until the shell exits or you close it.

After the restart, Mishu uses the same address and data directory. Saved conversations and paused queues remain available. Open chat tabs reload at their current URL when their composer has no draft text or attachments.

For the first switch, let the active turns on your existing server finish, then stop it and run `bun run start:watch`. Use the same host, port, and data-directory environment settings. If you use password sign-in, sign in again after a restart.

### From other machines, with a password

Mishu refuses to listen beyond `127.0.0.1` without a password, unless you turn sign-in off as the next section shows. Make a password hash once. The command asks for the password twice, and the password needs at least 8 characters:

```bash
node apps/server/src/main.ts hash-password
```

It prints one line that starts with `scrypt:`. Start Mishu on all addresses with that hash:

```bash
MISHU_HASHED_PASSWORD='scrypt:...' bun run start:lan
```

The server prints its LAN addresses, for example `http://192.168.1.20:4317`. Open one from another machine and sign in. Mishu speaks plain HTTP, so the password crosses the network unencrypted. To add TLS with a reverse proxy, see [Running Mishu headless](docs/headless.md).

### Without sign-in, behind your own access control

`MISHU_AUTH=none` turns sign-in off. Use it only when something in front of Mishu already decides who can reach it, such as a reverse proxy with its own login. Beyond `127.0.0.1` it also needs `MISHU_PUBLIC_URL`, the address people type. Mishu then answers only requests for that address and for loopback names.

```bash
MISHU_AUTH=none MISHU_PUBLIC_URL=http://192.168.1.20:4317 bun run start:lan
```

The server prints a warning on every start in this mode.

## Agents and sign-in

You pick the agent when you start a session. Each agent needs one sign-in for the user that runs Mishu. Mishu does not sign in for you. If you already use an agent on this machine and are signed in, skip its step.

- **Claude Code and Codex** need no install. Mishu starts their ACP adapters with `npx` at the versions pinned in `plugins/acp-runtime/src/agents.ts`. Each adapter carries its own copy of the agent's command, and the first session downloads it. Sign in through the same adapters:

  ```bash
  npx -y @agentclientprotocol/claude-agent-acp@0.106.0 --cli auth login
  npx -y @agentclientprotocol/codex-acp@2.6.0 cli login
  ```

  These run `claude auth login` and `codex login`. A `claude` or `codex` that you installed yourself shares the same login. Add `--console` to the Claude command to sign in with an Anthropic Console account. Add `--device-auth` to the Codex command on a machine with no browser.

  To use an API key for Claude Code, set `ANTHROPIC_API_KEY` in the environment that starts Mishu. To use an API key for Codex, store it once:

  ```bash
  printenv OPENAI_API_KEY | npx -y @agentclientprotocol/codex-acp@2.6.0 cli login --with-api-key
  ```

- **OpenCode** needs the `opencode` command on your `PATH`. Install it yourself. Mishu runs `opencode acp`. Sign in with `opencode auth login`.
- **Pi** is built in. Mishu carries the Pi SDK, and a Pi session reads your Pi setup in `~/.pi/agent`. To sign in, run `bunx pi` in the checkout and type `/login`. For models and settings, see the Agents section of [Installing Mishu](docs/install.md#agents).

## Data

Mishu keeps sessions and settings in `~/.mishu`. Set `MISHU_DATA_DIR` to use another folder. Only one server can use a data folder at a time. A second server on the same folder exits with "another Mishu server is already using".

The agents keep their own data in their usual places, for example `~/.claude`, `~/.codex`, and `~/.pi/agent`.

## Development

```bash
bun run dev
```

The command starts the server on `127.0.0.1:4317` and the web app with live reload on `http://127.0.0.1:5173`. It adds a fake agent for tests next to the real ones and keeps its data in `.dev-data/` in the checkout.

Run the checks:

```bash
bun run test
bun run typecheck
bun run lint
```
