# Linux deb

A recipient on Debian 12 or Ubuntu 24.04 runs `sudo apt install ./mishu_<version>_<arch>.deb`, opens Mishu from the application menu and gets a window with the desktop's own title bar, a working server inside, and every file under `/opt/mishu` and the user's XDG folders.

## Sub-features

- `depends` apt resolves the `Depends` line (libwebkit2gtk-4.1-0 and GTK 3 among them) with no manual step, on both distros.
- `layout` the files sit in `/opt/mishu`, `/usr/bin/mishu`, one desktop entry named for the application id and the hicolor icons; the app writes nothing into `/opt/mishu`.
- `bundled-node` the server is `/opt/mishu/resources/runtime/node/bin/node` running `/opt/mishu/resources/server/main.mjs`.
- `data-dir` data is in `$XDG_DATA_HOME/app.mishu.shell` (default `~/.local/share/app.mishu.shell`), the npm cache in `$XDG_CACHE_HOME/app.mishu.shell`.
- `native-window` the window keeps the desktop's title bar and the page runs with `data-shell=linux`, so it has no drag strip and no traffic-light padding.
- `close-quits` closing the window quits through the busy-session question; a termination signal ends the shell even while that question is open.
- `folder-chooser` Browse opens the GTK folder chooser; cancelling answers `path: null`.
- `purge` `apt purge` removes every file dpkg lists and `/opt/mishu`, and leaves the user's data.

## How to get to it (user POV)

- Install the package, start Mishu from the menu or with `mishu`, create a session, press Browse, close the window, remove the package.

## Driving it with the scripts

- `$D/deb.sh all` (`D=.claude/skills/verify-mishu-package/scripts/linux`); `SCENARIOS="install window"` for a subset; `ARCH=x64` for amd64 under emulation.
- `$D/deb.sh break datadir|deps|purge-leftover` shows the `window` data-dir check, the `install` library check and the `purge` leftover check go red.

## Gotchas

- Never send SIGUSR1 to the shell on Linux: WebKit's JavaScript engine owns it and the shell crashes. The verify hooks use SIGHUP to quit (SIGUSR2 closes the window, SIGWINCH pokes, as on macOS).
- The window shows a flat "Starting Mishu" page until the server is up. A screenshot taken then is white in dark mode too; the scripts wait for the sidebar strip to differ from the page strip.
- A container needs `--init` for the shell's own tests, or orphaned grandchildren stay zombies and the supervisor tests time out.
- openbox draws the title bar in the screenshots. Without a window manager the window has none. A real GNOME session draws its own client-side bar, which these runs do not show.
