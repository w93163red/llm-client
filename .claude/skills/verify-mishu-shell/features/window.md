# Window

The shell shows one WKWebView window titled Mishu. Closing it only hides it; the app keeps running with a menu-bar icon (a template image, so it follows light and dark menus) whose menu has Show Mishu and Quit Mishu. The app has a Dock and Finder icon (`Mishu.icns`). Quitting while sessions are running asks for confirmation with the count.

## Sub-features

- `window-open` the app is a Foreground app with an on-screen window, and WKWebView fetched the enter URL then `/`.
- `window-hide-on-close` closing the window hides it; the process, Node and the tray item keep running; a reopen shows the same window, and a page that finishes loading while the window is closed does not show it (`drive.sh hide-on-close`).
- `page-bridge` the page served by the proxy sees `window.webkit.messageHandlers.external` and its `wails:drag` message reaches Wails in full screen (`drive.sh bridge`).
- `zoom-toggle` a double click on the title row zooms the window, the next one restores the exact frame the user had (CoreGraphics bounds, two rounds), and the System Settings choice decides the action: Zoom, Minimize or None (`drive.sh zoom`).
- `fullscreen-padding` in native full screen the page drops the 22px traffic light padding, and gets it back on exit and on a page load made in full screen (`drive.sh bridge`).
- `tray` a status-bar item as high as the bar and about as wide as high, an `.icns` in the bundle (`drive.sh tray`). The menu rows and the click actions are Go tests with fakes, because a menu cannot be opened without a grant.
- `start-failure-dialog` when the data dir stays locked past the 60 s bound, a "Mishu could not start" alert appears and its Quit button quits (drivable without grants: the window appears in the CoreGraphics list; the dialog is dismissed by quitting the app).
- `no-titlebar-strip` the window has a transparent, hidden-title, full-size-content bar with the traffic lights floating over the page. Drivable without grants: the frame height equals the configured content height.
- `quit-confirm` Cmd+Q or tray Quit with a running session shows "N session(s) still working" with Quit and Keep Running. `drive.sh quit-dialog` proves the window appears (and that an idle quit shows none); the text and the buttons are Go tests.

## How to get to it (user POV)

- Open `Mishu.app`. The window loads the proxy URL. The red close button hides the window; clicking the Dock icon shows it again.

## Driving it with the scripts

- `$S/launch.sh app`, then `$S/doctor.sh`, then `$S/drive.sh window`. The check reads `lsappinfo`, the proxy's `page request ... webkit=true` lines in `shell.log`, and `windows.txt` from a CoreGraphics window list (owner pid, bounds, layer, on-screen flag; no Screen Recording needed).
- `$S/drive.sh dialog` proves `start-failure-dialog`: a helper holds the data dir, the real app opens on it, and after the bound a new alert-sized window (200 to 700 points wide, 100 to 700 high) appears for the shell pid. It is self-contained. Its Go counterpart pins the title and message.
- `$S/drive.sh titlebar` proves `no-titlebar-strip`: the Go test on the options, then the real app's window frame from CoreGraphics against the size in `apps/shell/windowopts.go`. It is self-contained.
- `$S/drive.sh bridge` proves `page-bridge` and `fullscreen-padding` in the real app with `MISHU_VERIFY_HOOKS=1`; it is self-contained.
- `$S/drive.sh zoom` proves `zoom-toggle` in the real app with `MISHU_VERIFY_HOOKS=1`. The `gesture` command makes the page post its double click message; the shell logs `title bar double click outcome=<zoomed|restored|minimised|nothing|unchanged|fullscreen>` when it has acted. The setting is tried through the app's command line (`-AppleActionOnDoubleClick Minimize`, read by NSUserDefaults for that process only), never the user's global setting. It is self-contained.
- `$S/drive.sh tray`, `quit-dialog` and `hide-on-close` each run alone and quit their own app. They trigger the app through SIGUSR1 (quit like Cmd+Q) and SIGUSR2 (close like the red button).
- `$S/cleanup.sh` quits the app with SIGTERM.

## Gotchas

- Without the Accessibility and Screen Recording grants the window title and pixels are unreadable. Say so in the report instead of claiming the page rendered.
- On macOS 26 a third-party status item is a layer-25 window owned by Control Center, not by the app. `tray` diffs the bar before and after launch instead of filtering by pid.
- A program that re-fits windows through Accessibility (a taskbar that reserves a strip: TaskBar.app here, 39 points) moves a zoomed window off AppKit's standard frame about 250 ms after the zoom. AppKit's `isZoomed` is then false and `zoom:` goes to the standard frame again, in every app (a plain `NSWindow` with a native title bar does the same). The shell keeps the user's frame itself, so the zoom check is the same with or without such a program; the zoomed frame it reports (0 30 2786 1097 here) is the re-fitted one.
- `open -n` launches a new instance each time; cleanup kills only the recorded pid.
- The web UI is not served by the server yet on every branch. A 404 JSON page in the window still proves the proxy path; the page content belongs to the web app's skill.
