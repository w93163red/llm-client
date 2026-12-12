# Search

The rail's Search button and Cmd+K (Ctrl+K elsewhere) open a palette that searches every session. Results are grouped by session with a snippet and the matched text marked. Arrow keys move, Enter opens, Escape closes. Opening a result selects its session and scrolls the transcript to the matched message.

## Sub-features

- `open` opens the palette from the rail button and from Cmd+K, and closes it with Escape.
- `results` lists groups with `search-group` titles and `search-result` rows. The match is a `<mark>`, never injected HTML.
- `english` finds an English marker in the right session.
- `chinese-2` finds a two-character Chinese query, which the server answers through its LIKE fallback.
- `chinese-3` finds a three-character Chinese query through the trigram index.
- `jump` opens the result's session with the matched message inside the transcript viewport and the transcript not left at its bottom.
- `keyboard` moves with ArrowUp and ArrowDown (the selection wraps), and ignores Enter while an IME composition is open (covered by `apps/web/test/search.test.tsx`). The palette is a `CommandDialog` (cmdk with its own filtering off), so a result is a `role="option"` with `aria-selected`; Escape and a click outside close it and focus goes back to the element that opened it (`webkit-dialogs.ts`).

## How to get to it (user POV)

- Click Search in the rail, or press Cmd+K anywhere in the app, type, then press Enter on the highlighted result or click one.

## Driving it with drive.ts

Preconditions: a real or built run (the scenario throws in a mock run, where the mock backend has its own simplified search).

- **Run.** `node scripts/drive.ts "$RUN" real-search`.
- **Setup.** The scenario starts two fake-agent sessions: one holds a unique English marker, the other `修复登录页面的崩溃问题`. Each gets six long follow-up messages so the first message sits far above the bottom.
- **Open.** `rail-search` is clicked and `search-palette` appears. Escape removes it. The scenario then sends Cmd+K as a raw key event with the Meta modifier (`Input.dispatchKeyEvent`).
- **English.** It types the marker. Every `search-result` belongs to the English session, a `mark` holds the marker, the first result's `data-anchor` starts with `user:`. Screenshot `real-search/english-results.png`. Enter opens the session. The element with that `data-anchor` is inside the transcript's bounding box and the transcript is more than 200 px above its bottom. Screenshot `real-search/english-landed.png`.
- **Chinese, 2 characters.** Cmd+K, type `登录`. The Chinese session is a result and the English one is not. Every `mark` reads `登录`. Screenshot `real-search/chinese-two-results.png`. Clicking its result lands on its message.
- **Chinese, 3 characters.** Cmd+K, type `登录页`. The Chinese session is a result.

## Gotchas

- The data dir keeps earlier runs' sessions, so the 2-character query may list more than one Chinese session. The scenario looks for its own session id.
- Search is debounced by 200 ms. Wait for `search-result` rather than sleeping.
- A session switch shows the previous session's transcript for one render. The jump waits for the new session's reset before it scrolls, so a landing check that passes only after a delay is a real result, not a race.
- Use `scripts/drive.ts <run-dir> <scenario>`. Prefer `data-testid` handles over CSS selectors or coordinates.
