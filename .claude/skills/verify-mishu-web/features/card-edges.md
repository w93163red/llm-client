# Card edges in WebKit

The desktop app shows the page in a WKWebView. At a device scale below 2 WebKit paints a box shadow ring that is half a pixel wide on the top and left edges only (an outer ring only on the bottom and right), so a card outline lost its bottom edge. Every hairline ring is drawn with `--hairline`, which is `.5px` from 2x and `1px` below it. This feature reads the pixels of a screenshot taken by WebKit itself.

## Sub-features

- `plugin-cards` reads the four edges of every plugin card on the Plugins page, in light and dark.
- `settings-fields` reads the four edges of the number fields, the path fields and the Skill sources add form in the Skills settings dialog, in light and dark. The case first scrolls the field to the middle of the dialog (a click selector that starts with `scroll:`), because a field below the fold has no pixels to read.
- `no-half-pixel-ring` is a unit test (`apps/web/test/hairline.test.ts`): no stylesheet or token draws a ring with `0 0 0 .5px`.

## How to get to it (user POV)

- Open Plugins from the left rail and look at the bottom edge of each card.

## Driving it with drive.ts

Not driven by `drive.ts`: Chrome draws the half pixel ring on every side, so only WebKit shows the problem. Run `node .claude/skills/verify-mishu-web/scripts/edges.ts "$RUN"` on a mock run (macOS, `swiftc` on PATH). It compiles `scripts/webkit-snap.swift`, loads the page in an off-screen WKWebView, takes the snapshot and compares the pixel on each edge with the fill 4 device pixels inside. Screenshots and `result.json` land in `$RUN/edges/`. `breaks-edges.ts` (with `RUN_MOCK=<run dir>`) removes the fix two ways and expects red.

## Gotchas

- The helper reports the device scale it got. On a Retina display the snapshot is 2x and the old bug cannot show, so a green run there proves less; the label of each check names the scale.
- A card that is not wholly on screen fails the check instead of being skipped.
