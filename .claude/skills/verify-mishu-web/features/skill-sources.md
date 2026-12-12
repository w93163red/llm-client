# Skill sources

The Skills page of Settings has a Skill sources section. Mishu pulls skills from a git repository into its own clone with fast-forward only, never commits or pushes, and links each skill folder into the library. The page adds a source, shows one card per source with its state, and offers Sync, Reset to remote and Remove behind a confirm. The backend is `plugins/skill-review/src/sources.ts`; the routes are `/api/skill-review/sources`.

## Sub-features

- `add` has the URL, branch, subfolder (placeholder `skills`) and name inputs and an Add button. It sends only the fields that were typed, shows the server's refusal text under the form, and empties the form after a success.
- `card` shows the name, URL, branch, last fetch (`Fetched 3 h ago`, `Fetched just now`, `Never fetched`), the commit cut to 7 characters, and a status chip: current, behind N, ahead N, diverged, dirty, detached, missing, unreadable. A note explains why Sync leaves a dirty, diverged, ahead, detached, missing or unreadable clone alone, and the error text of the last fetch shows in red.
- `skills` lists each skill the source provides as `linked`, or with the conflict text (for example `dotfiles is already a skill in your library`), and the folders it skipped with the reason.
- `requirements` lists the tools the skills declare, `found` with a path or a red `missing`, and which skills need each. Mishu never offers to install.
- `sync` runs Sync on one card, and Sync all, which updates the commit, the status and the fetch time.
- `reset-confirm` offers Reset to remote only for dirty, diverged and ahead sources, behind an alert dialog (`source-confirm`, a portal popup outside the card) that says local changes in Mishu's own clone are discarded.
- `remove-confirm` offers Remove behind the same alert dialog, which says the skills are unlinked and Mishu's clone is deleted, never the remote.
- `interval` is the field Sync every N hours (0 to 168, 0 means only on Sync and at start), posted as `sourceSyncHours`.
- `table` shows `source: <name>` under a pulled skill in Who owns each skill, and locks its auto-update switch with a reason.

## How to get to it (user POV)

- Click the gear at the bottom of the left rail, choose Skills, and scroll to Skill sources, under the table of skills.
- Mock run: `?mock=1#/settings/skills` opens the page. The mock holds four sources: `paper-auto-research` (behind 2, `latexmk` missing, a skipped folder), `team-skills` (dirty, one conflict), `shared-prompts` (diverged) and `notes-skills` (a failed fetch). A URL that contains `unreachable` is refused with `could not clone ...`.

## Driving it with drive.ts

Preconditions: a mock run. The mock keeps its state in the page, so every page load starts from the four sources.

- **Run.** `node scripts/drive.ts "$RUN" settings-sources`. It walks the page twice, light then dark, and prints 40 checks.
- **What it does.** Reads the chips, the missing `latexmk`, the conflict, the error and which cards offer Reset. Types a URL and a branch and presses Add, so a `field-notes` card with branch `release` appears together with a `field-notes-starter` row in the skill table. Adds a URL with `unreachable` and reads the refusal. Presses Sync on `paper-auto-research` (commit `c7577f8` becomes `e07b3a9`, chip `current`, `Fetched just now`). Opens the Reset confirm on `team-skills`, cancels, opens it again and confirms. Opens the Remove confirm on `field-notes`, cancels, confirms, and checks that the card and the skill row are gone. Types 12 into Sync every N hours. Checks that `scholar-peer` names its source and has a disabled switch.
- **Edges in WebKit.** `node scripts/edges.ts "$RUN"` reads the four edges of the number fields of this page, the sync-hours field included, in light and dark (cases `settings-skills`, `settings-sources`). The add-form text inputs are plain fills like the Adopt form's, so edges.ts leaves them out on purpose; they have no ring to lose.
- **Proof.** `settings-sources/sources-light.png`, `sources-dark.png`, `add-form-*.png`, `add-refused-*.png`, `synced-*.png`, `reset-confirm-*.png`, `remove-confirm-*.png`, `source-skill-row-*.png`, `sources-after-*.png`.

## Gotchas

- The mock's time is the browser's, so `Fetched 3 h ago` is relative to the page load. The scenario waits for the state it asserts.
- The Close button of the dialog floats over the scrolling page. A card header scrolled to the top edge sits under it.
- The real backend is proven by `verify-mishu-skill-review` (a local bare repo) and by `apps/server/test/skill-sources.test.ts`, not by this feature.
