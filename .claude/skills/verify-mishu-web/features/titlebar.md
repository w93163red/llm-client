# Titlebar

Inside the Mishu macOS shell the window has no title bar strip: the app's top row is the window's drag region and the traffic lights float over it. In a normal browser the layout is unchanged. The page learns it is inside the shell from `window.webkit.messageHandlers.external`, the bridge Wails installs in its WKWebView, and then sets `data-shell="macos"` on `<html>`.

## Sub-features

- `flag` is `data-shell` on `<html>`, present only when the Wails bridge exists.
- `drag-region` is `--wails-draggable: drag` on the main header, the sidebar header, the side panel strip and a 52px strip at the top of the rail; `no-drag` on every button, link and input inside them.
- `lights-padding` is `calc(var(--lights-w) - var(--rail-w))` = 22px left padding on the sidebar header, and on the main header when the sidebar is collapsed. Nothing else is padded.
- `drag-and-zoom` is `wails:drag` on press-and-move and `wails:drag:doubleclick` on a double click, posted to the bridge.

## How to get to it (user POV)

- Open the Mishu app. Drag the window by its top row. Double-click the top row to zoom.

## Driving it with drive.ts

Preconditions: a mock run. Headless Chrome has no Wails bridge, so the scenario registers one with `Page.addScriptToEvaluateOnNewDocument` for the shell half and leaves the first half without it.

- **Run.** `node scripts/drive.ts "$RUN" titlebar`.
- **Without the bridge.** No `data-shell`, no `--wails-draggable`, header padding 16px, sidebar header padding 10px, the rail strip `display: none`.
- **With the bridge.** `data-shell` is `macos`, headers compute `--wails-draggable: drag`, their buttons `no-drag`, the sidebar header pads 22px, the rail strip is a 56x52 box at the top-left, and the main header pads 22px once the sidebar is hidden.
- **Messages.** Real `Input.dispatchMouseEvent` presses record `wails:drag` on the breadcrumb, nothing on a button, and `wails:drag:doubleclick` on a double click.
- **Proof.** `titlebar/shell-open.png`, `titlebar/shell-collapsed.png`, `titlebar/browser-collapsed.png`.

## Gotchas

- The bridge here is a stand-in. That the real WKWebView exposes `window.webkit.messageHandlers.external` to a page served from the shell's own server rests on Wails' own runtime using it (`system.ts` `_invoke`); `verify-mishu-shell titlebar` proves only the window frame.
- Headless screenshots show the shell layout without traffic lights.
