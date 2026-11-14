# No TeX installed

When latexmk is not on the server's PATH the LaTeX tab says so with an install hint for the platform, keeps the Build button off, and leaves the PDF viewer working.

## Sub-features

- `notex-hint` the message with the install commands and the folder to put on PATH.
- `notex-build` Build is disabled and the server answers 409 to a build request.
- `notex-viewer` a PDF that already exists still opens.

## How to get to it (user POV)

- Open the LaTeX tab on a machine without TeX.

## Driving it with drive.ts

Preconditions: a run launched with `MISHU_VERIFY_TEX=hidden`.

- **Run.** `node scripts/drive.ts "$RUN_NOTEX" no-tex`.
- **Hint.** `[data-testid="tex-missing"]` says `No TeX distribution was found on PATH` and names `brew install --cask` and `/Library/TeX/texbin`. Screenshots `no-tex-latex-tab-light.png` and `-dark.png`.
- **Viewer.** The PDF tab renders the prebuilt `build/main.pdf`. Screenshots `no-tex-pdf-tab-*.png`.

## Gotchas

- The server decides from its own PATH. A server started from the desktop app uses the login shell's PATH.
- On a run with TeX the scenario prints `SKIP`.
