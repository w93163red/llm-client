# Theme

The theme toggle in the rail cycles system, light and dark. System follows the OS preference and sets no `data-theme`. The choice persists across reloads in `localStorage` under `mishu.theme`.

## Sub-features

- `cycle` rotates system, light, dark and back on each click.
- `system` follows `prefers-color-scheme` when no theme is saved.
- `persist` restores the saved choice after a reload.
- `forced` lets `?theme=light|dark` override for one page load without saving.

## How to get to it (user POV)

- Click the sun, moon or monitor button above Settings in the left rail.

## Driving it with drive.ts

Preconditions: a fresh browser profile (drive.ts uses a throwaway one) so no theme is saved.

- **Run.** `node scripts/drive.ts "$RUN" theme`.
- **System.** With the OS emulated dark, `data-theme` is absent and the body background is `rgb(21, 21, 23)`.
- **Light.** Click `[data-testid="theme-toggle"]`. `data-theme` is `light`, the body background is `rgb(255, 255, 255)` and `localStorage["mishu.theme"]` is `light`.
- **Dark and reload.** Click again for dark, emulate a light OS, reload. `data-theme` is still `dark`.
- **System again.** Click once more. `data-theme` is absent and storage holds `system`.
- **Proof.** `theme/system-dark.png`, `theme/forced-light.png`.

## Gotchas

- Storage access is wrapped in try/catch in the app. A browser that blocks storage falls back to system and nothing is saved.
- The scenario uses `Emulation.setEmulatedMedia` for the OS preference, which is per page target.
