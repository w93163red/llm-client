# Front door

The window opens a URL on a local proxy that carries a secret made at launch. The proxy answers that URL with a redirect and an HttpOnly cookie. Everything else needs the cookie, so another local program or a web page cannot reach the server through it. The server itself listens on 127.0.0.1 only, and streams from it reach the window as they are written.

## Sub-features

- `gate-no-cookie` refuses any request without the cookie with 403, and the request never reaches the server.
- `gate-wrong-secret` refuses the enter URL with a wrong secret and a request with a wrong cookie.
- `gate-enter` answers the enter URL with 302 to `/` and `Set-Cookie: mishu_shell=...; HttpOnly; SameSite=Strict`.
- `gate-host` refuses a non-loopback `Host` header even with a valid cookie (DNS rebinding).
- `gate-loopback` shows the server listening on 127.0.0.1 only.
- `sse-flush` delivers SSE frames as the server writes them, with the right content type.

## How to get to it (user POV)

- The window loads `http://127.0.0.1:<proxy port>/__mishu/enter?s=<secret>` at launch. Any request to the proxy port after that carries the cookie.

## Driving it with the scripts

Preconditions: a headless or app run, doctor all `ok`.

- `$S/drive.sh gate`. The raw responses land in `gate-nocookie.headers.txt`, `enter.headers.txt`, `gate-cookie.body.json`.
- `$S/drive.sh sse`. `sse-timed.txt` holds each SSE line with its arrival time. A `slow` turn of the fake agent streams for about 2 s, so first and last `id:` lines must be at least 1 s apart. A buffering proxy would deliver them in one burst when the stream closed.

## Gotchas

- The secret changes on every launch; never reuse a URL from an earlier run.
- `evidence.sh` redacts the secret in the copied state file. Do not paste the launch URL into reports.
- A 503 page reading "Starting Mishu..." is the proxy waiting for the server (first start or mid-restart), not a refusal.
