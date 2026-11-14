# PDF viewer

The PDF tab of the right panel shows any PDF inside the session folder with PDF.js, bundled with the app. It offers zoom, page navigation, search and text selection, reloads when the file changes and keeps the page and scroll position. A double-click names the source line through SyncTeX.

## Sub-features

- `pdf-open-path` opens a `.pdf` code span or link in the transcript.
- `pdf-open-tool` opens the PDF a tool row names, from the button at the end of the row.
- `pdf-zoom` zooms in, out and to the width of the panel.
- `pdf-pages` goes to a page from the arrows or the page box.
- `pdf-find` searches with a match count, highlights and a no-match state.
- `pdf-select` selects text from the text layer.
- `pdf-reload` reloads a changed file, keeping page and scroll offset. A half-written file is not loaded: the change must be seen on two polls in a row.
- `pdf-synctex` names the source file and line under a double-click, shows the lines, and sends the reference to the composer.

## How to get to it (user POV)

- Choose the PDF tab (the open-book icon), pick a file in the list at the top.
- Click a `.pdf` path in an agent message, or the open button of a tool row that names a PDF.
- Press Show PDF in the LaTeX tab.

## Driving it with drive.ts

Preconditions: a run with TeX on PATH.

- **Run.** `node scripts/drive.ts "$RUN" pdf-viewer`, and `latex-build` for the reload and SyncTeX.
- **Open.** After the echo of a message holding `` `build/main.pdf` `` the `.md-pdf` button opens the tab with `[data-testid="pdf-file"]` on `build/main.pdf` and a canvas. A `run-shell ls <paper>/build/main.pdf` tool row has a button whose label ends in `in the PDF tab`.
- **Zoom, pages.** `pdf-zoom` rises on Zoom in, falls on Zoom out, and Fit to width returns to the start. Next page and Previous page change `pdf-page`.
- **Find.** Typing `Discussion` gives `1 of 1`, a `.highlight` in the text layer and page 3. A missing word gives `No matches`.
- **Select.** A double-click on a word leaves that word in `window.getSelection()`. Screenshots `find.png`, `selected.png`.

## Gotchas

- The tab shows the newest PDF of the folder when nothing was chosen, and the chosen file even when it is outside the list.
- A PDF whose path is outside the session folder is refused by the server, and the viewer says the file cannot be read.
- Pages stay white in dark mode on purpose; only the panel is themed.
