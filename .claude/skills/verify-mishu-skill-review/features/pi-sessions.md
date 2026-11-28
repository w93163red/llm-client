# Pi sessions

The self-improving loop for a session of the Pi agent (`packages/pi-agent`, the official Pi SDK): the review at the threshold, the skill written into the library, linked into Pi's folders, and used by the reviewed session and by a new one.

## Sub-features

- `pi-review-inline` a Pi session reaches the threshold, the review prompt runs in the same session, the model's `write` tool call saves a skill into the library, the transcript holds one review row.
- `pi-review-fork` the same through Pi's own session fork (`supportsFork` is true for Pi), with no row in the transcript.
- `pi-publish` the saved skill is linked into `~/.claude/skills`, `~/.agents/skills` and `$PI_CODING_AGENT_DIR/skills` of the run.
- `pi-reload-running` the reviewed session learns the new skill on its next message: the bridge compares the skills in Pi's folders with the ones the session loaded before each prompt and reloads Pi's resources when they differ, then announces the commands again.
- `pi-new-session` a new Pi session lists `skill:<name>` in its slash commands and expands `/skill:<name>`.

## How to get to it (user POV)

Work in a Pi session until the review runs (Settings > Skills sets the threshold), then type `/skill:` in the composer of the same or a new Pi session.

## Driving it with curl helpers

- `$S/launch.sh --pi && $S/doctor.sh && $S/drive.sh pi && $S/evidence.sh && $S/cleanup.sh`. `--pi` starts the server with `MISHU_PI_AGENT_ENTRY=<repo>/packages/pi-agent/src/faux-main.ts` and `PI_OFFLINE=1`: the real Pi SDK with a scripted model, no login and no network. The review prompt is replaced by one that holds a `call-tool write {...}` line, which the scripted model turns into a real `write` tool call.
- A real Pi model: copy `models.json` and `settings.json` of the user's Pi folder into the scratch `$PI_CODING_AGENT_DIR` (`<scratch>/home/.pi/agent`) before launching without `--pi`, and set a review prompt that names the file to write. `.work/verify-evidence/pi-self-improvement/real-pi.ts` does that.

## Gotchas

- Do not send a prompt to the session while a review is running: a user message cancels the review (inline and fork alike).
- The scripted model answers a `/skill:<name>` message with `echo: <the expanded skill block>`, so the expansion shows in the reply. An unknown skill shows as the raw text.
