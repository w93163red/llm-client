# Writing settings

Settings, Writing holds the default LaTeX engine, auto build, the build folder name, SyncTeX and math rendering. They are stored by the server and apply to every session.

## Sub-features

- `settings-engine` the default engine, used when neither a `% !TEX program` comment nor the session says otherwise.
- `settings-autobuild` builds after a source file changes.
- `settings-builddir` a single folder name, checked in the page and on the server.
- `settings-synctex` builds with `-synctex=1` and enables the double-click lookup.
- `settings-math` draws math in messages.

## How to get to it (user POV)

- Press the settings button at the bottom of the rail, choose Writing.

## Driving it with drive.ts

Preconditions: a run with TeX on PATH.

- **Run.** `node scripts/drive.ts "$RUN" writing-settings`.
- **Page.** The five controls are present by `aria-label`. Screenshots `writing-settings-light.png` and `-dark.png`.
- **Math.** Switching it off shows `$a^2$` as written in a new message; on again it is drawn.
- **Folder and engine.** With `out` and XeLaTeX the build's PDF is `out/main.pdf` and `out/main.log` starts with `This is XeTeX`.
- **Auto build.** Off: an agent edit starts no build. On: it does.
- **SyncTeX.** Off: a double-click in the PDF says it is switched off.
- **End.** The scenario puts the defaults back.

## Gotchas

- Changing the build folder or turning auto build off drops the folder watchers; they come back the next time the LaTeX tab asks for the state.
