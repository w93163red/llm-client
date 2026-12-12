# Server outage

When the Mishu server cannot be reached for a moment, the web UI says so in plain words and retries on its own, instead of showing the browser text "Failed to fetch". The API client owns this for every screen, and one banner shows the state.

## Sub-features

- `unreachable-error` is the typed error (`ServerUnreachableError`, an `ApiRequestError` with status 0). A fetch `TypeError` that is not an abort becomes it, with the message `Mishu server is not reachable. Retrying...` while a GET retries and `Mishu server is not reachable. Check that it is running, then try again.` once it gives up. Screens that print `error.message` (the folder browser, the Plugins page) read well with no change.
- `get-retry` retries a GET with a backoff of 250 ms doubling to a 4 s cap, for about 60 s, and stops at once when its `AbortSignal` aborts. An HTTP answer of any status, 403 and 500 included, is not an outage and is never retried.
- `no-write-retry` never retries a POST, a DELETE or an upload. The request may or may not have arrived, so it rejects at once with the give-up message.
- `banner` (`connection-banner`) sits at the bottom left, beside the rail. It is a `role="status"` strip while retrying. When the state is `failed` it is a `role="alert"` strip with a `Retry` button that probes `GET /api/auth/status` and clears on any answer. Any answered request clears it, and a request that starts to retry does not turn a failed banner back into a retrying one. It never shows with the mock API, which never touches the network.
- The SSE streams are unchanged: `EventSource` reconnects by itself.

## How to get to it (user POV)

- Stop the server while the page is open, then do anything that reads from it, for example Browse on the New session screen and a click on Show hidden folders.

## Driving it with drive.ts

- Real run only: `bun run --cwd apps/web build`, launch with `MISHU_VERIFY_MODE=real`, then `node scripts/drive.ts "$RUN" real-server-outage`. It starts its own server (same port and data dir across the stop and the start) with a fixture HOME, opens the in-page folder browser, stops the server, and checks the retrying banner, the last listing kept, no "Failed to fetch" anywhere, and that the list comes back with no page reload once the server is up. Then it stops the server again and waits for the give-up (about 90 s at most): the folder browser alert and the banner alert with Retry both say the give-up message, Retry with the server down keeps the banner, and after the server starts the banner clears and the browser lists folders again. Screenshots in light and dark: `real-server-outage/{retrying,gave-up}-{light,dark}.png`, plus `recovered.png` and `retried.png`.
- Unit tests: `apps/web/test/reach.test.ts` (retry, backoff, window, abort, POST, HTTP errors, store) and `apps/web/test/reach-ui.test.tsx` (the folder browser message, the banner and Retry). They use an injected clock, so they do not sleep.
- Break checks: `RUN_REAL=<real run dir> node scripts/breaks-outage.ts [word...]`.

## Gotchas

- The scenario waits up to 90 s for the give-up, so one run takes about two minutes.
- After the server is back, the sessions poll of the page clears the banner by itself within a second or two, so the scenario does not click Retry against a live server. The Retry probe against a live server is covered by `reach-ui.test.tsx`.
- `real-server-outage` needs a built `apps/web/dist` because it starts its own server.
