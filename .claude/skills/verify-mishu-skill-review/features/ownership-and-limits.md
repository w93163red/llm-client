# Ownership and limits

Reviews patch agent-owned skills freely. A skill the user owns, or one missing from the registry, is read-only unless auto-update is on. Files may not grow past the size limits.

## Sub-features

- `own-readonly` undoes a change to a user-owned skill, keeps it as a proposal and logs `proposed`.
- `own-autoupdate` applies it after `POST /api/skill-review/skills/<name>` with `autoUpdate` true.
- `own-registry` reads the user's registry file (see [Adopted skills](./adopted-skills.md)): its owner and auto-update win over the app's switch, which then refuses to change that skill.
- `own-new` saves a new skill as agent-owned with auto-update on.
- `limit-body` refuses a SKILL.md body over `bodyLimit` and logs `blocked`; an oversized file may only shrink.
- `limit-refs` does the same for a references file over `refsLimit`.

## How to get to it (user POV)

- `GET /api/skill-review/skills` is the ownership table; the log has the outcomes and a `proposals` path.

## Driving it with curl helpers

Launch: `$S/launch.sh`, threshold 3.

- `$S/plan.sh probe/SKILL.md "changed"`, trigger a review: outcome `proposed`, the file under `$MISHU_VERIFY_DATA/skills/probe` unchanged, the proposal under `.entries[-1].proposals`.
- `$S/call.sh POST /api/skill-review/skills/probe '{"autoUpdate":true}'` then review again: `patched`.
- `$S/call.sh POST /api/skill-review/settings '{"bodyLimit":1000}'`, plan a 1500 character body: `blocked`, the file is gone.
- `$S/drive.sh basic` covers it.

## Gotchas

- Enforcement runs after the review, by comparing the library before and after, and restores the files. A user edit made inside that window is restored too; its text is kept in the proposals folder.
- Folder names must be kebab-case, at most 64 characters, or the change is undone.
