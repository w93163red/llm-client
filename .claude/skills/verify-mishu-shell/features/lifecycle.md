# Lifecycle

Only one Mishu runs per data dir. Quitting with nothing running stops the server and leaves no process, port or lock behind.

## Sub-features

- `lock-second-refused` a second shell on the same data dir exits with code 3 and says another instance is running.
- `quit-clean` SIGTERM to the shell stops the whole server group, closes both ports, frees the lock and removes the state file.
- `quit-count` the shell asks the server how many sessions are `running` or `needs-permission` before it quits (Go test `internal/sessions`; the confirmation dialog is not drivable without grants).

## How to get to it (user POV)

- Opening the app twice focuses the first (LaunchServices) and a second binary launch exits with code 3. Cmd+Q or the tray's Quit ends the app; SIGTERM is the scriptable equivalent and skips the confirmation.

## Driving it with the scripts

- `$S/drive.sh lock` runs a second headless shell with the same `MISHU_DATA_DIR`.
- `$S/drive.sh quit` checks that no session is running, sends SIGTERM, then checks the shell pid, server pid, server group, both ports and `shell.lock` holders are all gone.

## Gotchas

- `lsof` on the lock file lists open holders only; a stale file with no holder is normal and means unlocked.
- `quit` ends the run. Start a new one before the next scenario.
