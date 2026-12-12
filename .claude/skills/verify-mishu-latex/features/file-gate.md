# File gate

No route of the writing plugin serves a file outside the session folder. Paths are resolved with realpath against the realpath of the folder, so `..`, absolute paths and symlinks cannot leave it. The routes sit behind the same sign-in and Host and Origin rules as the rest of the API.

## Sub-features

- `gate-signin` every route answers 401 without a session cookie when a password is set.
- `gate-paths` `..`, an absolute path, a symlink and a symlinked folder that lead outside answer 403 and never the bytes.
- `gate-unknown` an unknown session id answers 404 whatever the path.
- `gate-origin` another origin is refused even with the cookie.

## How to get to it (user POV)

- A headless server (`mishu-server`) opened from another machine, or any local server.

## Driving it with drive.ts

Preconditions: a run with a real server. The scenario starts its own server with a password, on loopback.

- **Run.** `node scripts/drive.ts "$RUN" headless-gate`.
- **Anonymous.** Seven GET routes and the build POST answer 401, an absolute in-folder path with a made-up session id too.
- **Signed in.** `paper.pdf` is served byte for byte. Eight attack paths on `/pdf` and `/pdfinfo`, three on `/source`, and a build root outside the folder are refused with no secret in the body. A made-up session id gives 404.

## Gotchas

- The scenario needs `apps/web/dist` (`bun run --cwd apps/web build`), as every own-server scenario does.
