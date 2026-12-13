# Context menus

Right-clicking a session row, a sub-session, an assistant or user message or a tool row opens one Mishu menu instead of the browser's (Reload, Inspect). The browser menu stays in text fields, in the terminal and over selected text, and is cancelled everywhere else. The same menus open from the keyboard (Shift+F10 or the menu key on a focused row or message), and two of their items start talking to other agents: `Ask another agent…` and `Send message…`.

## Sub-features

- `suppress` cancels the browser menu (`defaultPrevented`) on a row, a message, a tool row and on blank space, and does not cancel it in the composer, any text input or the terminal, or when the press began on selected text.
- `session-menu` lists Open, Open parent session (sub-sessions), Rename…, Copy session ID, Copy working folder, Stop the running turn, Ask another agent…, Send message to this session… (sub-sessions), Send message to a sub-session… and Sub-sessions (parents), Delete…. Stop and Delete are disabled with a reason title (`Nothing is running in this session`, `Stop the session before deleting it`).
- `message-menu` lists Copy message (Copy tool call on a tool row), Copy LaTeX (on a formula), Copy link (on a link), Quote in the composer, Ask another agent… and Send message…, plus Open sub-session on a delegation row.
- `keyboard` opens with Shift+F10 or the menu key on the focused element, first item focused, anchored at the bottom left of the element. Arrows wrap, Home and End, typeahead, Enter or Space runs, Right opens and Left closes a submenu, Escape closes one level, Tab closes and focus returns to the opener. Messages are reached with Tab (one stop) and the arrow keys.
- `edges` flips left and up at the right and bottom window edge and never leaves the window.
- `ask` opens a dialog with the agent picker and the message quoted as context; Start creates a sub-session of the open session and opens the Tasks tab.
- `message` opens a dialog naming the sender session and the receiver; Send queues it and opens the Messages tab.
- `rename` renames in a dialog; the name stays after a reload and after the next prompt.
- `depth` disables Ask another agent with a reason in a session two levels down.
- `webkit` repeats the checks with real right clicks in WKWebView, including whether the native menu opened.
- `dialogs` opens Rename, Delete and the search palette from the keyboard in WKWebView (`webkit-dialogs.ts`) and checks the role, Escape, a click outside and where focus goes back to. Its window is off screen, so the page is hidden and runs neither CSS animations nor `requestAnimationFrame` (where Base UI moves focus into a dialog): the script freezes animations for the shots, and the first focus of a dialog is checked in Chrome (`context-menu`, `delete-session`). The menu panel and its items carry the classes of shadcn's `DropdownMenuContent` and `DropdownMenuItem`; the logic is still Mishu's own, not Base UI's menu.

## How to get to it (user POV)

- Right-click a row in the sidebar, in the Active list or in the Tasks tab, a message in the transcript, or a tool row.
- Focus one with Tab and the arrow keys and press Shift+F10.

## Driving it with drive.ts

Preconditions: `context-menu` and `webkit-menu.ts` need a mock run; `real-context-menu` needs a real or built run.

- **Chrome, mock.** `node scripts/drive.ts "$RUN" context-menu` sends real right clicks through the DevTools protocol, logs every `contextmenu` event with its final `defaultPrevented`, drives the keyboard, the rename dialog, the sub-session message, the ask dialog and the edge flip, and saves light and dark screenshots.
- **WebKit, mock.** `node scripts/webkit-menu.ts "$RUN"` loads the page in a WKWebView at 1x, sends real `rightMouseDown` events, and records the native menu items WebKit tried to show (`willOpenMenu`). The row, the message and blank space show none, the composer shows Cut, Copy and Paste. Shift+F10 is a real key event. Screenshots land in `$RUN/webkit-menu/`.
- **Real server.** `node scripts/drive.ts "$RUN" real-context-menu` asks another agent from a message, sends a message to the sub-session, checks the stored origin and the delivery, the 409 at depth 2, the disabled item, rename with a reload and Stop on a running turn.
- **Breaks.** `node scripts/breaks-context-menu.ts` applies one hand break at a time (the suppression rule, the allow policy and depth cap of the routes, the keyboard rules, the edge flip) and expects every one RED.

## Gotchas

- The page decides whether a press began on a selection at `mousedown`, because the browser may select the word under the pointer before `contextmenu` fires.
- `stopPropagation` on a handled `contextmenu` means a window listener never sees it. The scenario listens in the capture phase and reads `defaultPrevented` a tick later.
- A hover-opened submenu keeps focus on its parent item; only a key opens it with focus inside.
- The rename dialog moves focus into its input after a frame, so `real-context-menu` waits for `document.activeElement` before it types.
- The menu fill is opaque on purpose: WebKit's offscreen snapshot does not draw `backdrop-filter`.
- Copy uses `navigator.clipboard`; the shell serves the page from 127.0.0.1, a secure context.
