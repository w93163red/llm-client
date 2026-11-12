# Real Codex in the web UI

A user chooses Codex on the welcome screen, optionally switches on `Ask before edits`, and chats. Codex answers in the transcript, an edit in strict mode raises the approval card, Allow once changes the file, and Reject leaves no tool row running. The scenario spends the user's Codex quota (three turns), so it throws unless `MISHU_REAL_CODEX=1` is set. `MISHU_CODEX_TARGET=fake` rehearses it against the codex profile of the fake agent.

## Sub-features

- `pong` starts a Codex session with `reply with the single word pong` and sees `pong` as assistant text.
- `strict-toggle` is the `Ask before edits` switch row in the new-session settings popover (`data-testid="strict-toggle"`, `aria-checked`). It shows only for an agent whose registry strict mode is a session mode, and it sends that mode as `agentMode` when the session is created.
- `allow` starts in strict mode, asks for a shell write, sees `[data-testid="approval-card"]`, clicks `permission-allow_once`, and finds the file on disk and the tool row `completed`.
- `reject` does the same with `permission-reject_once`: the file is absent, every `tool-row` is `completed` or `failed`, at least one is `failed`, and the composer is back.

## How to get to it (user POV)

- Open `#/new`, pick Codex in the agent chip, switch on `Ask before edits`, type the task and send.

## Driving it with drive.ts

Preconditions: a real run launched with `MISHU_VERIFY_REAL_AGENTS=1 MISHU_VERIFY_MODE=real` (otherwise the run has a scratch `HOME` and Codex has no login), Codex installed and logged in, and `MISHU_REAL_CODEX=1`. If the account's tokens-per-minute limit rejects Codex's default model, also export `CODEX_CONFIG='{"model":"gpt-6-luna","model_reasoning_effort":"low"}'` before launch.

- **Offline rehearsal.** `MISHU_DEV_FAKE_CODEX=1 MISHU_CODEX_TARGET=fake MISHU_VERIFY_MODE=real launch.sh`, then `MISHU_CODEX_TARGET=fake node scripts/drive.ts "$RUN" real-codex`.
- **Real run.** `MISHU_REAL_CODEX=1 node scripts/drive.ts "$RUN" real-codex`.
- **Proof.** `real-codex/pong.png`, `allow-card.png`, `allow-after.png`, `reject-card.png`, `reject-after.png`, and the checks in `result.json`.

## Gotchas

- Run it once per launch and never in CI or the release gate.
- Codex denies a patch in read-only mode without asking and asks only before a shell command, so the scenario's prompt names one.
- The scenario folders are `$RUN/workspace/{pong,allow,reject}`, so the files it checks are inside the run directory.
