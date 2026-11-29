# Work groups and subagents in the transcript

After a user message, an agent's thinking, tool calls, plans and the short texts between them show as one collapsed row with a summary header ("Thought, read 3 files, ran 4 commands"). A subagent is one row of its own and its steps live in its session view (`subagent-session.md`). Decisions GW1 to GW10 in `docs/decisions.md`.

## Sub-features

- One group per run of work, short narration folded in, the final answer and any long text outside.
- Header: counts by kind while done, `Working` and the current step while a step runs.
- A tool waiting for approval opens its group by default. The user can collapse it while the approval card stays visible. A failed tool adds the failure count to the header without changing whether the group is open.
- Manually expanding a work group pauses automatic scrolling so the same header stays in view for collapsing it again.
- A search jump into a collapsed group opens it and lands on the row.
- Subagent steps (Claude Code `parentToolUseId`, OpenCode child session) are not drawn in the transcript; the Task row is one row outside any group, and a failure inside a subagent does not open a group of the parent.

## How to get to it (user POV)

Send any prompt that makes the agent use tools. With the fake agent: `run-work`, `run-work fail`, `run-work ask`, `run-work hold`, `run-work long`, `run-subagents`, `run-subagents hold`.

## Drive

```bash
node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" real-work-group
MISHU_REAL_WORK_GROUPS=1 node .claude/skills/verify-mishu-web/scripts/drive.ts "$RUN" real-agent-work-groups
```

`real-work-group` needs a real run (fake agent). `real-agent-work-groups` needs a run launched with `MISHU_VERIFY_REAL_AGENTS=1` and spends Claude Code, Codex and OpenCode quota. `.claude/skills/verify-mishu-server/scripts/subagents.sh` checks the event log side.

## Done when

The checks of both scenarios pass and the screenshots (collapsed, expanded, light, dark, 360 px) were looked at.
