# Terminal

The terminal panel works in the packaged app. The user terminal needs two native files, `pty.node` and `spawn-helper`, that `@lydell/node-pty` brings in, and a shell that starts as a login shell and dies with its session.

## Sub-features

- `native-files` `pty.node` and `spawn-helper` sit under `Contents/Resources/server/node_modules/@lydell/node-pty-darwin-<arch>/prebuilds/darwin-<arch>/`, are Mach-O files of the app's arch, `spawn-helper` has the execute bit, and both pass `codesign --verify --strict`.
- `login-shell` a terminal created through the front door runs the user's login shell, which reads `.zprofile`, in the session folder, as a child of the bundled server, and echoes a marker typed over the WebSocket.
- `kill-on-delete` deleting the session kills the shell and a command started in it.

## How to get to it (user POV)

- Select a session, click Terminal in the rail, type a command. Delete the session and the shell goes away.

## Driving it with the scripts

- `$S/drive.sh native` and `$S/drive.sh terminal` after `launch.sh`. The terminal check connects with `verify-mishu-server/scripts/terminal-ws.ts`, which sends the front door's cookie when `MISHU_VERIFY_COOKIE` is set.
- The login shell proof is a variable the scratch HOME's `.zprofile` sets without exporting it (`ZPROFILE_RAN=yes`). An exported variable would reach the shell through the environment even if it were not a login shell.
- `$S/package.sh break native-exec|native-sign|terminal-login|terminal-kill` each apply one fault and the check must go red:
  - `native-exec` removes the execute bit from `spawn-helper`;
  - `native-sign` removes the signature of `spawn-helper`;
  - `terminal-login` patches the bundled server so the shell starts without `-l`;
  - `terminal-kill` patches the bundled server so a session delete no longer kills its terminals.

## Gotchas

- The `terminal-login` and `terminal-kill` faults edit `Contents/Resources/server/main.mjs` in the scratch copy, which breaks that copy's signature. The break run drives only the `terminal` scenario.
- The marker check uses the user's login shell from the account record (`/bin/zsh` here). A fish or csh login shell does not read `.zprofile`, so the `ran=yes` check needs zsh or bash.
- `sleep 47473` is the started command. Its number is unique so `pgrep -f` finds only this run's.
