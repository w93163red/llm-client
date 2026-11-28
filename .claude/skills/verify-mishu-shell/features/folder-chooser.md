# Folder chooser

On the New session screen, Browse in the folder popover of the composer bar opens the native macOS folder panel when the page runs inside the Mishu app. The page asks the shell through `POST /__mishu/pick-folder`. The shell answers the route itself, even while no server runs, and never forwards it. In a plain browser, or in a shell without a window, the route is missing or answers 501 and the page opens its own folder browser, which reads `GET /api/folders` from the server.

## Sub-features

- `pick-refusals` refuse the route with no cookie, a non-loopback Host or a foreign Origin (403), GET (405) and a body that is not JSON (400). None of them opens a chooser.
- `pick-headless` answers 501 `{"error":"this shell has no native folder chooser"}` in a shell without a window.
- `pick-panel` opens one native open panel for the shell pid when the page clicks Browse. A second request while one is open answers 409 (a Go test; the page also disables Browse while it waits).
- `pick-answers` return `{"path":"/chosen"}` for a choice and `{"path":null}` for Cancel, which leaves the page's field as it was (Go tests with a faked dialog).
- `listing` answers `GET /api/folders` through the proxy with directory names only, and refuses a non-loopback Host.

## How to get to it (user POV)

- Open the New session screen and click the folder name in the composer bar, then Browse.

## Driving it with the scripts

- Headless: `$S/launch.sh`, `$S/drive.sh pick-api`, `$S/evidence.sh`, `$S/cleanup.sh`. The 501 body is in `pick-headless.json`.
- Real app: `$S/drive.sh folder-dialog`. It needs no `launch.sh` run. The window lists before and after are `panel-before.txt`, `panel-after.txt` and `panel-new.txt`; `shell.log` has the two log lines.
- Unit proof: `go test ./...` in `apps/shell` (`TestPickRoute...` in `internal/proxy`, `TestFolderPicker...` in the main package).

## Gotchas

- The panel is a sheet on the main window. CoreGraphics lists it as its own layer-0 window of about 880 x 448 points; a check for "a window of alert size" would miss it if it were capped at 700 points.
- Nothing here clicks a panel button: that needs an Accessibility grant. Choosing and cancelling are proved by Go tests with a faked dialog. The run ends by quitting the app with the panel open.
- The page's `browse` hook clicks the real selector and then the real Browse row, so a page without the `folder-trigger` and `folder-browse` test ids makes the hook throw in the page and no panel opens.
