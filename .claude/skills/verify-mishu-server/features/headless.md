# Headless server

Mishu can run as a server only, with no desktop shell, and people reach it from a browser. When it listens beyond loopback it asks for a password: every route except the login page, the health check, the sign-in state and logout needs a session cookie, and a request whose Host or Origin does not fit is refused. On loopback with no password nothing changes.

## Sub-features

- `headless-refuse` refuses to start on 0.0.0.0 (or any non-loopback address) without a password, with exit code 2 and the reason on stderr.
- `headless-gate` answers 401 to every API route, the event stream, the folder list and the web app files without a session, and sends a browser that asks for a page to `/login`.
- `headless-login` signs in with the form or JSON, sets an HttpOnly, SameSite=Strict cookie, and rate limits wrong passwords (429 after five in 15 minutes per client).
- `headless-session` serves the API, the event stream and a fake-agent turn ("pong") to a signed-in browser that reached the server by its LAN address.
- `headless-logout` ends the session on the server, so the saved cookie is 401 afterwards.
- `headless-routes` keeps adding a plugin from a folder closed to a request from another machine, and keeps the agent comms endpoint off this port.

## How to get to it (user POV)

- `MISHU_HOST=0.0.0.0 MISHU_HASHED_PASSWORD=<hash> node apps/server/src/main.ts`, or `mishu-server` from an installed package. The hash comes from `mishu-server hash-password`.
- A browser opens `http://<LAN address>:<port>/`, is sent to the login page, signs in, and uses the app.
- `MISHU_PUBLIC_URL` and `MISHU_TRUSTED_PROXIES` describe a reverse proxy in front; `docs/headless.md` has the rest.

## Driving it with curl helpers

Preconditions:

- The machine has a non-loopback IPv4 address; without one the script prints `SKIP` and exits 0.
- `launch.sh` is not needed. `headless.sh` starts, drives and stops its own instance.

The whole recipe is one command, `$S/headless.sh`. It picks a free port, starts `node apps/server/src/main.ts` on 0.0.0.0 with a password hash, a scratch data dir and a scratch HOME (through `isolated_run`), and drives it with `curl` against the LAN address. This is the one verify step that binds beyond loopback. It stops the server as soon as the drive ends (also on error) and checks the port is free. It prints `PASS` or `FAIL` per check, writes `headless-summary.txt`, `server.log`, `refused-start.txt`, `sse-pong.txt` and `guesses.txt` into `<evidence>/<timestamp>-headless/`, and exits 1 when a check failed.

- **Refuse.** The same command without a password exits 2 and names the missing password.
- **Gate.** From the LAN address: `GET` and `POST /api/sessions`, the event stream, `/api/folders` and `/index.html` are 401, `GET /` with `Accept: text/html` is a 302 to `/login?to=%2F`, and a POST to `/login` with a foreign `Origin` is 403.
- **Login.** A wrong password is 401 with no cookie, the right one is 200 with a cookie that curl lists as `#HttpOnly_`.
- **Use.** `/api/sessions` is 200 and `/` serves the web app. A fake-agent session is created, prompted with `pong`, and the SSE transcript holds `"text":"pong"`. `/api/folders?path=/tmp` answers for the signed-in browser. `POST /api/plugins` with a folder is 403. `POST /mcp/x` is 4xx.
- **Logout.** `POST /api/auth/logout` is 200 and the cookie saved before it is 401 afterwards.
- **Rate limit.** Six wrong passwords end in 429, and the right password is 429 too while the window holds.
- **Proof.** Keep `headless-summary.txt`, `server.log`, `sse-pong.txt`, `sse-pong.headers.txt`, `guesses.txt` and `refused-start.txt`. The hash is never written to the evidence.

## Gotchas

- Rate limiting is per client address, and the whole run uses one address, so the rate-limit step is last.
- The web app is a one-line stub page; the real web app is driven by verify-mishu-web (`real-login`).
- Sessions live in memory. A restart signs everyone out; `verify-mishu-web` covers what the browser shows then.
- The break checks for this feature are `scripts/breaks-auth.ts` (18 guarded changes) and, for the gate rules, `verify-mishu-formal-server`.
