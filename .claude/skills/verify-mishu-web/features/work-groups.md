# Work groups and subagents in the transcript

After a user message, an agent's thinking, tool calls, plans and the short texts between them show as one collapsed row with a summary header ("Thought, read 3 files, ran 4 commands"). A subagent's steps nest under its Task row as their own collapsed group. Decisions GW1 to GW10 in `docs/decisions.md`.

## Sub-features

- One group per run of work, short narration folded in, the final answer and any long text outside.
- Header: counts by kind while done, `Working` and the current step while a step runs.
- Needs-the-user steps stay visible: a tool waiting for approval forces the group open, a failed tool opens it and the header says `N failed`.
- A search jump into a collapsed group opens it and lands on the row.
- Subagent steps (Claude Code `parentToolUseId`, OpenCode child session) nest under the Task row, one group per subagent.

## How to get to it (user POV)

Send any prompt that makes the agent use tools. With the fake agent: `run-work`, `run-work fail`, `run-work ask`, `run-work hold`, `run-subagents`, `run-subagents hold`.

## Drive

```bash
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" real-work-group
MISHU_REAL_WORK_GROUPS=1 node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" real-agent-work-groups
```

`real-work-group` needs a real run (fake agent). `real-agent-work-groups` needs a run launched with `MISHU_VERIFY_REAL_AGENTS=1` and spends Claude Code, Codex and OpenCode quota. `.claude/skills/verify-mishu-server/scripts/subagents.sh` checks the event log side.

## Done when

The checks of both scenarios pass and the screenshots (collapsed, expanded, light, dark, 360 px) were looked at.
