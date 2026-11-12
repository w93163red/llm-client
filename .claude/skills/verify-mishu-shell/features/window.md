# Window

The shell shows one WKWebView window titled Mishu. Closing it only hides it; the app keeps running with a menu-bar item whose menu has Show and Quit. Quitting while sessions are running asks for confirmation with the count.

## Sub-features

- `window-open` the app is a Foreground app with an on-screen window, and WKWebView fetched the enter URL then `/`.
- `window-hide-on-close` closing the window hides it and the process keeps running (not drivable without grants).
- `tray` menu-bar item with Show and Quit (not drivable without grants).
- `start-failure-dialog` when the data dir stays locked past the 60 s bound, a "Mishu could not start" alert appears and its Quit button quits (drivable without grants: the window appears in the CoreGraphics list; the dialog is dismissed by quitting the app).
- `no-titlebar-strip` the window has a transparent, hidden-title, full-size-content bar with the traffic lights floating over the page. Drivable without grants: the frame height equals the configured content height. The lights' position and the page's drag regions are not (the page half is `verify-mishu-web` `titlebar`).
- `quit-confirm` Cmd+Q or tray Quit with a running session shows "N session(s) still working" with Quit and Keep Running (not drivable without grants).

## How to get to it (user POV)

- Open `Mishu.app`. The window loads the proxy URL. The red close button hides the window; clicking the Dock icon shows it again.

## Driving it with the scripts

- `$S/launch.sh app`, then `$S/doctor.sh`, then `$S/drive.sh window`. The check reads `lsappinfo`, the proxy's `page request ... webkit=true` lines in `shell.log`, and `windows.txt` from a CoreGraphics window list (owner pid, bounds, layer, on-screen flag; no Screen Recording needed).
- `$S/drive.sh dialog` proves `start-failure-dialog`: a helper holds the data dir, the real app opens on it, and after the bound a new alert-sized window (200 to 700 points wide, 100 to 700 high) appears for the shell pid. It is self-contained. Its Go counterpart pins the title and message.
- `$S/drive.sh titlebar` proves `no-titlebar-strip`: the Go test on the options, then the real app's window frame from CoreGraphics against the size in `apps/shell/windowopts.go`. It is self-contained.
- `$S/cleanup.sh` quits the app with SIGTERM.

## Gotchas

- Without the Accessibility and Screen Recording grants the window title and pixels are unreadable. Say so in the report instead of claiming the page rendered.
- `open -n` launches a new instance each time; cleanup kills only the recorded pid.
- The web UI is not served by the server yet on every branch. A 404 JSON page in the window still proves the proxy path; the page content belongs to the web app's skill.
