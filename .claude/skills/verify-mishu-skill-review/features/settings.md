# Settings

The Settings > Skills screen shows a Self-improvement block. The server serves its current values in a slot contribution and takes updates over one route.

## Sub-features

- `settings-defaults` returns on, 15 calls, inline, wait until idle on, subagents off, skip non-interactive on, 24000 and 40000 limits, the library path, `publishTo` (the agent folders each library skill is linked into) and the review prompt.
- `settings-update` merges a partial body and answers with the full settings.
- `settings-slot` republishes the `settings.section` entry `skill-review/self-improvement` with the new values.
- `settings-validate` refuses an out-of-range value with 400.

## How to get to it (user POV)

- `GET` and `POST /api/skill-review/settings`; `GET /api/slots/settings.section`.

## Driving it with curl helpers

Launch: `$S/launch.sh`, then `$S/doctor.sh`.

- `$S/call.sh GET /api/skill-review/settings`: `.settings.threshold` is 15 and `.settings.library` is `$MISHU_VERIFY_DATA/skills`.
- `$S/call.sh POST /api/skill-review/settings '{"threshold":3}'`: the answer shows 3.
- `$S/call.sh GET /api/slots/settings.section`: one entry whose `payload.settings.threshold` is 3.
- `EXPECT=400 $S/call.sh POST /api/skill-review/settings '{"threshold":0}'`: `error.code` is `bad-request`.
- Or run `$S/drive.sh basic`, whose first block does all four.

## Gotchas

- The slot payload is replaced on every update. Never expect two entries.
- Settings persist in `<data>/skill-review/settings.json`.
- `publishTo` defaults to `<CLAUDE_CONFIG_DIR or ~/.claude>/skills` and `~/.agents/skills`. `launch.sh` seeds scratch folders into the settings file of every run (and runs the server with a scratch `HOME`), so no run links into the user's home. The one exception is `launch.sh --real --real-folders` with `MISHU_VERIFY_REAL_FOLDERS=1`.
