# LaTeX build and rebuild

The LaTeX tab of the right panel finds the paper in the session folder, builds it with latexmk into a build folder, and lists the errors and warnings of the log with file and line. An edit to a `.tex`, `.bib`, `.sty` or `.cls` file, by the user or by the agent, rebuilds by itself after a short pause.

## Sub-features

- `latex-detect` finds a root file by `\documentclass`, a `% !TEX root` comment or a latexmkrc.
- `latex-build` runs latexmk with the engine, `-file-line-error`, SyncTeX and the build folder.
- `latex-issues` lists errors, warnings and a collapsed group of overfull and underfull boxes.
- `latex-source` shows the lines around an issue and sends `file:line` to the composer.
- `latex-auto` rebuilds when a source file changes, cancels a running build when a new one starts, and keeps two sessions of one folder from building at once.

## How to get to it (user POV)

- Open a session whose folder holds a paper, open the right panel and choose the LaTeX tab (the sigma icon).
- Press Build, or edit a `.tex` file.

## Driving it with drive.ts

Preconditions: a run with TeX on PATH. The scenario resets the paper.

- **Run.** `node scripts/drive.ts "$RUN" latex-build`.
- **Detect.** `[data-testid="latex-root-name"]` reads `main.tex`, the engine select reads `pdflatex`, the status says `Not built yet`.
- **Build.** `[data-testid="latex-build"]` is clicked; `[data-testid="latex-status"]` gets `data-state="failed"`. One `latex-issue` with `data-level="error"` has `data-file="main.tex"` and `data-line` equal to `paper.errorLine`. `GET /api/sessions/<id>/latex` shows the PDF at `build/main.pdf` with SyncTeX.
- **Source.** The error row is clicked; `[data-testid="source-peek"]` marks the line with `\undefinedmacro`. `quote-reference` puts `main.tex:<line>` in the composer.
- **Edit by the agent.** The composer message `run-shell sed -i.bak ... main.tex` fixes the paper. The state turns `ok` with a higher `run` number, with no error row and no undefined citation. The open PDF reloads (its text now says `fixed`) on the same page and scroll offset.
- **Evidence.** `before-build-light.png`, `built-with-error-light.png` and `-dark.png`, `error-line-and-reference.png`, `rebuilt-ok-light.png` and `-dark.png`.

## Gotchas

- latexmk stops before bibtex when a run has an error, so only the rebuild after the fix resolves the citation.
- The build folder is `build` unless a latexmkrc sets `$out_dir` or `$aux_dir`.
- Papers that sit in a subfolder build from that folder, and the build folder is inside it.
