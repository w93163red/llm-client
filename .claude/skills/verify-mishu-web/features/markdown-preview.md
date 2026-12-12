# Markdown preview

The side panel's Markdown tab shows the Markdown files of the session folder, rendered with the same pipeline as the chat (Markdown, GFM tables, KaTeX), next to the PDF and LaTeX tabs. It lists the folder's .md and .markdown files (newest first, honoring .gitignore), shows the newest or the chosen one, and follows the file on disk about once a second without a reload and without moving the scroll position. A .md path in the transcript opens the tab on that file.

## Sub-features

- `format` picks the Preview format with the toggle buttons `preview-format-pdf`, `preview-format-latex`, `preview-format-markdown` and `preview-format-source`, grouped as `preview-format`. `openPreview` in `scenario.ts` clicks one.
- `list` offers the folder's Markdown files in the `markdown-file` select, newest first, without the files `.gitignore` names, and picks the newest.
- `render` shows headings, a table, a fenced code block, inline and display math (KaTeX) and a relative image served by `/api/sessions/:id/media`. Raw HTML in the file shows as text, never as an element.
- `live` re-reads the open file while the tab is open and updates the document in place, keeping `markdown-page`'s scroll position.
- `links` opens a relative link to another .md file in the tab, scrolls to a `#anchor` heading without touching `location.hash`, and opens a link to the web in a new browser tab.
- `transcript` opens the tab from an inline code span ending in .md (class `md-file`, attribute `data-md`) and from the end button of a tool row that names a .md file (`Open <path> in the Markdown tab`), whether it is a Write row or a command row.
- `empty` shows `markdown-empty` for a folder with no Markdown file.
- `narrow` keeps the tab free of horizontal overflow, with a wide table scrolling inside the document.

## How to get to it (user POV)

- Open a session and click `Markdown` in the side panel tabs, or click a .md path in an assistant message, or the file button at the end of a tool row that wrote or named a .md file.

## Driving it with drive.ts

Preconditions: a real or built run (`MISHU_VERIFY_MODE=built` for the sharpest proof) and a doctor run that exits 0. The scenario throws in a mock run.

- **Run.** `node scripts/drive.ts "$RUN" real-markdown-preview`.
- **Fixture.** The scenario writes `markdown-session` and `markdown-empty` under the run's scratch folder: `README.md` (h1, h2s, a table, a Python fence, inline and display math, `![chart](img/chart.png)` with a real PNG, `[next](docs/next.md)`, `[the web](https://...)`, `[jump](#section-12)`, a raw `<script>` line, a 16 column table and 24 filler sections), `docs/next.md`, `.gitignore` naming `ignored.md`, and `ignored.md`.
- **Render.** The Markdown tab opens on README.md. The select lists README.md and docs/next.md, not ignored.md. The document has an h1, h2s, a `td`, the code text, two `.katex` elements (one `.katex-display`), an `img` with `naturalWidth` 240, the script line as text, no `script` element, and the web link has `target="_blank"`. Screenshots `real-markdown-preview/document-light.png`, `document-dark.png`.
- **Live.** The mouse wheel scrolls `markdown-page`. The composer message `run-shell sed -i.bak ... && printf ... >> README.md` makes the fake agent rewrite the heading and append a section. Within 8 s the h1 reads `Mishu Notes, edited live`, the new h2 is there, a marker on `window` survives (no reload) and `scrollTop` equals its value before the edit. Screenshots `after-update-light.png`, `after-update-dark.png`.
- **Links.** The `next` link selects docs/next.md. Its `back` link selects README.md again. The `jump` link puts `Section 12` at the top of the page and `location.hash` is the same as before.
- **Narrow.** At 716 px (the narrowest the shell fits with its sidebar open) and at 600 px with the sidebar hidden, `document.scrollingElement` and `markdown-page` have no horizontal overflow and the 16 column table has `scrollWidth` above `clientWidth`. Screenshots `narrow-716-*.png`, `narrow-600-*.png`, and `shell-minimum-600-sidebar-open.png`, taken with no check (see Gotchas).
- **Transcript.** With the PDF tab selected, the message ``see `docs/next.md` `` echoes as a `code.md-file` button. Clicking it selects the Markdown tab on docs/next.md. `writeskill <abs path>/docs/written.md` makes the fake agent emit a `Write <path>` tool row, and its `Open <path> in the Markdown tab` button opens that file. `run-shell cat <abs path>/README.md` gives a command row whose button opens the README by its absolute path, with its image and relative links still working.
- **Empty.** A second session on `markdown-empty` shows `markdown-empty` and no select. Screenshots `empty-light.png`, `empty-dark.png`.
- **Proof.** Every screenshot is 1440x900 unless named `narrow-*` or `shell-*`, taken in light and dark through `inBothThemes`.

## Gotchas

- `page.click` aims at the centre of an element's box. A link that wraps over two lines has its centre between them, so the fixture keeps link texts short.
- The fake agent runs `run-shell` in its own working directory, so the command uses absolute paths. Its Write tool row exists only for `writeskill <path>`, and the path must be absolute for the same reason.
- Dollar signs in a composer message are read as math in the user bubble, so the edit command avoids `$`.
- Below 716 px the whole shell overflows horizontally on every tab (the chat column collapses), which is not a Markdown tab fault. The scenario measures 600 px with the sidebar hidden and saves the open-sidebar 600 px shot only as evidence.
- A table with short words in the 380 px panel wraps inside the words (`Sc` `or` `e`) because `.md` sets `overflow-wrap: anywhere`; only a table with many columns reaches a scrollbar.
- Break checks for the guards, one at a time with a web rebuild each: poll interval in `apps/web/src/state/useMarkdownFiles.ts` set to 3600000 (the `live` gate fails), `imageTag` in `apps/web/src/conversation/document.ts` returning the original ref for local paths (the image gate fails), `openMarkdown` no longer called in `apps/web/src/components/Markdown.tsx` (the transcript gate fails).
