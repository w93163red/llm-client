# Scroll follow

After the user sends a message the transcript scrolls to the end and keeps following the reply, including content that grows after the last render (an image that loads, math that draws). Scrolling up lets go at once and shows a Jump to latest button; clicking it, sending, or scrolling back to the end follows again. Opening a session lands at the end.

## Sub-features

- `send` scrolls to the end when the composer sends, from the top of the transcript or from 300 px up.
- `follow` keeps the view at the end while a long reply streams, with math and an image that arrives after the turn ended.
- `release` lets go on a wheel up while the reply streams, keeps the view where the user left it, and shows `jump-to-latest`.
- `jump` is the `jump-to-latest` button: it scrolls to the end, hides, and the next reply is followed.
- `open` lands at the end on a reload and when another session opens, whatever the previous session's scroll position was.
- `search` jumps still land on the matched message and let go; the next send scrolls to the end.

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
