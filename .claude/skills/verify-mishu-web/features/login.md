# Sign-in

When the server listens beyond this machine it asks for a password. The browser meets a login page first, the app then shows a sign out button, and when the session ends while the page is open a dialog says so and leads back to the login page. A server with no password shows none of this.

## Sub-features

- `login-page` is the self-contained page the server renders at `/login` (no script, no assets, light and dark by the OS). A wrong password shows `Incorrect password.` in `login-notice`, and the page stays.
- `sign-out` is the `rail-sign-out` button, shown only when `GET /api/auth/status` says `required`. It posts `/api/auth/logout` and goes to `/login`.
- `session-ended` is the alert dialog (`session-ended`, with the link `session-ended-signin`). It appears when any API call answers 401 `unauthorized`, or when an event stream closes and the status route says the session is gone. The link is `/login?expired=1&to=<path>`, and the login page then says `Your session ended. Sign in again to continue.`.

## How to get to it (user POV)

- Open the address of a server that has a password. Sign in. Press Sign out in the rail.
- Leave a page open while the server restarts (sessions live in memory) or after 7 days.

## Driving it with drive.ts

- Mock run: `node scripts/drive.ts "$RUN" session-ended`. `?mock=1&auth=1` makes the mock say a sign-in is required (sign out button), and `?mock=1&expire=1500` ends the session 1.5 s after load, the way the real client does when a call answers 401. Screenshots: `session-ended/{signed-in-light,session-ended-light,session-ended-dark}.png`.
- Real run: `bun run --cwd apps/web build`, launch with `MISHU_VERIFY_MODE=real`, then `node scripts/drive.ts "$RUN" real-login`. It starts its own server with a password hash and `MISHU_WEB_DIR` set (loopback only), then: the app address redirects to `/login?to=%2F`, the login page in light and dark, a wrong password, the right one, the HttpOnly cookie (not in `document.cookie`), the app with the sign out button in light and dark, Sign out, the closed app, signing in again, a server restart that makes the open page show the dialog (light and dark), the link to the login page with the notice, and signing in back to the app. Screenshots in `real-login/`.
- The LAN bind with a password is checked by `verify-mishu-server`: `$S/headless.sh`.

## Gotchas

- The login page's content security policy blocks `fetch` from the page itself, so the scenario checks the closed API with a request from the driver, not from the page.
- `real-login` restarts its own server on the same port to make it forget the session; it does not touch the run's server.
- `failure.png` in a scenario folder is left by an earlier failed attempt; the checks of the last run are in `result.json`.
