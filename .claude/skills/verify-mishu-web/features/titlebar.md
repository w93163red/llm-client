# Titlebar

Inside the Mishu macOS shell the window has no title bar strip: the app's top row is the window's drag region and the traffic lights float over it. In a normal browser there is no band at all: the rail, its border and the sidebar's brand row start at the top edge. The page learns it is inside the shell from `window.webkit.messageHandlers.external`, the bridge Wails installs in its WKWebView, and then sets `data-shell="macos"` on `<html>`.

## Sub-features

- `flag` is `data-shell` on `<html>`, present only when the Wails bridge exists.
- `drag-region` is `--wails-draggable: drag` on the main header, the sidebar header, the side panel strip and a 52px strip at the top of the rail; `no-drag` on every button, link and input inside them.
- `lights-padding` is `calc(var(--lights-w) - var(--rail-w))` = 22px left padding on the sidebar header, and on the main header when the sidebar is collapsed. Nothing else is padded.
- `band` is the vertical room for the lights, present only under `data-shell`: the rail pads 60px at the top and its right border starts 52px down, and the sidebar has a 52px row (holding Hide sidebar) above the 36px brand row. In a browser the rail pads 8px (its 36px first button is centred on the 52px main header) and its border runs from the top; the Hide sidebar button sits at the right end of a 52px brand row, so the search field is 96px down instead of 132px, below the 32px New session row and its 6px margin above and below. The Linux shell keeps the band.
- `fullscreen` is `data-fullscreen` on `<html>`, set when the shell sends the `mishu:window` event with `fullscreen: true`; the lights padding is then not applied. The page posts `wails:runtime:ready` once so Wails delivers the shell's scripts.
- `drag-and-zoom` is `wails:drag` on press-and-move and `mishu:titlebar:doubleclick` on a double click (the shell zooms or restores the window itself), posted to the bridge.

## How to get to it (user POV)

- Open the Mishu app. Drag the window by its top row. Double-click the top row to zoom.

## Driving it with drive.ts

Preconditions: a mock run. Headless Chrome has no Wails bridge, so the scenario registers one with `Page.addScriptToEvaluateOnNewDocument` for the shell half and leaves the first half without it.

- **Run.** `node scripts/drive.ts "$RUN" titlebar`.
- **Without the bridge.** No `data-shell`, no drag regions, default paddings.
- **With the bridge.** `data-shell=macos`, drag and no-drag regions, 22px lights padding.
- **Full screen.** The scenario dispatches `mishu:window` itself and checks the paddings go 22px to 10px and back, and 22px to 16px on the collapsed header.
- **Messages.** Real `Input.dispatchMouseEvent` presses record `wails:drag` on the breadcrumb, nothing on a button, and `mishu:titlebar:doubleclick` on a double click.
- **Top edge.** `node scripts/drive.ts "$RUN" top-edge` measures the rail button, the rail border, the brand row, the Hide sidebar button, the search field and the main header, in a browser and with the bridge stand-in, 1440 and 360 wide, light and dark, sidebar open and collapsed; `node scripts/top-edge-webkit.ts "$RUN"` does the same in a WKWebView at 1x (the bridge stand-in is a user script that `webkit-snap.swift` takes from `MISHU_SNAP_SCRIPT`). Compare the shell shots of two code states with a pixel diff: the timers in the conversation make the 1440 wide Chrome shots differ below y 690, the WebKit shots and the 360 wide ones are identical.
- **Proof.** `top-edge/*.png`, `top-edge-webkit/*.png`, `titlebar/shell-open.png`, `titlebar/shell-collapsed.png`, `titlebar/browser-collapsed.png`.

## Gotchas

- The bridge here is a stand-in. That the real WKWebView exposes `window.webkit.messageHandlers.external` to a page served from the shell's own server is proved in the real app by `verify-mishu-shell` `drive.sh bridge`; the stand-in here is for layout and message names only.
