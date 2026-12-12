# Running Mishu headless

Mishu can run as a server only, with no desktop window, on a machine such as a Linux box. People reach it from a browser over HTTP. This page covers install, configuration, the password, a reverse proxy with TLS, and upgrades.

The server is the same program the desktop app starts. Everything below is the `mishu-server` command (or `node apps/server/src/main.ts` in a checkout).

## What it protects

Anyone who can use Mishu can start an agent, and an agent runs code as the user that runs the server. So a server that listens beyond this machine needs a password, and it will not start without one.

| Bind | Password | Result |
|---|---|---|
| `127.0.0.1` (default) | none | No sign-in. Only a request whose `Host` is a loopback name (`127.0.0.1`, `localhost`, `[::1]`) and whose `Origin`, if any, equals that `Host` is answered, so a page in your browser cannot reach it through DNS rebinding or a cross-site form. Every other user and process on the machine can still connect to `127.0.0.1` and use Mishu as you, so on a shared machine set a password. |
| `127.0.0.1` | set | Sign-in is required. Use this behind a reverse proxy on the same machine. |
| `0.0.0.0` or any other address | set | Sign-in is required. |
| `0.0.0.0` or any other address | none | The server refuses to start (exit code 2). |
| any | `MISHU_AUTH=none` | No sign-in, with a warning on every start. Only for a setup where something in front of Mishu already signs people in. Beyond loopback it also needs `MISHU_PUBLIC_URL`, and only that name (and loopback) is answered. With `MISHU_PUBLIC_URL` set, every request that carries that name counts as an operator: the folder list, the plugin manager, the skill sources and terminals all work from the public address. Adding a plugin from a folder still only answers a request that comes from this machine, because it loads code from a path on the server. Without `MISHU_PUBLIC_URL` (a loopback bind only) the folder list, plugin manager and terminals answer only requests from this machine. |

With a password, every route needs a session, including the web app files and the event streams. Only these are public: `GET /login`, `POST /login`, `GET /healthz`, `GET /api/auth/status` and `POST /api/auth/logout`.

## Install

Debian and Ubuntu: see "Install from the Debian package". macOS: see "Run from Mishu.app". From a checkout:

```bash
bun install --frozen-lockfile
bun run --cwd apps/web build
MISHU_WEB_DIR=apps/web/dist MISHU_HOST=0.0.0.0 MISHU_HASHED_PASSWORD='...' node apps/server/src/main.ts
```

Node 24 or newer is needed for a checkout; the app bundles and the Debian package carry their own. The agents you want to use (Claude Code, Codex, OpenCode) must be installed and logged in for the user that runs the server. Pi needs no install, because the server carries the Pi SDK; it reads `~/.pi/agent` (`models.json`, `settings.json`, `auth.json`) of that user, as `pi` does, and keeps its sessions there.

## Set the password

Make a hash. The password is read from the terminal without echo, or from stdin:

```bash
mishu-server hash-password
printf '%s\n' "$PASSWORD" | mishu-server hash-password
```

It prints one line that starts with `scrypt:`. Put it in `MISHU_HASHED_PASSWORD`. The hash holds a random salt and costs about 100 ms and 32 MB per check. The password needs at least 8 characters. `MISHU_PASSWORD=<plain text>` also works and is hashed in memory at start, but it leaves the password in your environment file; prefer the hash. Both variables are removed from the server's own environment after start and never passed to an agent or a terminal. Linux still keeps the original text in `/proc/<pid>/environ`, which the user that runs the server can read, and so can an agent running as that user. So use a password you use nowhere else, and prefer the hash. Setting both is an error.

To change the password, make a new hash and restart. Every session ends on restart.

## Configuration

Flags win over environment variables.

| Flag | Variable | Meaning |
|---|---|---|
| `--host` | `MISHU_HOST` | Address to listen on. Default `127.0.0.1`. |
| `--port` | `MISHU_PORT` | Port. Default `4317`. |
| `--data-dir` | `MISHU_DATA_DIR` | Where Mishu keeps sessions and settings. Default `~/.mishu`. |
| `--web-dir` | `MISHU_WEB_DIR` | The built web app. Without it only the API is served. |
| `--safe-mode` | `MISHU_SAFE_MODE=1` | Run only the core plugins. |
| | `MISHU_HASHED_PASSWORD` | The hash from `hash-password`. |
| | `MISHU_PASSWORD` | A plain password, hashed in memory. |
| | `MISHU_AUTH` | `password` or `none`. Default: `password` when a password is set. |
| | `MISHU_PUBLIC_URL` | The URL people type, for example `https://mishu.example.com`. Comma separated for more than one. |
| | `MISHU_ALLOWED_HOSTS` | `*` accepts any `Host` header on a server with no password. For development servers only (`bun run dev` sets it so the LAN address works). |
| | `MISHU_TRUSTED_PROXIES` | Addresses or CIDR ranges of reverse proxies, for example `127.0.0.1`. |
| | `MISHU_TERMINALS` | `0` switches the terminal panel off. |
| | `MISHU_LOGIN_ENV` | `1` runs the user's login shell once to get its `PATH` and variables for the agents. |

### Sign-in details

- A session lasts 7 days and lives in memory, so a restart signs everyone out. The cookie is `HttpOnly` and `SameSite=Strict`, and `Secure` (named `__Host-mishu_session`) when the request came over https.
- Five wrong passwords in 15 minutes from one client address block that client for the rest of the window (IPv6 clients count by their /64). 100 wrong passwords from all clients block every address that has not signed in successfully before (the last 256 that did are exempt), so a sprayed guess cannot run unbounded and the owner's usual address still gets in; an existing session keeps working.
- Signing out, or a session reaching its 7 days, also closes that session's open event streams and terminal sockets.
- Host and Origin: with `MISHU_PUBLIC_URL` set, the `Host` header must be one of those names (or a loopback name) and a browser `Origin` must be one of those URLs. Without it, a browser `Origin` must match the `Host` header. A mismatch is a 403. This stops cross-site requests and DNS rebinding.
- `X-Forwarded-Proto` and `X-Forwarded-For` are believed only from an address in `MISHU_TRUSTED_PROXIES`. From anyone else they are ignored. When a proxy appends to `X-Forwarded-Proto`, the last value counts, which is the one your own proxy wrote. If you serve https and do not list your proxy, the cookie is not marked `Secure`, and the server warns you at start.

### What a signed-in browser may do

With `MISHU_AUTH=none` and `MISHU_PUBLIC_URL`, a request for the public address may do the same. A signed-in browser can use everything the desktop app offers, with one exception.

- **Folder list.** Allowed. Choosing a working folder from a remote browser needs it, and it shows folder names only. The signed-in user can already run commands in any folder through an agent.
- **Plugin manager.** Listing, enabling, disabling, retrying, uninstalling and safe mode are allowed. Adding a plugin from a folder path is not: it loads code into the server process, so it needs a request that comes from this machine (use SSH).
- **Terminals.** Allowed for a signed-in browser. On a server with no password they follow `MISHU_AUTH=none` (open to the public address) or loopback (this machine only). `MISHU_TERMINALS=0` closes them.
- **Agent comms.** The agents talk to Mishu through their own listener on `127.0.0.1` with a token per session. It is never served on the public port.

## Reverse proxy with TLS

Mishu speaks plain HTTP. Terminate TLS in a proxy on the same machine, keep Mishu on `127.0.0.1`, and tell Mishu about the proxy:

```bash
MISHU_HOST=127.0.0.1
MISHU_PUBLIC_URL=https://mishu.example.com
MISHU_TRUSTED_PROXIES=127.0.0.1
```

Caddy (certificates are automatic):

```
mishu.example.com {
    reverse_proxy 127.0.0.1:4317
}
```

Caddy passes `Host` and sets `X-Forwarded-Proto` and `X-Forwarded-For` itself.

nginx:

```nginx
server {
    listen 443 ssl;
    server_name mishu.example.com;
    ssl_certificate     /etc/letsencrypt/live/mishu.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/mishu.example.com/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:4317;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
        proxy_buffering off;
        proxy_read_timeout 1h;
    }
}
map $http_upgrade $connection_upgrade { default upgrade; '' close; }
```

`proxy_buffering off` keeps the event streams live, and the `Upgrade` lines carry the terminal WebSocket. Keep `proxy_set_header Host $host`: without it nginx sends `Host: 127.0.0.1:4317`, which Mishu accepts as a loopback name, so the Host check no longer tells a real request from a rebinding page. A request that carries `X-Forwarded-*` or `Forwarded` headers is never taken for a request from this machine, so a signed-in browser behind the proxy cannot add a plugin from a folder.

## Install from the Debian package

The package `mishu_<version>_<arch>.deb` (Debian 12, Ubuntu 24.04) holds the desktop app and the headless server. A server with no desktop needs no extra step, though apt pulls in the GTK and WebKit libraries the app links against.

```bash
sudo apt install ./mishu_0.1.0_amd64.deb
```

It installs `/usr/bin/mishu-server`, the unit `mishu-server@.service`, an empty `/etc/mishu/` and an example environment file, `/usr/share/doc/mishu/mishu-server.env.example`. Nothing is enabled or started.

The unit is a template, like code-server's: the instance name is the Linux user the server runs as, so `mishu-server@alice` runs as `alice`, with her home, her `claude` and `codex` logins and her folders. Mishu refuses to run as root (set `MISHU_ALLOW_ROOT=1` only inside a container), so `mishu-server@root` exits at once and is not restarted.

```bash
mishu-server hash-password                       # as any user; prints a scrypt hash
sudo install -m 0600 -o root -g root /usr/share/doc/mishu/mishu-server.env.example /etc/mishu/alice.env
sudoedit /etc/mishu/alice.env                    # set MISHU_HASHED_PASSWORD, and MISHU_PUBLIC_URL behind a proxy
sudo systemctl enable --now mishu-server@alice
journalctl -u mishu-server@alice -f
```

The file is read by systemd as root, so mode `0600` keeps the hash from other users, and `/etc/mishu` is `0700`. The unit sets `MISHU_REQUIRE_PASSWORD=1` and requires the file, so without a hash it fails at start instead of serving on loopback with no password. The example listens on `127.0.0.1`; use it behind a reverse proxy on the same machine. Listening on `0.0.0.0` sends the password and the cookie in clear text unless TLS ends in front of Mishu. The unit sets `MISHU_DATA_DIR=/var/lib/mishu-server/alice` (owned by `alice`, mode 0700), `MISHU_WEB_DIR=/opt/mishu/resources/web` and `MISHU_LOGIN_ENV=1`, so agents installed in `~/.local/bin`, `nvm` or similar are found. Anything in `/etc/mishu/alice.env` overrides these.

What the unit's sandbox does, and does not do. It is the part of code-server's unit that is safe for something that runs arbitrary tools:

- On: `NoNewPrivileges` (an agent cannot become root through a setuid program), `ProtectSystem=full` (`/usr`, `/boot` and `/etc` are read-only), `PrivateTmp`, the kernel protections, `ProtectProc=invisible` (an agent sees only its own processes), `RestrictSUIDSGID`, `RestrictRealtime`, `LockPersonality`, native system calls only, address families limited to unix, IPv4, IPv6 and netlink. `ProtectClock` and `UMask` are left out on purpose: `ProtectClock` turns on a device allow-list that removes `/dev/fuse`, `/dev/kvm` and `/dev/net/tun` from agents, and a `UMask` of `0077` breaks shared repositories.
- Off on purpose, because agents need them: `ProtectHome` and `ProtectSystem=strict` (agents write to the user's home and project folders anywhere), `PrivateDevices` (it removes GPU, KVM and fuse devices), `RestrictNamespaces` (the Codex sandbox and browsers use user namespaces), `MemoryDenyWriteExecute` (Node's JIT), a private network.
- So the service can read and write everything the user can, and the sandbox is not a boundary around the agents. It only blocks setuid programs and system changes from inside the service. The user's supplementary groups still apply, so a user in `docker`, `lxd`, `libvirt`, `sudo`, `disk` or `adm` gives an agent root through those. An agent can also plant code in `~/.bashrc` or `~/.config/systemd/user`, which runs later outside the unit. Run `mishu-server@<user>` as a user that is in none of those groups and owns only what you are willing to let an agent change.
- The unit has been checked with `systemd-analyze verify` and `security`, and the server runs from the package in a container, but the unit itself has not been run under a real systemd here. Check a pty, `git`, `npm` and a Codex or Chromium sandbox on your host after enabling it; Ubuntu 24.04 restricts unprivileged user namespaces with AppArmor, which can interact with `NoNewPrivileges`.

`systemd-analyze security mishu-server@alice.service` scores the unit (about 6.5, MEDIUM, in the container check) and lists each setting.

Remove the package with `sudo apt remove mishu`. Data under `/var/lib/mishu-server` is left; `apt purge` does not delete it.

## Paper pipeline on the server

Mishu's paper pipeline (`docs/paper-pipeline.md`) runs on the headless server the same way as on the desktop, and a person drives it from a remote browser behind the password. The paper routes (`/api/paper/*`) and the plugin's client chunk sit behind the same sign-in as every other route. Nothing in a run needs a file chooser on your machine: the browser uploads the target paper's PDF, or gives an arXiv id or a link that the server fetches.

What the server needs, as the user `mishu-server@<user>` runs it:

- **python3 3.11 or newer and git.** The package lists both as `Recommends`, so `apt install ./mishu_<version>_<arch>.deb` pulls them in unless you pass `--no-install-recommends`. Then install them by hand:

  ```bash
  sudo apt install python3 git
  ```

  Debian 12 ships python3 3.11 and Ubuntu 24.04 ships 3.12. Without python3 the plugin cannot read a run's next step or its trajectory, and a new run fails with `could not run python3`. `MISHU_PYTHON` names another interpreter by path.
- **Read access to the upstream repo.** The pipeline's stages and role prompts live in `ying-selab/paper-auto-research`. Mishu keeps a pull-only clone of it in `<dataDir>/skill-sources/paper-auto-research` and never pushes. Add it as a skill source, from the Settings dialog (Skills, Skill sources) or with the route:

  ```bash
  curl -b cookies.txt -H 'content-type: application/json' -X POST https://mishu.example.com/api/skill-review/sources \
    -d '{"url":"git@github.com:ying-selab/paper-auto-research.git","name":"paper-auto-research"}'
  ```

  The clone runs as the server user with `BatchMode=yes`, so it cannot ask for a password. For a private repo, give that user a read-only deploy key (GitHub: the repo's Settings, Deploy keys, no write access), with no passphrase, in `~/.ssh` and a `Host github.com` entry that names it, or use an `https` URL with a credential helper. A URL that carries a token is refused. To run a copy you keep current by hand instead, enter its absolute folder in Settings, Paper pipeline, or send `{"upstream":"<folder>"}` to `POST /api/paper/settings`; it must hold `skills/research-pipeline/scripts/pipeline.py`.
- **Agents, installed and logged in for the server user.** Claude Code for the coding roles, OpenCode with a Gemini 3.6 Flash credential for the others, Codex only if a role names it. Mishu does not install or log in them.
- **uv, for the drafting stage.** `paper-orchestra` runs its scripts with `uv run --project`, which builds an environment from the lock file on first use, so the server needs network access to a package index. uv is not in Debian 12 or Ubuntu 24.04 apt. Install it as the server user, with the installer or with `pipx install uv`:

  ```bash
  curl -LsSf https://astral.sh/uv/install.sh | sh
  ```
- **TeX Live with latexmk, for the same stage.**

  ```bash
  sudo apt install latexmk texlive-latex-recommended texlive-latex-extra texlive-xetex texlive-luatex
  ```
- **Disk and compute.** A run's directory sits under `<dataDir>/paper-pipeline/runs/<id>` and holds the target's code, benchmarks and every stage's output. The coding agents run the target's benchmark on this machine, so it needs whatever that code needs, such as a GPU or a dataset.

A run survives a restart of the service. The run directory, the run list, the session store and the agent-comms queue are on disk. After `systemctl restart mishu-server@<user>` the driver picks each unfinished run up where it was, a role session that the restart cut counts as one ended attempt (a second cut of the same step stops the run at a `stalled` decision), and nothing waits on a browser being open. Everyone signs in again after a restart, and the run page opens at the same run. A decision stays open until someone answers it, from any browser.

The package check proves this on the installed `.deb` in a clean container with the fake agent in place of the real ones: `verify-mishu-package`'s `headless.sh` signs in from a browser, uploads a target paper, watches the run reach the Ablation critic, kills the server with SIGKILL, starts it, signs in again and watches the run finish. Real agents, a real private repo and a real unit under systemd are not part of it.

## Upgrade

Install the new package or app (or pull and rebuild a checkout) and restart the service (`sudo systemctl restart mishu-server@<user>` on Debian). Sessions and settings live in the data dir and survive. Everyone has to sign in again. If a plugin stops the server from starting, start it once with `--safe-mode`.

## Run from Mishu.app

The installed app bundle holds its own Node and the server. `Contents/Resources/bin/mishu-server` starts the server alone, without the window:

```bash
MISHU_HASHED_PASSWORD='scrypt:...' MISHU_HOST=0.0.0.0 \
  /Applications/Mishu.app/Contents/Resources/bin/mishu-server
```

It sets `MISHU_WEB_DIR` to the bundled web app and passes everything else through, so the flags and variables above all work. The server and the window do not share a data dir lock, so do not run both on the same `MISHU_DATA_DIR`: use `--data-dir` for the headless one. To start it at login, make a launchd agent that runs this command.
