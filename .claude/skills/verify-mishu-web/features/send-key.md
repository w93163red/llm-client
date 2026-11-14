# Send key

The message box sends on Enter by default, or on ⌘Enter (Ctrl+Enter off a Mac) when Settings > General > Send key says so. One handler (`apps/web/src/composer/keys.ts`) serves the composer of a session and the new-session composer. A key that confirms or cancels an input-method candidate never sends and never makes a new line.

## Sub-features

- `mode` is `Enter to send` (Shift+Enter makes a new line, ⌘Enter sends too) or `⌘Enter to send` (Enter makes a new line). The choice is kept in `localStorage` under `mishu.sendKey`, so it belongs to the device. Any other stored value reads as `Enter to send`.
- `hint` is the send button's title, `Send (Enter)` or `Send (⌘Enter)`, and `data-send-key` on the button. In `⌘Enter` mode the placeholder also ends with `(⌘Enter to send)`.
- `composition` is the input-method guard. A key is left to the input method when `isComposing`, `keyCode` 229 or an open `compositionstart` says it is composing. WebKit delivers the confirming Enter after `compositionend` with `isComposing` false: that Enter is swallowed (default prevented, nothing sent) when it arrives in the same event-loop turn as `compositionend`, or its timestamp is at most 10 ms after the end and less than 500 ms before it. One Enter is swallowed per `compositionend`.
- `menus` own Enter when they prevent its default first; the handler then does nothing.

## How to get to it (user POV)

- Click the gear in the rail, then General, then Send key. Or open `#/settings/general`.
- Type in the message box of a session or of `#/new`.

## Driving it with drive.ts

Preconditions: a real or built run, launched loopback only: `MISHU_VERIFY_MODE=built .claude/skills/verify-mishu-web/scripts/launch.sh`.

- **Chrome.** `node scripts/drive.ts "$RUN" send-key`. CDP types text, sends Shift+Enter, Enter and ⌘Enter, and drives a Chinese candidate with `Input.imeSetComposition`, a `Process` key with keyCode 229 and `Input.insertText`. It records the page's own event order and asserts it is keydown 229 while composing, then compositionend. Screenshots under `send-key/`: `settings-general-{enter,modifier}-{light,dark}.png`, `composer-modifier-{light,dark}.png`.
- **WebKit.** `node scripts/ime-webkit.ts "$RUN"`. A Swift helper (`webkit-ime.swift`) loads the page in an off-screen WKWebView at 1x, calls the web view's `setMarkedText:selectedRange:replacementRange:` and `insertText:replacementRange:` (the NSTextInputClient calls an input method makes) and sends real NSEvent key events. It proves, in WebKit: compositionstart, compositionend, then the Enter keydown with `isComposing` false; a plain textarea gets a new line from it; the composer does not; the next Enter sends. Evidence under `ime-webkit/`: `baseline-plain-textarea.json`, `enter-mode.json`, `modifier-mode.json`, `settings-general-{light,dark}.png`, `composer-marked-modifier-{light,dark}.png`, `result.json`.
- **Breaks.** `node scripts/breaks-send-key.ts` applies one hand break at a time to the handler, the hook, the store and the two composers and runs `apps/web/test/send-key.test.ts` and `send-key-ui.test.tsx`. Expect every break red.

## Gotchas

- The helper cannot select a real input method: choosing a system input source changes the user's global keyboard, so the helper calls the client methods directly. The order of events after a real IME's Enter is replayed from what WebKit does for those calls, not recorded from a Pinyin or Korean session. Korean on Chrome (Enter reported twice) is covered by a unit test only.
- `Page.pressChord` sends no text, so it cannot make a new line. `send-key.ts` sends `keyDown` with `text: '\r'` for Enter and Shift+Enter.
- The scenario writes `mishu.sendKey` in the browser profile of the drive, a throwaway profile, and removes it at the end.
