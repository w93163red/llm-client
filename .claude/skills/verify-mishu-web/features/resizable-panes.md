# Resizable panes

Every boundary between two panes of Mishu can be dragged: the sessions sidebar, the side panel, the Active list, the terminal dock, the source preview under a PDF, the Settings navigation and the runs list of the paper pipeline. All seven use one handle (`ResizeHandle`, an ARIA separator), one server-side store (`<data dir>/layout.json`, `GET` and `POST /api/layout`) and the same rules. The store is on the server because the macOS shell serves the page from a new random port at each launch, so `localStorage` is empty at each launch.

## Sub-features

- `handles` are the seven separators, found by `[data-resize-id="<id>"]` and named by their `aria-label`. Each has `role=separator`, `aria-orientation`, `aria-valuenow`, `aria-valuemin`, `aria-valuemax`, `tabindex=0`, `touch-action: none`, `--wails-draggable: no-drag` and the `col-resize` or `row-resize` cursor, and is the topmost element along its whole length.
  - `sidebar` "Resize sessions sidebar", width 280 (200 to 480), closes when dragged far below the minimum.
  - `panel` "Resize side panel", width 380 (280, no cap of its own: it grows until the main column is down to its 360 px minimum), closes the same way. Dragging left grows it. `real-panel-resize-markdown` drags it with the Markdown tab open on a wide table, by mouse and by touch, and checks the width past 800 px at a 1920 window and after a reload.
  - `active` "Resize Active list", height, `auto` (its content, up to 300) until dragged, 72 to 600 and at most the sidebar height minus 180.
  - `terminal` "Resize terminal", height 300 (120 to 900, at most 70% of the main column), closes (hides the dock) when dragged far below the minimum.
  - `peek` "Resize source preview", height, `auto` (up to 160) until dragged, 48 to 600 and at most 60% of its column. It appears under the PDF after a double click on the PDF and Show, or from a LaTeX error row.
  - `settingsNav` "Resize settings navigation", width 188 (140 to 320), the page keeps 320.
  - `paperRuns` "Resize runs list", width 240 (160 to 480), in the paper-pipeline page.
- `drag` presses on the handle with real pointer input (`Input.dispatchMouseEvent`), moves, and checks that the box changed by the distance, within the minimum and maximum, and that `aria-valuenow` follows. A drag 20 px below the minimum clamps; 100 px below closes the panes that close.
- `persist` checks that the size is the same after a reload, in a real run, and that `<data dir>/layout.json` and `GET /api/layout` hold it. A mock run keeps sizes in the page, so it checks them across leaving and coming back.
- `reset` is a double click, and Enter on the focused handle: the default size, `auto` for `active` and `peek` (the inline height is gone), and the key leaves `layout.json`.
- `keyboard` is focus, the arrow keys (8 px, Shift 32 px, the key that points at the boundary's side of the pane moves the boundary that way), Home for the minimum, End for the maximum, Enter for the default. Changes are saved after a 250 ms pause.
- `collapse` is dragging sidebar, panel or terminal far below the minimum: the pane closes, the saved size is not touched, and the existing button (Show sidebar, Show side panel, the rail Terminal button) brings it back at the saved width.
- `main-column` checks that the main column keeps 360 px as the window narrows: the panel shrinks first, then the sidebar, to their minimums (1000 wide), and what the window cannot hold floats. At 800 and 716 wide the panel floats over the right edge of the main column (grid column 0, shadow, its handle on its left edge); under 616 the sidebar floats over the left edge as well, the two side by side, and under 536 they cover each other by what the window lacks, the sidebar on top. A floating pane opens and closes with its usual button, and at 1440 the grid and the saved widths are back. The saved widths are never changed by the window.
- `titlebar` registers the shell stand-in (`window.webkit.messageHandlers.external`) and checks that the element 6 px under the top edge, on the sidebar and panel boundaries, is the handle and is `no-drag`, that a press there resizes and never posts `wails:drag`, and that the same press on the title row beside it does post it.
- `dpr` repeats a drag at a device scale factor of 2: N CSS px of drag are N CSS px of size.
- `visual` saves crops around each handle at rest, on hover, while dragging and with keyboard focus, and full windows of the collapsed and the reopened state for the three panes that close, in light and dark at 1x and 2x.
- `webkit` (`resize-webkit.ts`) drags the sidebar, panel, Active list and terminal handles with real `NSEvent` mouse events in a WKWebView, reloads, relaunches a new web view (a new origin, as the macOS app has at each launch), resets by double click, uses the keyboard, and repeats the top edge press with the shell's message handler registered. It runs at 1x and 2x, in light and dark.
- `unit` is `apps/web/test/layout.test.ts`, `resize-handle.test.tsx`, `resize-sites.test.tsx`, `pane-hooks.test.tsx`, `layout-provider.test.tsx`, `layout-api.test.ts` and `apps/server/test/layout.test.ts`.

Not resizable, on purpose: the rail (a fixed icon strip), the title rows and tab strips (fixed chrome), the composer (it grows with its text), and the widgets in the sidebar footer (they take their content's height).

## How to get to it (user POV)

- Move the pointer over the line between the sidebar and the chat, between the chat and the side panel, above the Active list, above the terminal dock, between the PDF and its source lines, between the Settings navigation and its page, or between the runs list and a run. The line shows and the cursor changes. Drag.
- Tab to a handle (it is in the tab order after the panes) and use the arrow keys.
- Double click a handle to put the pane back to its default.
- Drag a pane far below its minimum to close it, and use the button that opened it to bring it back.

## Driving it with drive.ts

Preconditions: a mock run for `resize-panes` (sidebar, panel, Active list, terminal in its no-shell state, Settings navigation); a real run for `real-resize-panes` (the same, plus the runs list and, with `latexmk` installed, the source preview). `resize-webkit.ts` needs a real or built run and macOS with `swiftc`.

- **Run.** `node scripts/drive.ts "$RUN" resize-panes` (mock run), `node scripts/drive.ts "$RUN" real-resize-panes` (real run), `node scripts/resize-webkit.ts "$RUN"`. `RESIZE_ONLY=sidebar,windows` limits a drive to the named parts (`sidebar panel active terminal settingsNav paperRuns peek windows dpr titlebar visual`).
- **Break each check once.** `RUN_MOCK=<mock run> RUN_REAL=<real run> node scripts/breaks-resize.ts [word...]` applies eleven hand breaks (the server stops writing the file, the provider ignores the saved sizes, double click does not reset, a reset keeps the saved size, the handle loses `role=separator`, Home and End swapped, the main column minimum dropped, the collapse threshold dropped, the handle loses `no-drag`, the panel never floats, the panel handle grows the wrong way), one at a time, runs the guard and prints `RED`, `GREEN` or `MISSING`. The server break starts a fresh real run, since the server does not reload. Expect `11 of 11 breaks caught`, and run `git status` afterwards. The break edits product files while it runs, so do not run tests in the same checkout meanwhile.
- **Proof.** `resize-panes/<id>-<theme>-<1x|2x>-<rest|hover|drag|focus>.png` (crops of 360 x 220 CSS px around the handle), `<id>-<theme>-<1x|2x>-<collapsed|reopened>.png`, `<id>-collapsed-light.png`, `<id>-reopened-light.png`, `window-1000-light.png`, `narrow-<800|716|600|500>-<light|dark>.png`, the same under `real-resize-panes/`, and `resize-webkit/<theme>-<1x|2x>-<rest|dragged|reloaded|relaunched|focus>.png` and `<theme>-1x-shell-top-edge.png`.

## Gotchas

- A drive that is stopped half way can leave sizes in `layout.json` of a real run. `real-resize-panes` and `resize-webkit.ts` reset every size first.
- `aria-valuenow` of a pane that sizes itself (`active`, `peek`) comes from a `ResizeObserver` and follows the box a frame late. The scenario waits for it. An offscreen WKWebView draws no frames, so there `aria-valuenow` of `active` can be stale after a reset; `resize-webkit.ts` does not read it, and uses the terminal for the keyboard.
- The WKWebView of the helper has no display (no screen in the session), so `devicePixelRatio` is 1. `WEBKIT_DPR=2` sets WebKit's own override (`_setOverrideDeviceScaleFactor:`), which gives `devicePixelRatio` 2 and snapshots of twice the width. Hover and `:focus-visible` never match there either, and `buttons` is 0 in the mouse events a script sends, so `wails:drag` cannot be provoked. `resize-webkit.ts` checks the mousedown target and its computed `--wails-draggable` instead, and the hover and focus lines are checked in Chrome only.
- The app is `visibility: hidden` until the saved sizes have loaded, so `Page.click` waits for the target to be visible.
- The terminal needs a real server for its shell; the mock run only shows the dock and its error, which is enough to size it.
- The source preview needs `latexmk` and a LaTeX fixture; `real-resize-panes` writes the paper of `verify-mishu-latex` into the run's workspace and builds it.
