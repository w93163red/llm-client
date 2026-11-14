# Double review with the user's Stop hook

Mishu's review is modeled on a Claude Code Stop hook the user already runs. If `claude-agent-acp` also ran that hook, one Claude session would be reviewed twice. This feature records how that was measured and what the app does about it.

## Sub-features

- `hooks-load` proves that the adapter loads the user level hooks of `<CLAUDE_CONFIG_DIR>/settings.json`: a `SessionStart` probe hook ran once at `session/new`.
- `gate` shows what the hook sees. The adapter's Claude process sets `CLAUDE_CODE_SESSION_ATTENDED=0`, and the user's hook returns at once unless that variable is `1` (or `CLAUDE_SKILL_REVIEW=1` forces it). So the hook does not review a Mishu session by default.
- `forced-off` keeps `CLAUDE_SKILL_REVIEW` out of the Claude adapter's environment (`CLAUDE_ENV_DROP` in `plugins/acp-runtime/src/agents.ts`), so a `=1` in the user's shell cannot start a second review.

## How to get to it (user POV)

Nothing to click. The app's review is the only one for a Claude session in Mishu.

## Driving it with curl helpers

```bash
MISHU_REAL_REVIEW=1 node $S/hook-probe.ts "$PWD/.scratch/hook-probe-$(date +%H%M%S)"
```

The folder must not exist. It builds a scratch HOME with a probe hook for `SessionStart` and `Stop`, links only `Library/Keychains`, starts the real Claude adapter with the isolation environment, creates a session, tries one turn and prints one JSON line: `sessionStartRuns`, `stopRuns`, the turn result and the probe's view of `TERM_PROGRAM`, `ITERM_SESSION_ID`, `CLAUDE_CODE_SESSION_ATTENDED` and `CLAUDE_SKILL_REVIEW`.

## Gotchas

- The Claude login lives in the macOS keychain under a name that depends on `HOME`, so the scratch HOME cannot sign in: the turn fails with `Authentication required` before any model call and spends no quota. That is why `stopRuns` is 0 here. The `Stop` event was therefore not run end to end; the measured facts are the `SessionStart` run and the variables the hook sees.
- The probe leaves its scratch folder behind (it never deletes). Remove it by hand.
