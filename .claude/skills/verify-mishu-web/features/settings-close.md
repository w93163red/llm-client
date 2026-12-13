# Settings Close button

The Settings dialog (a shadcn Dialog, a Base UI popup in a portal) has one Close button, at the top right of the page column. It sits in its own bar above the scrolling page, so no control scrolls under it. Before this feature the button was positioned over the scrolling page, and a control that scrolled to the top edge (Sync all in Skill sources, Background fork, Edit prompt, the engine buttons on Writing at narrow widths) ended up under it.

## Sub-features

- `clear-at-every-scroll-stop` sweeps each Settings page from the top to the bottom in 24 px steps at 1440x900, 1000x700, 820x700, 640x600 and 480x560. At each stop it measures the Close button box against every other interactive element in the dialog (buttons, links, inputs, switches, radios, anything with a tabindex), clipped to the scrolling page for the ones inside it, and fails on any overlap.
- `close-stays-on-top` checks at each stop that `elementFromPoint` at the centre of the Close button is the button.
- `sync-all-at-top` scrolls Sync all to the top edge of the page in the mock run and checks it is clear of Close, in light and dark.
- `webkit` repeats the measurement in a WKWebView at 1x for General, Skills, Skills with Sync all at the top edge and, in a real or built run, Writing, in light and dark.
- `structure` is a unit test (`apps/web/test/settings.test.tsx`): the Close button is not inside `[data-testid="settings-page"]` and comes before it.

## How to get to it (user POV)

- Click the gear at the bottom of the left rail. Scroll the page. Look at the top right corner.
- `#/settings/<page>` opens a page directly. Pages: General, Skills (from the skill-review plugin) and Writing (from the writing plugin).

## Driving it with drive.ts

Preconditions: a mock run for `settings-close` (General and Skills, mock backend); a real or built run for `real-settings-close` (General, Skills and Writing from the real server).

- **Run.** `node scripts/drive.ts "$RUN" settings-close` (mock backend; also works in a built run, where it adds `?mock=1`) and `node scripts/drive.ts "$RUN" real-settings-close` (real or built run). `node scripts/settings-close-webkit.ts "$RUN"` for WebKit (macOS, `swiftc` on PATH; it compiles `webkit-snap.swift`).
- **Break each check once.** `RUN_BUILT=<built run dir> node scripts/breaks-settings-close.ts [word...]` floats the Close bar over the scrolling page and moves the button into the scrolling page, both in `SettingsDialog.tsx`, rebuilds `apps/web/dist` for each, runs the guards and expects red. Run `git status` afterwards.
- **Proof.** `settings-close/<page>-top-<theme>.png`, `settings-close/skills-sync-all-at-top-<theme>.png`, `real-settings-close/*`, `settings-close-webkit/*-<theme>.png`.

## Gotchas

- The dialog fades in with a CSS animation. The WebKit snapshot window sits off screen and never advances animations, so `settings-close-webkit.ts` and `edges.ts` inject a style that turns animations and transitions off (`MISHU_SNAP_SCRIPT`); without it the snapshot shows the page behind a dialog that is still at opacity 0.
- Focus goes to the dialog popup itself when it opens (`initialFocus`), so no nav link shows a focus ring until the user presses Tab.
- The run serves `apps/web/dist`: rebuild it (`bun run --cwd apps/web build`) after a source change, a launch in built mode does it for you.
- Real runs have no skill sources, so the Sync all case is only in the mock run.
- The Writing page needs the writing plugin, so it is only in a real or built run.
- A page shorter than the dialog has no scroll range, and the sweep checks one stop.
