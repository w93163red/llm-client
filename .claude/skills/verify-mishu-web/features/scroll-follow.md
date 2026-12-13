# Scroll follow

After the user sends a message the transcript scrolls to the end and keeps following the reply, including content that grows after the last render (an image that loads, math that draws). Scrolling up lets go at once and shows a Jump to latest button; clicking it, sending, or scrolling back to the end follows again. Opening a session, coming back from Plugins or another page, or reloading puts the view where the user left that session: at the end if they were at the end (or never opened it this page load), otherwise on the same message. The first painted frame is already there, so the transcript never travels from the top. Scrolling up is only taken as the user letting go when a wheel, touch, key or pointer event came with it; a few pixels of browser rounding or scroll anchoring while content grows do not end the follow.

## Sub-features

- `send` scrolls to the end when the composer sends, from the top of the transcript or from 300 px up.
- `follow` keeps the view at the end while a long reply streams, with math and an image that arrives after the turn ended.
- `release` lets go on a wheel up while the reply streams, keeps the view where the user left it, and shows `jump-to-latest`.
- `jump` is the `jump-to-latest` button: it scrolls to the end, hides, and the next reply is followed.
- `open` puts the view where the user left that session: at the end if they were at the end or never opened it this page load, otherwise on the same message at the same offset. It does so in the first painted frame, with the transcript held back (opacity 0) until the session has loaded, and keeps it there through late growth (a lazy A2UI surface, an image, math).
- `memory` keeps one place per session in memory (`lib/scroll-place.ts`): the end, or the first message in view (`data-anchor`) with its offset from the top edge. A message id, not a pixel count, so it survives a changed layout. A remembered message that is gone falls back to the end. A search jump is applied once per request and not again when the transcript mounts again.
- `frames` counts, with the same late `ResizeObserver`, every layout change of the stream and how many of them were painted with the view off the end: none. A follow that waits for the next animation frame fails it (Message Scroller's did: 24 of 29, worst 424 px; see the AI Elements S9 section of `docs/decisions.md`).
- `semantics` names the scroll element a `region` labelled Messages and its column a `log` (`aria-relevant="additions"`, `aria-busy` while a turn runs), as Message Scroller's accessibility section does.
- `search` jumps still land on the matched message and let go; the next send scrolls to the end.

## Open at the end

`node scripts/drive.ts "$RUN" real-open-at-end` builds two sessions (a lazy A2UI surface, an opened work group, an image that arrives 1.2 s late) and samples every painted frame from the click: a `ResizeObserver` created after the app's own (its gap is what is painted), and a `requestAnimationFrame` read for the first shown frame. It checks, for session to session, Plugins and back, a reload and a 360 px reload: the first painted frame already holds the whole session, no painted frame is away from the end or on the top, and a session left scrolled up returns on the same message and offset with the Jump to latest button. Screenshots `alpha-opened-at-end.png`, `alpha-restored-scrolled-up.png`.

## How to get to it (user POV)

- Open a long session, scroll up, type a message and send it.
- Scroll up while an answer streams, then click the arrow button above the composer.

## Driving it with drive.ts

Preconditions: a real or built run (the fake agent streams; the mock backend does not).

- **Run.** `node scripts/drive.ts "$RUN" real-scroll-follow`.
- **Setup.** One fake-agent session from the welcome screen and five long follow-ups, then a second session. The scenario answers requests for `slow-image` through CDP `Fetch` after 1.2 s, so the 512 px image arrives after the last chunk. The streamed reply uses the fake agent's `stream-chunks` directive.
- **Gap.** Every position is the distance from the bottom of `transcript`: `scrollHeight - scrollTop - clientHeight`, at most 2 px counts as the end. A `ResizeObserver` created after the app's own records the worst gap after each layout change of the stream, because a `requestAnimationFrame` sample runs before the observers of its frame and reads a gap no one sees.
- **Wheel.** `Page.wheel` sends `Input.dispatchMouseEvent` `mouseWheel` at the centre of the transcript, so the page sees a real wheel event.
- Screenshots under `real-scroll-follow/`: `streamed-reply-with-image.png`, `scrolled-up-during-stream.png`.

## Gotchas

- WebKit is not driven. A WKWebView on a Mac with no display (an ssh session, `NSScreen.screens` empty) is `document.visibilityState === "hidden"` and runs no `requestAnimationFrame` or `ResizeObserver` callback, and Playwright's WebKit does not open a page there either. On a Mac with a display, load a real run in Safari and repeat the scenario's steps by hand.
- The scenario leaves a search jump for last: the App keeps the jump object after it is applied, so a Transcript that mounts again in the same session (after visiting New session) applies it again.
