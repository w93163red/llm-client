# Skills settings and skill review rows

The rail Settings button opens a Settings dialog. Its pages come from the `settings.section` slot, so the skill-review plugin appears as Skills. The Skills page edits the plugin's settings through `POST /api/skill-review/settings`, lists the recent review log and the skill library with ownership, and holds the Skill sources section (see `skill-sources.md`). The transcript shows each review as a small row that links to the skill in Settings.

## Sub-features

- `open` opens Settings from the rail, lists only the pages plugins contribute, and closes again.
- `controls` shows on/off, threshold, run style, wait until idle (fork only), subagent and non-interactive switches, size limits, the library path and the review prompt.
- `fork-gate` disables Background fork with a stated reason when no installed agent reports session fork support.
- `agent-folders` under "Loaded by agents from" lists the publish folders and then one row per agent (Claude Code, Codex, OpenCode, Pi) with the folders it reads and a Published or Not published tag (`data-testid=agent-folder`, `data-published`), from the `agentFolders` of the skill-review stream. `real-skill-review` checks the four rows, Pi's two folders in the scratch HOME, and that taking the Pi and the shared folder out of `publishTo` marks Codex, OpenCode and Pi as not published. `settings-close-webkit.ts` screenshots the rows in WebKit, light and dark.
- `persist` saves a changed threshold through the update route and shows it after a reload.
- `log` lists the recent reviews newest first with the outcome, the skill and a link to the session.
- `owners` lists skills with owner, auto-update (a switch only for skills that are yours) and last change.
- `transcript-row` shows `Skill review: patched <skill>` or `Skill review: saved <skill>` after the turn that triggered it, and the inline review turn as a quiet `Skill review (automatic)` marker.
- `adopt` shows an adopted skill with the folder it came from and Stop using, a skill the user registry sets with its switch locked, the Adopt form, and the copies kept before edits with a confirmed Restore.
- `deep-link` opens `#/settings/skills/<skill>` with that skill row marked.

## How to get to it (user POV)

- Click the gear at the bottom of the left rail. Choose Skills.
- Click a skill name in a transcript review row, or a skill name in Recent reviews.
- Mock run: `?mock=1#/sessions/s-fix-flaky` has one review row between its two turns. `#/settings/skills` opens the page directly.

## Driving it with drive.ts

Preconditions: a mock run for `settings-skills`; a fresh real run (`MISHU_VERIFY_MODE=real`) for `real-skill-review`, because it expects the default threshold of 15. The real launch exports `MISHU_FAKE_REVIEW_PLAN`, and `run.json` carries `data` and `plan`.

- **Run.** `node scripts/drive.ts "$RUN" settings-skills` (mock) and `node scripts/drive.ts "$RUN" real-skill-review` (real).
- **settings-skills.** `[data-testid="review-row"]` reads `Skill review: patched rebuild-app-from-spec-document` between the two user turns. Click `[data-testid="rail-settings"]`; `[data-testid="settings"]` is the dialog, the nav lists `Skills`, three `[data-testid="review-entry"]` and ten `[data-testid="skill-row"]` show (five of the library, one of them adopted from a `.zcode/skills/paper-writing` folder and set in the registry, and five pulled from skill sources); adopting a path adds a row, Restore asks first and the copy list grows by one, choosing Background fork reveals `Wait until idle`.
- **real-skill-review.** Open Settings in a real session. Background fork is disabled with the text `None of the installed agents reports session fork support`. Replace the threshold input (`aria-label="Tool calls before a review"`) with `2` and press Enter. `GET /api/skill-review/settings` reports 2, and the input still reads 2 after a reload. The scenario then writes the fake agent's plan file, sends `tools 3` twice from the composer and waits for the rows. The transcript reads `pong`, `tools 3`, `Skill review (automatic)`, `Skill review: saved probe-skill`, `tools 3`, `Skill review (automatic)`, `Skill review: patched probe-skill`. The library file holds the second text. Clicking the row link opens `#/settings/skills/probe-skill` with that row `data-focused="true"`; the log lists `patched probe-skill` then `saved probe-skill`, and the skill is agent-owned.
- **Proof.** `settings-skills/transcript-row.png`, `settings-skills/settings-light.png`, `settings-skills/settings-dark.png`, `real-skill-review/settings-saved.png`, `real-skill-review/transcript-rows.png`, `real-skill-review/settings-skills-light.png`, `real-skill-review/settings-skills-dark.png`.

## Gotchas

- The Skills page and the transcript rows read the `skill-review` topic of `GET /api/events`, which the server pushes when a review ends, a setting or switch changes, the plugin starts or stops, or a file changes in the skill library. `real-skill-review` proves it: no resource entry for `/api/skill-review/log`, `/skills` or `/settings`, and a skill folder written by hand into the library shows up in the table by itself (the scenario removes it and the links it caused afterwards).
- A row is placed after the last turn that ended before the review ended. A fork review that ends during the next turn still sits before that turn.
- Capabilities of an agent are known only after a session has run on it. A fresh data dir has none, so the fork gate shows.
- The mock's settings live in memory, so only the real scenario proves persistence.
- Another listener may hold port 5199. Set `MISHU_WEB_PORT` to a free port.
